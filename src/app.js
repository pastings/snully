'use strict';
const path = require('path');
const mc = require('minecraft-protocol');
const paths = require('./core/paths');
const { Logger } = require('./core/logger');
const { Config } = require('./core/config');
const { EventBus } = require('./core/events');
const { Pipeline } = require('./proxy/pipeline');
const { Session } = require('./proxy/session');
const { AuthManager } = require('./proxy/auth');
const { WorldState, isRealPlayer } = require('./state/world-state');
const { CommandManager } = require('./commands/manager');
const { registerCoreCommands } = require('./commands/core-commands');
const { registerSettingsMenu } = require('./commands/settings-menu');
const { HypixelApi, MojangApi, ApiError } = require('./services/http-api');
const { extractBedwars } = require('./services/bedwars-stats');
const { Notifications } = require('./services/notifications');
const { Toasts } = require('./services/toasts');
const { DisplayNames } = require('./services/display-names');
const { ChatHover } = require('./services/chat-hover');
const { Locraw } = require('./services/locraw');
const { BelowName } = require('./services/below-name');
const { CheaterTags } = require('./services/cheater-tags');
const { PluginManager } = require('./plugins/manager');
const { UiServer } = require('./ui/server');
const { AppWindow } = require('./ui/app-window');
const { Injector } = require('./inject/injector');
const { PREFIX } = require('./core/text');

const VERSION = require('../package.json').version;

/** Wires every subsystem together. One App = one proxy instance. */
class App {
  constructor({ logConsole = true, pluginDirs, uiEnabled } = {}) {
    this.version = VERSION;
    this.startedAt = Date.now();
    this.config = new Config();
    this.log = new Logger({
      level: process.env.SNULLY_LOG_LEVEL || this.config.get('logging.level') || 'info',
      file: path.join(paths.logs(), 'snully.log'),
      console: logConsole,
    });
    this.bus = new EventBus({ onError: (owner, err, event) => this._handlerError(owner, err, event) });
    this.pipeline = new Pipeline({ onError: (owner, err, where) => this._handlerError(owner, err, where) });
    this.world = new WorldState(this.bus);
    this.auth = new AuthManager(this.log.child('auth'));
    this.commands = new CommandManager(this);
    this.hypixel = new HypixelApi({ config: this.config, log: this.log.child('hypixel') });
    this.mojang = new MojangApi({ log: this.log.child('mojang') });
    this.notifications = new Notifications(this);
    this.toasts = new Toasts(this);
    this.displayNames = new DisplayNames(this);
    this.chatHover = new ChatHover(this);
    this.locraw = new Locraw(this);
    this.belowName = new BelowName(this);
    this.cheaterTags = new CheaterTags(this);
    this.plugins = new PluginManager(this, pluginDirs ? { dirs: pluginDirs } : undefined);
    this.ui = new UiServer(this);
    this.appWindow = new AppWindow(this);
    this.inject = new Injector(this);
    /** 'external' (Snully window + overlay) or 'internal' (drawn inside Minecraft). */
    this.mode = 'external';
    this.uiEnabled = uiEnabled ?? this.config.get('ui.enabled');
    this.session = null;
    this.server = null;
  }

  _handlerError(owner, err, where) {
    if (owner && !owner.startsWith('core')) this.plugins.reportError(owner, err, where);
    else this.log.error(`Internal error in ${owner} (${where})`, { error: err });
  }

  async start() {
    this.displayNames.install(this.pipeline, this.bus);
    this.chatHover.install(this.pipeline, this.bus);
    this.locraw.install(this.pipeline, this.bus);
    this.belowName.install(this.pipeline, this.bus);
    this.pipeline.add('server', 'tab_complete', (p) => this.commands.onServerTabComplete(p), { owner: 'core:commands' });
    registerCoreCommands(this);
    registerSettingsMenu(this);
    this.plugins.loadAll();

    const { host, port } = this.config.get('proxy');
    const online = this.config.get('auth.mode') === 'microsoft';
    const listen = (p) => new Promise((resolve, reject) => {
      const server = mc.createServer({
        host, port: p, version: '1.8.9',
        'online-mode': online,
        keepAlive: false,
        maxPlayers: 1,
        motd: this.motd(),
        hideErrors: true,
        beforeLogin: (client) => {
          if (client.protocolVersion !== 47) client.end('§cSnully supports Minecraft 1.8.9 only.');
        },
      });
      server.once('listening', () => resolve(server));
      server.once('error', (err) => { try { server.close(); } catch { /* never listened */ } reject(err); });
    });
    // A busy port (another program, or a game server on 25565) should not stop Snully: the next free
    // one is used for this run, and the window and banner show the address to join.
    for (let p = port, tries = 0; ; p++, tries++) {
      try {
        this.server = await listen(p);
        this.proxyPort = p;
        break;
      } catch (err) {
        if (err.code !== 'EADDRINUSE' || tries >= 9 || p >= 65535) throw err;
      }
    }
    if (this.proxyPort !== port) this.log.warn(`Port ${port} is in use by another program, so Snully uses ${this.proxyPort} this time. Join localhost:${this.proxyPort}.`);
    this.server.on('error', (err) => this.log.error('Proxy server error', { error: err.message }));
    this.server.on('login', (client) => this._onLogin(client));
    this.log.info(`Snully ${VERSION} listening on ${host}:${this.proxyPort} → ${this.targetLabel()}`);

    if (this.uiEnabled) {
      try {
        await this.ensureUi();
      } catch (err) {
        this.log.warn(`Config app could not start: ${err.message}`);
      }
    }
    if (!this.hypixel.hasKey) this.log.warn('No Hypixel API key set: player stats are off. Add one in game with /snully apikey <key>.');
  }

  /** The address to join in Minecraft (External mode): localhost, or localhost:<port>. */
  joinAddress() {
    const port = this.proxyPort || this.config.get('proxy.port');
    const host = this.config.get('proxy.host');
    return `${host === '127.0.0.1' ? 'localhost' : host}${port !== 25565 ? `:${port}` : ''}`;
  }

  /** Start the local app server (used by the Snully window) if it is not running. */
  async ensureUi() {
    if (this.ui.url) return;
    if (!this._uiStarting) this._uiStarting = this.ui.start().finally(() => { this._uiStarting = null; });
    await this._uiStarting;
  }

  _onLogin(client) {
    if (this.session && this.session.direct) this.session.close('joined through the proxy');
    if (this.session && !this.session.closed) {
      client.end(`${PREFIX}§7Snully is already in use by §f${this.session.username}§7.`);
      return;
    }
    this.log.info(`${client.username} connected`);
    this.session = new Session(this, client);
    this.session.connect().catch((err) => {
      this.log.error('Connect failed', { error: err });
      this.session?.enterLimbo('Could not connect', [`§c${err.message}`], { retry: true });
    });
  }

  onSessionClosed(session) {
    if (this.session === session) {
      this.session = null;
      this.world.reset();
    }
  }

  motd() {
    const n = this.plugins.list().filter((p) => p.enabled).length;
    return `§f§lSnully §8» §7Hypixel utility proxy §8(v${VERSION})\n§8Target §f${this.targetLabel()} §8· §7${n} plugins`;
  }

  targetLabel() {
    const t = this.session ? this.session.target : this.config.get('target');
    return t.port === 25565 ? t.host : `${t.host}:${t.port}`;
  }

  refreshMotd() { if (this.server) this.server.motd = this.motd(); }

  // ─────────────── player lookups (shared by plugins) ───────────────

  /**
   * Resolve a name or UUID and fetch Hypixel data.
   * @returns {Promise<{uuid, name, player, stats}>}
   */
  async lookupPlayer(query, { force = false } = {}) {
    let uuid; let name;
    const inTab = this.world.findPlayer(query);
    if (inTab && isRealPlayer(inTab)) { uuid = inTab.uuid; name = inTab.name; }
    else if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(query)) uuid = query;
    else {
      const profile = await this.mojang.lookup(query);
      if (!profile) throw new ApiError('NOT_FOUND', 'not found', `No Minecraft account is named "${query}".`);
      uuid = profile.uuid; name = profile.name;
    }
    const player = await this.hypixel.player(uuid, { force });
    if (!player) return { uuid, name: name || query, player: null, stats: null };
    return { uuid, name: player.displayname || name, player, stats: extractBedwars(player) };
  }

  /** Cached BedWars stats or undefined; never triggers a request. */
  cachedBedwars(uuid) {
    const player = this.hypixel.cache.get(String(uuid).replace(/-/g, '').toLowerCase());
    if (player === undefined) return undefined;
    return player ? extractBedwars(player) : null;
  }

  sessionInfo() {
    const s = this.session;
    return {
      connected: !!s,
      state: s ? s.state : 'offline',
      username: s ? s.username : null,
      uuid: s ? s.uuid : null,
      target: s ? s.target : this.config.get('target'),
      locraw: this.locraw.current,
      stats: s ? { ...s.stats } : null,
      players: this.world.tab.size,
    };
  }

  /**
   * Internal: load Snully into Minecraft 1.8.9 and run without windows.
   * External: the Snully window and overlay, as before.
   */
  async setMode(mode) {
    if (mode === this.mode && (mode !== 'internal' || this.inject.running)) return;
    this.mode = mode;
    if (mode === 'internal') {
      await this.ensureUi(); // the in-game part talks to Snully through the local app server
      this.inject.start();
      this.log.info('Internal mode: start Minecraft 1.8.9 (vanilla, Forge or Lunar) and join Hypixel directly; no proxy needed. Right Shift opens the menu in game.');
      // Let the launcher's request finish before its window goes away.
      setTimeout(() => this.appWindow.close(), 400).unref?.();
    } else {
      this.inject.stop();
      // Lunar only needs to load Snully in Internal mode: take it back out (Internal mode adds it again).
      const r = require('./inject/lunar').removeJavaAgent();
      if (r.status === 'removed') this.log.info('External mode: took Snully out of Lunar\'s JVM arguments.');
    }
    this.bus.emit('tags:changed', {});
  }

  async stop() {
    this.log.info('Shutting down');
    this.inject.stop();
    if (this.session) this.session.close('Snully is shutting down');
    for (const p of this.plugins.list()) if (p.enabled) { try { this.plugins.disable(p.name, { persist: false }); } catch { /* ignore */ } }
    this.appWindow.close();
    await this.ui.stop();
    if (this.server) await new Promise((r) => { try { this.server.close(); } catch { /* ignore */ } setTimeout(r, 50); });
    this.config.flush();
    this.log.close();
  }
}

module.exports = { App, VERSION };
