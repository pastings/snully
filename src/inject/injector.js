'use strict';
// Internal mode: finds Minecraft 1.8.9 (vanilla, Forge or Lunar) and loads snully-agent.jar into it.
// The agent only draws (HUD + tag icons); the proxy still does everything else.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const paths = require('../core/paths');
const tagIcons = require('../../assets/tags/icons');
const { findJdk, javaBin, listGames } = require('./java');
const lunar = require('./lunar');
const { DirectSession } = require('./direct');
const agentJarBytes = require('./agent-jar');

const GLYPH_BASE = 0xEB00; // must match Game.PAGE in the agent
const SEEN_MS = 6000;

class Injector {
  constructor(app) {
    this.app = app;
    this.log = app.log.child('internal');
    this.running = false;
    this.state = 'off'; // off | no-java | no-agent | searching | injected
    /** pid -> { pid, client, status: 'loading'|'loaded'|'failed', error, at } */
    this.games = new Map();
    this.agent = { seenAt: 0, glyphs: false, frame: undefined, inWorld: false };
    /** Asks the game to open the in-game menu: { n, route }, n counts up. */
    this.menuRequest = { n: 0, route: 'home' };
    /** Sign-in checks the game is asked to make (Urchin): id -> { serverId, resolve, reject, timer } */
    this.joins = new Map();
    this.nextJoin = 1;
    this.jdk = undefined;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.state = 'searching';
    this.setUpLunar();
    this.tick();
    this.timer = setInterval(() => this.tick(), 3000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    this.state = 'off';
  }

  /**
   * A fixed path for a client's own "JVM arguments" setting (-javaagent:<this>). Lunar blocks loading
   * into a running game, so there Snully has to be loaded as the game starts. Kept up to date while
   * no game has it open.
   */
  stableJarPath() {
    const file = path.join(paths.home(), 'agent', 'snully-agent.jar');
    const bytes = agentJarBytes();
    if (!bytes) return null;
    try {
      paths.ensureDir(path.dirname(file));
      const same = fs.existsSync(file) && fs.statSync(file).size === bytes.length && fs.readFileSync(file).equals(bytes);
      if (!same) fs.writeFileSync(file, bytes);
    } catch { /* in use by a running game: the copy there stays */ }
    return file;
  }

  /** The JVM argument for clients that block loading later (Lunar). */
  javaAgentArg() {
    const jar = this.stableJarPath();
    if (!jar) return null;
    return /\s/.test(jar) ? `"-javaagent:${jar}"` : `-javaagent:${jar}`;
  }

  /** The agent jar on disk (Snully.exe carries it inside and writes it out once). */
  jarPath() {
    if (this._jar && fs.existsSync(this._jar)) return this._jar;
    const bytes = agentJarBytes();
    if (!bytes) return null;
    const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10);
    const dir = path.join(paths.home(), 'agent');
    paths.ensureDir(dir);
    const file = path.join(dir, `snully-agent-${hash}.jar`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, bytes);
    this._jar = file;
    return file;
  }

  async tick() {
    if (this.busy || !this.running) return;
    this.busy = true;
    try {
      const wasActive = this.glyphsActive();
      if (this.jdk === undefined || !this.jdk) this.jdk = findJdk();
      if (!this.jdk) { this.state = 'no-java'; return; }
      const jar = this.jarPath();
      if (!jar) { this.state = 'no-agent'; return; }
      const games = await listGames();
      const alive = new Set(games.map((g) => g.pid));
      for (const pid of this.games.keys()) if (!alive.has(pid)) { this.games.delete(pid); this.log.info(`Minecraft (pid ${pid}) closed`); }
      for (const g of games) {
        if (this.games.has(g.pid)) continue;
        if (this.agent.pid === g.pid && this.connected()) { // already loaded at game start
          this.games.set(g.pid, { ...g, status: 'loaded', via: 'start', at: Date.now() });
          continue;
        }
        this.games.set(g.pid, { ...g, status: 'loading', at: Date.now() });
        this.log.info(`Found ${g.client} 1.8.9 (pid ${g.pid}): loading Snully into it`);
        await this.inject(g.pid, jar);
      }
      this.state = [...this.games.values()].some((g) => g.status === 'loaded') ? 'injected' : 'searching';
      this.tellInGame();
      if (wasActive !== this.glyphsActive()) this.app.bus.emit('tags:changed', {});
    } catch (err) {
      this.log.warn(`Internal mode: ${err.message}`);
    } finally {
      this.busy = false;
    }
  }

  inject(pid, jar) {
    const ui = this.app.ui;
    const args = `port=${ui.port};token=${ui.token}`;
    return new Promise((resolve) => {
      execFile(javaBin(this.jdk), ['-cp', jar, 'snully.agent.Attach', String(pid), jar, args], { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
        const g = this.games.get(pid);
        if (err) {
          const msg = (stderr || err.message).trim().split('\n').pop();
          if (/does not support the attach mechanism|DisableAttachMechanism/i.test(msg)) {
            // The client turned off loading into a running game (Lunar does). It can still load Snully at start.
            if (g) { g.status = 'blocked'; g.error = 'This client blocks loading into a running game.'; }
            this.explainBlocked(g ? g.client : 'This client');
          } else {
            if (g) { g.status = 'failed'; g.error = msg; }
            this.log.warn(`Could not load Snully into Minecraft (pid ${pid}): ${msg}`);
          }
        } else {
          if (g) g.status = 'loaded';
          this.log.info(`Snully is now inside Minecraft (pid ${pid})`);
        }
        resolve();
      });
    });
  }

  /**
   * Lunar blocks loading into a running game, so Snully adds itself to Lunar's JVM arguments
   * (Lunar launcher → Settings → JVM Arguments) and loads as the game starts.
   */
  setUpLunar() {
    const arg = this.javaAgentArg();
    if (!arg) return null;
    const r = lunar.ensureJavaAgent(arg);
    this.lunar = r;
    if (r.status === 'added') this.log.info('Added Snully to Lunar\'s JVM arguments. Lunar games started from now on load Snully (restart Lunar if it is open).');
    else if (r.status === 'error') this.log.warn(`Could not add Snully to Lunar's JVM arguments (${r.error}). Add it yourself in the Lunar launcher, Settings → JVM Arguments:\n    ${arg}`);
    return r;
  }

  /** A client blocked loading into its running game (Lunar): it loads Snully at the next start instead. */
  explainBlocked(client) {
    const arg = this.javaAgentArg();
    const r = client === 'Lunar' ? this.setUpLunar() : null;
    if (r && (r.status === 'added' || r.status === 'present')) {
      this.log.warn('This Lunar game was started before Snully was added to it. Close Minecraft and the Lunar launcher, then launch again: Snully loads with the game from then on.');
    } else {
      this.log.warn(`${client} blocks loading Snully into a running game. One-time setup: in the ${client === 'Lunar' ? 'Lunar launcher, Settings → JVM Arguments' : "launcher's JVM arguments"}, add\n    ${arg}\n  then restart the game. Snully loads with it from then on (or keep using Snully the External way).`);
    }
    this.blocked = { client, arg, at: Date.now(), auto: !!r && (r.status === 'added' || r.status === 'present') };
    this.tellInGame();
  }

  /** Say it in chat too, once, as soon as the player is in game. */
  tellInGame() {
    const s = this.app.session;
    if (!this.blocked || this.toldInGame || !s || !s.isPlaying) return;
    if ([...this.games.values()].some((g) => g.status === 'loaded')) return;
    this.toldInGame = true;
    const where = this.blocked.client === 'Lunar' ? 'Lunar launcher → Settings → JVM Arguments' : "your launcher's JVM arguments";
    try {
      if (this.blocked.auto) s.notice(`§fSnully added itself to Lunar. §7Close Minecraft and the Lunar launcher, then launch again: Snully loads inside the game from then on.`);
      else s.notice(`§f${this.blocked.client} blocks loading Snully into a running game. §7One-time setup: add Snully's JVM argument in §f${where}§7, then restart the game. §8It's in the Snully console window.`);
    } catch { /* left the game */ }
  }

  /** The agent polls /api/agent; each poll lands here. `frame`: its drawing hook runs (undefined from older agents). */
  agentSeen({ glyphs, pid = 0, frame, auth }) {
    const was = this.glyphsActive();
    const couldSignIn = this.canSignIn();
    if (auth !== undefined) this.agent.auth = !!auth;
    this.agent.seenAt = Date.now();
    this.agent.glyphs = !!glyphs;
    this.agent.frame = frame;
    if (pid) {
      this.agent.pid = pid;
      const g = this.games.get(pid);
      if (frame === null) { /* the game is still starting: nothing drawn yet */ } else if (g && frame === false && g.status !== 'no-hook') {
        g.status = 'no-hook';
        this.log.warn(`Snully reached ${g.client}, but could not hook into its drawing: no overlay or menu in this game. Update Snully, then restart the game.`);
      } else if (g && frame !== false && g.status !== 'loaded') { g.status = 'loaded'; g.error = null; g.via = 'start'; this.log.info(`Snully is inside ${g.client} (loaded at game start)`); }
    }
    if (was !== this.glyphsActive()) this.app.bus.emit('tags:changed', {});
    // The game can now sign in to Urchin: look everyone up again.
    if (!couldSignIn && this.canSignIn() && this.app.cheaterTags) { this.app.cheaterTags.clearCache(); this.app.bus.emit('tags:changed', {}); }
  }

  connected() { return Date.now() - this.agent.seenAt < SEEN_MS; }

  /** Snully draws inside a running game right now (Internal mode): menu and notifications work. */
  inGame() { return this.app.mode === 'internal' && this.connected() && this.agent.frame !== false && this.agent.frame !== null; }

  /** The game is signed in and can do Mojang's part of a sign-in check (Urchin) for Snully. */
  canSignIn() { return this.app.mode === 'internal' && this.connected() && !!this.agent.auth; }

  /** Ask the game to tell Mojang it joins `serverId` (with its own session). Resolves when it did. */
  gameJoin(serverId, timeoutMs = 15000) {
    if (!this.canSignIn()) return Promise.reject(new Error('the game cannot sign in'));
    const id = String(this.nextJoin++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.joins.delete(id); reject(new Error('the game did not answer')); }, timeoutMs);
      if (timer.unref) timer.unref();
      this.joins.set(id, { serverId, resolve, reject, timer });
    });
  }

  /** What the game should do next (sent with every poll until it answers). */
  pendingJoins() { return [...this.joins.entries()].map(([id, j]) => ({ id, serverId: j.serverId })); }

  /** The game's answer: { id, ok, error }. */
  joinResult({ id, ok, error } = {}) {
    const j = this.joins.get(String(id));
    if (!j) return;
    this.joins.delete(String(id));
    clearTimeout(j.timer);
    if (ok) j.resolve(); else j.reject(new Error(String(error || 'Mojang refused the check').slice(0, 200)));
  }

  /** Open the in-game menu at a route (home, players, settings/…). */
  openMenu(route = 'home') { this.menuRequest = { n: this.menuRequest.n + 1, route }; }

  /**
   * One report from the game (Internal mode). When the player joined a server straight from the game,
   * Snully runs a direct session on what the game reports: no proxy needed.
   * @returns {{direct: boolean, commands: string[], actions: object[]}}
   */
  onReport({ snap, events } = {}) {
    const app = this.app;
    let s = app.session && !app.session.closed ? app.session : null;
    const direct = s && s.direct ? s : null;
    const inWorld = !!(snap && snap.inWorld);
    if (snap) this.agent.inWorld = inWorld;
    const server = inWorld ? String(snap.server || '') : '';
    // Joined through Snully's proxy: the proxy session has it all already.
    const viaProxy = /^(localhost|127\.0\.0\.1|\[?::1\]?)(:|$)/i.test(server) || (s && !s.direct);
    if (direct && (!inWorld || app.mode !== 'internal' || direct.server !== server)) {
      direct.close(inWorld ? 'changed server' : 'left the server');
      s = null;
    }
    if (inWorld && app.mode === 'internal' && !s && !viaProxy && snap.self && snap.self.u) {
      s = new DirectSession(app, { name: snap.self.n, uuid: snap.self.u, server });
      app.session = s;
      app.refreshMotd();
    }
    if (!s || !s.direct) return { direct: false, commands: [], actions: [] };
    try { s.update(snap); } catch (err) { this.log.debug('direct update failed', { error: err.message }); }
    for (const e of events || []) {
      try {
        if (e.t === 'chat') s.onChat(e.id, e.j);
        else if (e.t === 'cmd') s.onCommand(e.text);
      } catch (err) { this.log.warn(`In-game event failed: ${err.message}`); }
    }
    return { direct: true, commands: this.commandRoots(), actions: s.drain() };
  }

  /** First words the game keeps back for Snully (its commands and aliases). */
  commandRoots() {
    const c = this.app.commands;
    const aliases = Object.keys(this.app.config.get('aliases') || {}).map((a) => a.replace(/^\//, ''));
    return [...new Set(['snully', 'sn', ...c.shortRoots.keys(), ...aliases].map((x) => x.toLowerCase()))];
  }

  /** Tag icons can be written as font characters (the game has them). */
  glyphsActive() { return this.app.mode === 'internal' && this.agent.glyphs && this.connected(); }

  /** A tag icon as one character for tab and chat, or null when the game cannot show it. */
  glyph(iconName) {
    if (!this.glyphsActive()) return null;
    const i = tagIcons.names().indexOf(iconName);
    return i < 0 ? null : String.fromCharCode(GLYPH_BASE + i);
  }

  status() {
    if (!this.jdk) this.jdk = findJdk();
    return {
      mode: this.app.mode,
      state: this.state,
      java: this.jdk || null,
      agent: { connected: this.connected(), glyphs: this.agent.glyphs },
      javaAgentArg: this.javaAgentArg(),
      lunar: this.lunar || null,
      blocked: this.blocked || null,
      games: [...this.games.values()].map(({ pid, client, status, error }) => ({ pid, client, status, error: error || null })),
    };
  }
}

module.exports = { Injector, GLYPH_BASE };
