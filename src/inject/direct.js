'use strict';
const { chatPackets } = require('../proxy/session');

const PREFIX = '§8[§fSnully§8] §7';

/**
 * Snully without the proxy. The player joins Hypixel straight from their client; Snully's in-game
 * part reports what the game knows (server, you, the tab list, chat) and Snully runs its usual
 * modules on it, as if the packets had come through the proxy. What the modules send to the game
 * (tab names, chat lines, titles, sounds, commands typed for you) goes back as actions the
 * in-game part applies.
 *
 * It looks like a proxy Session to the rest of Snully: `client.write` and `upstream.write`
 * translate the packets modules send into actions.
 */
class DirectSession {
  constructor(app, { name, uuid, server }) {
    this.app = app;
    this.direct = true;
    this.log = app.log.child('direct');
    this.username = name;
    this.uuid = uuid;
    this.state = 'play';
    this.joined = true;
    this.closed = false;
    this.server = server;
    this.target = { host: server || 'mc.hypixel.net', port: 25565 };
    this.stats = { startedAt: Date.now(), joinedAt: Date.now(), reconnects: 0, packetsIn: 0, packetsOut: 0, bytesIn: 0, bytesOut: 0, modified: 0, cancelled: 0 };
    /** Actions waiting for the game's next poll. */
    this.actions = [];
    this.tabOurs = new Set();
    this.worldId = null;
    const self = this;
    this.client = {
      state: 'play',
      username: name,
      write(packet, data) { self._toGame(packet, data); },
      writeRaw() { /* the game already has it */ },
      end() { /* the game is the client */ },
    };
    this.upstream = {
      state: 'play',
      write(packet, data) { if (packet === 'chat') self.actions.push({ t: 'cmd', text: String(data.message) }); },
      writeRaw() {},
    };
  }

  get isPlaying() { return this.state === 'play'; }

  /** One report from the game. */
  update(snap) {
    if (snap.world !== this.worldId) {
      const first = this.worldId === null;
      this.worldId = snap.world;
      // A new world: a fresh scoreboard and entities, as after a Join Game.
      this.app.world.onJoinGame({ entityId: 0, dimension: 0, gameMode: 0 }, { uuid: this.uuid, name: this.username });
      if (first) {
        this.log.info(`${this.username} joined ${this.target.host} (direct, no proxy)`);
        this.app.bus.emit('session:join', { session: this, target: this.target });
      }
    }
    this._tab(snap.tab || []);
  }

  _tab(list) {
    const world = this.app.world;
    const seen = new Set();
    const add = [];
    const changed = [];
    for (const p of list) {
      if (!p.u) continue;
      seen.add(p.u);
      const displayName = p.b ? JSON.stringify({ text: p.b }) : null;
      const cur = world.tab.get(p.u);
      if (!cur) add.push({ uuid: p.u, name: p.n, properties: p.props || [], gamemode: 0, ping: p.p || 0, displayName });
      else {
        if (p.props && !cur.properties.length) cur.properties = p.props;
        if (cur.displayName !== displayName) changed.push({ uuid: p.u, displayName });
      }
    }
    const gone = [...world.tab.keys()].filter((u) => !seen.has(u)).map((uuid) => ({ uuid }));
    if (gone.length) this._fromServer('player_info', { action: 'remove_player', data: gone });
    if (add.length) this._fromServer('player_info', { action: 'add_player', data: add });
    if (changed.length) this._fromServer('player_info', { action: 'update_display_name', data: changed });
  }

  /** A chat line the game received. Modules may hide or change it, as with the proxy. */
  onChat(id, json) {
    const p = this._fromServer('chat', { message: json, position: 0 });
    if (p.cancelled) this.actions.push({ t: 'edit', id, j: null });
    else if (p.modified && p.data.message !== json) this.actions.push({ t: 'edit', id, j: p.data.message });
  }

  /** A Snully command typed in game (the game held it back from the server). */
  onCommand(text) {
    if (!this.app.commands.handle(this, text)) this.sendServerChat(text);
  }

  /** Run a "server packet" through world state and the module pipeline, then apply what changed. */
  _fromServer(name, data) {
    this.stats.packetsIn++;
    this.app.world.observeServer(name, data);
    const p = this.app.pipeline.run('server', name, data, this);
    if (p.cancelled) { this.stats.cancelled++; return p; }
    if (name === 'player_info' && p.modified) this._toGame('player_info', p.data);
    return p;
  }

  /** Packets modules send to the client, as game actions. */
  _toGame(name, d) {
    switch (name) {
      case 'chat':
        this.actions.push({ t: 'chat', j: d.message, pos: d.position || 0 });
        break;
      case 'player_info':
        if (d.action !== 'update_display_name' && d.action !== 'add_player') break;
        for (const item of d.data) {
          // Snully names are legacy text in a {text} component; the game shows them as they are.
          // The plain name (what the game had) means "give the game its own name back".
          const entry = this.app.world.tab.get(item.uuid);
          const j = item.displayName && !(entry && item.displayName === entry.displayName) ? item.displayName : null;
          if (j === null && !this.tabOurs.has(item.uuid)) continue;
          if (j === null) this.tabOurs.delete(item.uuid); else this.tabOurs.add(item.uuid);
          this.actions.push({ t: 'tab', u: item.uuid, j });
        }
        break;
      case 'title':
        if (d.action === 2) this._title = { t: 'title', fadeIn: d.fadeIn, stay: d.stay, fadeOut: d.fadeOut, title: '', sub: '' };
        else if (this._title) {
          const text = safeText(d.text);
          if (d.action === 1) this._title.sub = text;
          if (d.action === 0) { this._title.title = text; this.actions.push(this._title); this._title = null; }
        }
        break;
      case 'named_sound_effect':
        this.actions.push({ t: 'sound', name: d.soundName, volume: d.volume, pitch: d.pitch / 63 });
        break;
      default: // windows, scoreboards, tab completion: not available without the proxy
    }
  }

  /** Actions for the game's poll (the oldest first, at most 300). */
  drain() {
    return this.actions.splice(0, 300);
  }

  chat(message) {
    for (const json of chatPackets(message)) this.actions.push({ t: 'chat', j: json, pos: 0 });
  }

  notice(message) { this.chat(PREFIX + message); }

  actionBar(text) { this.actions.push({ t: 'chat', j: JSON.stringify({ text }), pos: 2 }); }

  title(title, subtitle = '', { fadeIn = 5, stay = 40, fadeOut = 10 } = {}) {
    this.actions.push({ t: 'title', title, sub: subtitle, fadeIn, stay, fadeOut });
  }

  sound(name, { volume = 1, pitch = 1 } = {}) { this.actions.push({ t: 'sound', name, volume, pitch }); }

  sendServerChat(message) {
    if (this.closed) return false;
    this.actions.push({ t: 'cmd', text: String(message).slice(0, 100) });
    return true;
  }

  enterLimbo() { /* the game shows its own screens */ }

  close(reason = 'left') {
    if (this.closed) return;
    this.closed = true;
    this.state = 'closed';
    this.app.bus.emit('session:leave', { session: this, reason });
    this.app.onSessionClosed(this);
    this.log.info(`${this.username} left (${reason})`);
  }
}

function safeText(json) {
  try {
    const c = JSON.parse(json);
    return typeof c === 'string' ? c : c.text || '';
  } catch { return String(json || ''); }
}

module.exports = { DirectSession };
