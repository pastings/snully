'use strict';
const text = require('../core/text');
const bw = require('../services/bedwars-stats');
const games = require('../services/game-stats');
const { getPath, setPath } = require('../core/json-file');
const diagnostics = require('../services/diagnostics');

/** Permissions a plugin can declare in `meta.permissions`. Users can revoke any of them. */
const PERMISSIONS = {
  'chat.server': 'Send commands to the server as you (for example /locraw, /party list or a /pc callout)',
  'packets.modify': 'Change how chat, the tab list, titles and the scoreboard are displayed',
  'hypixel.api': 'Look up players with your Hypixel API key',
  'players.decorate': 'Add tags and stats to player names in the tab list and chat',
  network: 'Make web requests to other services',
  'tags.lookup': 'Look up players on community cheater lists (Urchin, Xadia, Antisniper and others)',
};

/**
 * Packets a plugin may intercept. Only display packets from the server, and outgoing chat
 * (cancel only). Movement, combat and inventory packets are never exposed: Snully does
 * not allow plugins to automate or alter gameplay.
 */
const INTERCEPTABLE = {
  server: new Set(['chat', 'player_info', 'scoreboard_team', 'title', 'scoreboard_objective', 'scoreboard_score',
    'scoreboard_display_objective', 'tab_complete', 'playerlist_header']),
  client: new Set(['chat']),
};

/**
 * Build the API object handed to a plugin's `setup(api)`.
 * Everything a plugin registers is recorded on `record.disposers` so disabling it is complete.
 */
function createPluginApi(app, record) {
  const owner = record.name;
  const log = app.log.child(owner);
  const granted = () => {
    const denied = new Set((app.config.get(`plugins.deniedPermissions.${owner}`)) || []);
    return new Set((record.meta.permissions || []).filter((p) => !denied.has(p)));
  };
  const need = (perm) => {
    if (!granted().has(perm)) {
      const err = new Error(`Plugin "${owner}" does not have the "${perm}" permission`);
      err.userMessage = `${record.meta.displayName || owner} needs the "${perm}" permission (enable it in the Snully app).`;
      throw err;
    }
  };
  const track = (dispose) => { record.disposers.push(dispose); return dispose; };
  const session = () => app.session;
  let lastServerCommand = 0;

  const configListeners = new Set();
  record.configListeners = configListeners;

  const api = {
    meta: Object.freeze({ ...record.meta }),
    log,
    snullyVersion: app.version,
    text, bedwars: bw, games,

    hasPermission: (perm) => granted().has(perm),

    /** Subscribe to a Snully event. Returns an unsubscribe function. */
    on(event, fn) {
      return track(app.bus.on(event, fn, owner));
    },

    /** Emit a custom event. Names must be namespaced: "<plugin>:<event>". */
    emit(event, payload) {
      if (!event.startsWith(`${owner}:`)) throw new Error(`Custom events must start with "${owner}:"`);
      app.bus.emit(event, payload);
    },

    /**
     * Intercept a display packet before it reaches the client.
     * @param {string} name packet name (see INTERCEPTABLE)
     * @param {(packet) => void} fn
     */
    intercept(name, fn, { direction = 'server', priority = 0 } = {}) {
      need('packets.modify');
      if (!INTERCEPTABLE[direction] || !INTERCEPTABLE[direction].has(name)) {
        throw new Error(`Packet "${direction}:${name}" cannot be intercepted by plugins`);
      }
      let hook = fn;
      if (direction === 'client') {
        // Outgoing chat may be cancelled; plugins allowed to chat as you ('chat.server') may also
        // rewrite what you typed (e.g. :shrug: → ¯\_(ツ)_/¯). Never more than Minecraft's 100 characters.
        const canWrite = () => granted().has('chat.server');
        hook = (packet) => fn({
          name: packet.name, direction, data: Object.freeze({ ...packet.data }),
          cancel: () => packet.cancel(),
          get cancelled() { return packet.cancelled; },
          setMessage(text) {
            if (!canWrite()) throw new Error('Rewriting your chat needs the chat.server permission');
            if (typeof text !== 'string' || !text || text.length > 100 || /[\u0000-\u001f\u007f§]/.test(text)) return false;
            packet.data.message = text;
            packet.markModified();
            return true;
          },
        });
      }
      return track(app.pipeline.add(direction, name, hook, { owner, priority }));
    },

    commands: {
      /**
       * Register a command. By default it lives at `/snully <plugin> <name>`.
       * Built-in style top-level commands (`/snully <name>`) use `root: true`.
       */
      register(def) {
        const namespace = def.root ? null : owner;
        return track(app.commands.register({ ...def, namespace, owner }));
      },
      /** Also make `/<shortcut> <command>` work for this plugin's namespace. */
      shortcut(root) {
        return track(app.commands.registerShortRoot(root, owner, owner));
      },
      /** Make `/<root> [args]` run one of this plugin's commands directly (`root: true` ones included). */
      quick(root, name, { root: isRoot = false } = {}) {
        return track(app.commands.registerQuick(root, { name, namespace: isRoot ? null : owner }, owner));
      },
    },

    config: {
      get: (key) => getPath(record.config.data, key),
      set(key, value) {
        setPath(record.config.data, key, value);
        record.config.save();
        for (const l of configListeners) { try { l(key, value); } catch (e) { log.warn('config listener failed', { error: e.message }); } }
      },
      all: () => structuredClone(record.config.data),
      onChange(fn) { configListeners.add(fn); return () => configListeners.delete(fn); },
    },

    /** Persistent plugin data (~/.snully/data/<plugin>.json), saved with debounced atomic writes. */
    storage: {
      get: (key, fallback) => { const v = getPath(record.data.data, key); return v === undefined ? fallback : v; },
      set(key, value) { setPath(record.data.data, key, value); record.data.save(); },
      delete(key) {
        const parts = key.split('.');
        const parent = parts.length > 1 ? getPath(record.data.data, parts.slice(0, -1).join('.')) : record.data.data;
        if (parent && typeof parent === 'object') delete parent[parts[parts.length - 1]];
        record.data.save();
      },
      get data() { return record.data.data; },
      save: () => record.data.save(),
    },

    notify(n) {
      return app.notifications.notify({ ...(typeof n === 'string' ? { message: n } : n), source: owner });
    },

    /**
     * A Snully notification in a corner of the game (Internal mode) instead of chat.
     * @returns {boolean} false when it cannot be shown (External mode, or turned off): send it to chat then.
     */
    toast(t) { return app.toasts.push({ ...t, source: owner }); },

    chat(message) { session()?.chat(message); },
    notice(message) { session()?.notice(message); },
    actionBar(t) { session()?.actionBar(t); },
    title(t, sub, times) { session()?.title(t, sub, times); },
    sound(name, opts) { session()?.sound(name, opts); },

    /** Send a slash-command to the server. Max 1 per second per plugin. */
    sendCommand(command) {
      need('chat.server');
      if (typeof command !== 'string' || !command.startsWith('/')) throw new Error('sendCommand only sends commands starting with "/"');
      const now = Date.now();
      if (now - lastServerCommand < 1000) return false;
      lastServerCommand = now;
      return !!session()?.sendServerChat(command);
    },

    players: {
      list: () => [...app.world.tab.values()],
      real: () => app.world.realPlayers(),
      get: (q) => app.world.findPlayer(q),
      team: (name) => app.world.teamOf(name),
      teams: () => [...app.world.teams.values()],
      formattedName: (name) => app.world.formattedName(name),
      self: () => ({ ...app.world.self, inventory: undefined }),
      heldItem: () => app.world.heldItem(),
      entity: (id) => app.world.entities.get(id),
      entities: () => [...app.world.entities.values()],
    },

    session: {
      info: () => app.sessionInfo(),
      isPlaying: () => !!session()?.isPlaying,
      locraw: () => app.locraw.current,
    },

    hypixel: {
      status: () => app.hypixel.status(),
      player(uuid, opts) { need('hypixel.api'); return app.hypixel.player(uuid, opts); },
      /** Resolve a name or UUID and return { uuid, name, player, stats } (stats = BedWars). */
      lookup(query, opts) { need('hypixel.api'); return app.lookupPlayer(query, opts); },
      /** Online status of a UUID: { online, gameType, mode, map }. */
      onlineStatus(uuid) { need('hypixel.api'); return app.hypixel.onlineStatus(uuid); },
      /** Cached BedWars stats for a UUID, or undefined if not fetched yet (never makes a request). */
      cached: (uuid) => app.cachedBedwars(uuid),
      /** Cached raw Hypixel player object (undefined = not fetched, null = never joined). */
      cachedPlayer: (uuid) => app.hypixel.cache.get(String(uuid).replace(/-/g, '').toLowerCase()),
    },

    mojang: { lookup: (name) => app.mojang.lookup(name) },

    /** Community cheater lists (Urchin, Xadia, the Cubelify-format lists, Seraph). Results are normalized tags; see docs/PLUGIN_API.md. */
    cheaterTags: {
      lookup(uuid, opts) { need('tags.lookup'); return app.cheaterTags.lookup(uuid, opts); },
      cached: (uuid) => app.cheaterTags.cached(uuid),
      status: () => app.cheaterTags.status(),
    },

    /** Connection measurements against the current target server. */
    network: {
      target: () => ({ ...(app.session ? app.session.target : app.config.get('target')) }),
      statusPing() { const t = this.target(); return diagnostics.statusPing(t.host, t.port); },
      dns() { return diagnostics.dnsTiming(this.target().host); },
      tcp() { const t = this.target(); return diagnostics.tcpTiming(t.host, t.port); },
    },

    /**
     * Tag icons as single characters for tab and chat. Only in Internal mode, once the game
     * has the icons in its font; null otherwise, so plugins fall back to text badges.
     */
    icons: {
      glyph: (name) => (app.inject ? app.inject.glyph(name) : null),
      forTag: (tag) => (app.inject ? app.inject.glyph(require('../../assets/tags/icons').iconFor(tag)) : null),
      /** A tag's colour, the same as its icon's, in every mode: { hex, mc } (mc: a § colour code). */
      color: (tag) => require('../../assets/tags/icons').colorOf(tag),
    },

    displayNames: {
      set(uuid, deco) { need('players.decorate'); app.displayNames.set(uuid, owner, deco); },
      clear(uuid) { app.displayNames.clear(uuid, owner); },
      clearAll() { app.displayNames.clearOwner(owner); },
    },

    /**
     * One number under every player's nametag (1.8 "below name" scoreboard line).
     * Only one plugin can own it; Snully hides it while the server uses that line.
     */
    nametags: {
      enable(label) {
        need('players.decorate');
        const already = app.belowName.owner === owner;
        app.belowName.enable(owner, label);
        if (!already) track(() => app.belowName.disable(owner));
      },
      disable() { app.belowName.disable(owner); },
      set(name, value) { if (app.belowName.owner === owner) app.belowName.set(name, value); },
      remove(name) { if (app.belowName.owner === owner) app.belowName.remove(name); },
    },

    chatHover: {
      provide(fn) { need('players.decorate'); return track(app.chatHover.addProvider(owner, fn)); },
      addName(name) { app.chatHover.addName(name); },
    },

    ui: {
      /** Key/value lines shown on this plugin's card in the Snully app. */
      status(fn) { record.statusProvider = fn; track(() => { record.statusProvider = null; }); },
      /**
       * A data panel in the Snully app: a table with row actions and an optional add form.
       * @param {{id: string, title: string, description?: string, columns: string[],
       *          rows: () => Array<{id: string, cells: string[]}>,
       *          rowActions?: Array<{id: string, label: string, danger?: boolean}>,
       *          form?: {submitLabel?: string, fields: Array<{key: string, label: string, type?: string, options?: string[], placeholder?: string}>},
       *          onAction: (action: string, rowId: string|null, values: object) => any}} panel
       */
      panel(panel) {
        if (!panel || !panel.id || typeof panel.rows !== 'function') throw new Error('panel needs an id and rows()');
        record.panels.set(panel.id, panel);
        track(() => record.panels.delete(panel.id));
      },
    },

    timers: {
      setTimeout(fn, ms) {
        const t = setTimeout(() => { safe(fn); }, ms);
        track(() => clearTimeout(t));
        return t;
      },
      setInterval(fn, ms) {
        const t = setInterval(() => { safe(fn); }, ms);
        track(() => clearInterval(t));
        return t;
      },
      clear(t) { clearTimeout(t); clearInterval(t); },
    },

    plugins: {
      /** The value another plugin's setup() returned (its public interface), if enabled. */
      get: (name) => app.plugins.exports(name),
      isEnabled: (name) => app.plugins.isEnabled(name),
    },

    http: {
      async getJson(url, { headers = {}, timeoutMs = 8000 } = {}) {
        need('network');
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      },
    },
  };

  function safe(fn) {
    try {
      const r = fn();
      if (r && typeof r.catch === 'function') r.catch((e) => app.plugins.reportError(owner, e, 'timer'));
    } catch (e) {
      app.plugins.reportError(owner, e, 'timer');
    }
  }

  return Object.freeze(api);
}

module.exports = { createPluginApi, PERMISSIONS, INTERCEPTABLE };
