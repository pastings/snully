'use strict';
const mc = require('minecraft-protocol');
const { AuthManager } = require('./auth');
const { THEME, PREFIX, LINE, heading, ChatBuilder, componentToLegacy, parseComponent, strip } = require('../core/text');

const PLAY = mc.states.PLAY;
const LIMBO_ENTITY_ID = 0x7ff0_0001;
const MIN_CONNECT_INTERVAL_MS = 4000;

/**
 * One connected player: the local client ⇄ Snully ⇄ upstream server.
 *
 * States: 'init' → ('auth') → 'connecting' → 'play'; any failure → 'limbo'; 'closed' at the end.
 * While in limbo the player stays connected in an empty world and can sign in, reconnect or switch
 * servers. Moving from limbo (or one server) to a server uses a second Join Game packet,
 * which the 1.8 client handles by building a fresh world — no relog needed.
 */
// Minecraft 1.8 disconnects the player on a chat packet longer than 32767 characters
// ("The received string length is longer than maximum allowed"). Long messages (a big lobby,
// many hover cards) are split at line breaks into several packets; a single line that is still
// too long loses its hover text, and as a last resort is cut.
const CHAT_LIMIT = 30000;
function chatPackets(message) {
  const whole = typeof message === 'string' ? JSON.stringify({ text: message }) : JSON.stringify(message);
  if (whole.length <= CHAT_LIMIT) return [whole];
  if (typeof message === 'string' || !Array.isArray(message.extra)) {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    return [JSON.stringify({ text: text.slice(0, 8000) })];
  }
  // Group the parts into lines.
  const lines = [[]];
  for (const part of message.extra) {
    if (part && part.text === '\n') lines.push([]);
    else lines[lines.length - 1].push(part);
  }
  const fit = (parts) => {
    let json = JSON.stringify({ text: '', extra: parts.length ? parts : [{ text: '' }] });
    if (json.length <= CHAT_LIMIT) return json;
    const bare = parts.map((p) => { const { hoverEvent, ...rest } = p || {}; return rest; });
    json = JSON.stringify({ text: '', extra: bare.length ? bare : [{ text: '' }] });
    return json.length <= CHAT_LIMIT ? json : JSON.stringify({ text: bare.map((p) => p.text || '').join('').slice(0, 8000) });
  };
  const out = [];
  let chunk = [];
  for (const line of lines) {
    const next = chunk.length ? [...chunk, { text: '\n' }, ...line] : line;
    if (chunk.length && JSON.stringify(next).length > CHAT_LIMIT - 40) { out.push(fit(chunk)); chunk = line; }
    else chunk = next;
  }
  out.push(fit(chunk));
  return out;
}

class Session {
  constructor(app, client) {
    this.app = app;
    this.client = client;
    this.log = app.log.child('session');
    this.username = client.username;
    this.uuid = client.uuid;
    this.upstream = null;
    this.state = 'init';
    this.joined = false; // client has received a Join Game
    this.clientDimension = 0;
    this.kickReason = null;
    this.lastError = null;
    this.lastConnectAt = 0;
    this.limboTimer = null;
    this.limboIds = new Set();
    this.closed = false;
    this.target = { ...app.config.get('target') };
    this.stats = {
      startedAt: Date.now(), joinedAt: null, reconnects: 0,
      packetsIn: 0, packetsOut: 0, bytesIn: 0, bytesOut: 0, modified: 0, cancelled: 0,
    };

    client.on('packet', (data, meta, buffer, fullBuffer) => this._onClientPacket(data, meta, fullBuffer));
    client.on('end', () => this.close('client left'));
    client.on('error', (err) => this.log.debug('client error', { error: err.message }));
  }

  // ───────────────────────────── connection ─────────────────────────────

  async connect({ reason = 'initial' } = {}) {
    if (this.closed) return;
    const now = Date.now();
    if (now - this.lastConnectAt < MIN_CONNECT_INTERVAL_MS) {
      this.notice(`${THEME.warn}Please wait a few seconds before reconnecting.`);
      return;
    }
    this.lastConnectAt = now;
    if (reason !== 'initial') this.stats.reconnects++;
    this._dropUpstream();
    this.kickReason = null;
    this.lastError = null;

    let authFn = 'offline';
    if (this.app.config.get('auth.mode') === 'microsoft') {
      this.state = 'auth';
      if (!this.app.auth.hasCache(this.username)) {
        this.enterLimbo('Microsoft sign-in', [`${THEME.muted}Signing in to ${THEME.text}${this.username}${THEME.muted}…`]);
      }
      let session;
      try {
        session = await this.app.auth.login(this.username, (code) => this._showAuthCode(code));
        this.app.authPrompt = null;
      } catch (err) {
        this.app.authPrompt = null;
        this.log.warn('Microsoft sign-in failed', { error: err.message });
        this.enterLimbo('Sign-in failed', [`${THEME.bad}${err.message}`], { retry: true });
        return;
      }
      if (this.closed) return;
      if (session.profile.name.toLowerCase() !== this.username.toLowerCase()) {
        this.enterLimbo('Wrong account', [
          `${THEME.muted}You launched Minecraft as ${THEME.text}${this.username}${THEME.muted},`,
          `${THEME.muted}but signed in to Microsoft as ${THEME.text}${session.profile.name}${THEME.muted}.`,
          `${THEME.muted}Use ${THEME.accent}/snully reauth${THEME.muted} and sign in with the matching account.`,
        ]);
        return;
      }
      this.mcAuth = session; // used by Snully itself only (e.g. Urchin's Minecraft sign-in), never by plugins
      authFn = AuthManager.authFunction(session);
    }

    this.state = 'connecting';
    const { host, port } = this.target;
    this.log.info(`Connecting ${this.username} to ${host}:${port}`);
    const up = mc.createClient({
      host, port, version: '1.8.9', username: this.username, auth: authFn,
      keepAlive: false, // the real client answers Hypixel's keep-alives
      hideErrors: true,
      connectTimeout: 15000,
    });
    this.upstream = up;

    up.on('packet', (data, meta, buffer, fullBuffer) => {
      if (up !== this.upstream) return;
      if (meta.state === mc.states.LOGIN && meta.name === 'disconnect') {
        this.kickReason = legacyReason(data.reason);
        return;
      }
      if (meta.state !== PLAY) return;
      if (meta.name === 'login') this._onUpstreamJoin(data);
      else this._onServerPacket(data, meta, fullBuffer);
    });
    up.on('error', (err) => {
      if (up !== this.upstream) return;
      this.lastError = err;
      this.log.debug('upstream error', { error: err.message });
    });
    up.on('end', (reason) => this._onUpstreamEnd(up, reason));
  }

  _onUpstreamJoin(packet) {
    const c = this.client;
    if (c.state !== PLAY) return;
    if (!this.joined) {
      c.write('login', packet);
      this.joined = true;
    } else {
      // Second Join Game: the client rebuilds its world. A dimension bounce guarantees a clean world on all clients.
      this._clearClientTab();
      c.write('login', packet);
      const temp = packet.dimension === 0 ? -1 : 0;
      c.write('respawn', { dimension: temp, difficulty: packet.difficulty, gamemode: packet.gameMode & 0x7, levelType: packet.levelType });
      c.write('respawn', { dimension: packet.dimension, difficulty: packet.difficulty, gamemode: packet.gameMode & 0x7, levelType: packet.levelType });
    }
    this._leaveLimbo();
    this.clientDimension = packet.dimension;
    this.state = 'play';
    this.stats.joinedAt = Date.now();
    this.app.world.onJoinGame(packet, { uuid: this.uuid, name: this.username });
    this.log.info(`${this.username} joined ${this.target.host}`);
    this.app.bus.emit('session:join', { session: this, target: this.target });
  }

  _onUpstreamEnd(up, reason) {
    if (up !== this.upstream) return; // replaced on purpose
    this.upstream = null;
    if (this.closed) return;
    const wasPlaying = this.state === 'play';
    const why = this.kickReason || (this.lastError && friendlyError(this.lastError)) || reason || 'Connection closed';
    this.log.info(`Upstream closed: ${strip(why)}`);
    if (wasPlaying) this.app.bus.emit('session:leave', { session: this, reason: why });
    this.enterLimbo(wasPlaying ? 'Disconnected' : 'Could not connect', [`${THEME.text}${why}`], { retry: true });
  }

  _dropUpstream() {
    const up = this.upstream;
    if (!up) return;
    const wasPlaying = this.state === 'play';
    this.upstream = null;
    safeEnd(up, 'Snully reconnect');
    if (wasPlaying) this.app.bus.emit('session:leave', { session: this, reason: 'reconnect' });
  }

  /** Switch the upstream target and reconnect in place. */
  switchTarget(target) {
    this.target = { host: target.host, port: target.port || 25565 };
    return this.connect({ reason: 'switch' });
  }

  close(reason) {
    if (this.closed) return;
    this.closed = true;
    this._leaveLimbo();
    const wasPlaying = this.state === 'play';
    this.state = 'closed';
    this._dropUpstreamSilently();
    if (wasPlaying) this.app.bus.emit('session:leave', { session: this, reason });
    if (this.client.state === PLAY) safeEnd(this.client, reason);
    this.app.onSessionClosed(this);
    this.log.info(`${this.username} disconnected (${reason})`);
  }

  _dropUpstreamSilently() {
    const up = this.upstream;
    this.upstream = null;
    if (up) safeEnd(up);
  }

  // ───────────────────────────── packets ─────────────────────────────

  _onServerPacket(data, meta, fullBuffer) {
    const name = meta.name;
    const s = this.stats;
    s.packetsIn++;
    s.bytesIn += fullBuffer.length;

    if (name === 'kick_disconnect') {
      this.kickReason = legacyReason(data.reason);
      // Shown in limbo instead of dropping the player to the menu. Close our side now
      // rather than waiting for the server to drop the socket.
      const up = this.upstream;
      setImmediate(() => safeEnd(up, 'kicked'));
      return;
    }
    if (name === 'respawn') this.clientDimension = data.dimension;

    const c = this.client;
    if (c.state !== PLAY) return;
    this.app.world.observeServer(name, data);

    if (!this.app.pipeline.hasHooks('server', name)) { c.writeRaw(fullBuffer); return; }
    const p = this.app.pipeline.run('server', name, data, this);
    if (p.cancelled) { s.cancelled++; return; }
    if (p.modified) { s.modified++; c.write(name, p.data); } else c.writeRaw(fullBuffer);
  }

  _onClientPacket(data, meta, fullBuffer) {
    if (meta.state !== PLAY) return;
    const name = meta.name;

    if (name === 'keep_alive' && this.limboIds.delete(data.keepAliveId)) return;

    if (name === 'chat' && data.message.startsWith('/')) {
      if (this.app.commands.handle(this, data.message)) return;
    }
    if (name === 'tab_complete' && data.text.startsWith('/')) {
      if (this.app.commands.handleTabComplete(this, data.text)) return;
    }
    // Clicks, closes and confirmations for Snully's settings GUI never reach the server.

    const up = this.upstream;
    if (this.state !== 'play' || !up || up.state !== PLAY) return; // limbo: nothing goes upstream

    this.stats.packetsOut++;
    this.stats.bytesOut += fullBuffer.length;
    this.app.world.observeClient(name, data);

    if (!this.app.pipeline.hasHooks('client', name)) { up.writeRaw(fullBuffer); return; }
    const p = this.app.pipeline.run('client', name, data, this);
    if (p.cancelled) return;
    if (p.modified) up.write(name, p.data); else up.writeRaw(fullBuffer);
  }

  // ───────────────────────────── limbo ─────────────────────────────

  /** Park the player in an empty world with a message and actions. */
  enterLimbo(title, lines = [], { retry = false } = {}) {
    const c = this.client;
    if (this.closed || c.state !== PLAY) return;
    const wasPlaying = this.state === 'play';
    this.state = 'limbo';
    if (!this.joined) {
      c.write('login', { entityId: LIMBO_ENTITY_ID, gameMode: 2, dimension: 1, difficulty: 0, maxPlayers: 1, levelType: 'default', reducedDebugInfo: false });
      this.joined = true;
      this.clientDimension = 1;
    } else if (wasPlaying || this.clientDimension !== 1) {
      this._clearClientTab();
      const temp = this.clientDimension === 1 ? 0 : 1;
      c.write('respawn', { dimension: temp, difficulty: 0, gamemode: 2, levelType: 'default' });
      if (temp !== 1) c.write('respawn', { dimension: 1, difficulty: 0, gamemode: 2, levelType: 'default' });
      this.clientDimension = 1;
    }
    c.write('position', { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, flags: 0 });
    if (!this.limboTimer) {
      this.limboTimer = setInterval(() => {
        if (c.state !== PLAY) return;
        const id = Math.floor(Math.random() * 0x7fffffff);
        this.limboIds.add(id);
        if (this.limboIds.size > 16) this.limboIds.delete(this.limboIds.values().next().value);
        c.write('keep_alive', { keepAliveId: id });
      }, 10000);
    }
    this.app.world.reset();
    this.app.bus.emit('world:change', { reason: 'limbo', dimension: 1 });

    const chat = new ChatBuilder()
      .text(heading(`${title}`)).newline();
    for (const l of lines) chat.text(`  ${l}`).newline();
    chat.newline().text('  ');
    if (retry) chat.button('Reconnect', '/snully reconnect', `${THEME.muted}Connect to ${this.target.host} again`).space();
    chat.button('Servers', '/snully server', `${THEME.muted}Pick another server`).space()
      .button('Help', '/snully help', `${THEME.muted}All commands`).newline()
      .text(LINE);
    this.chat(chat.toJSON());
    this.title(`${THEME.accent}§lSnully`, `${THEME.muted}${title}`);
  }

  _leaveLimbo() {
    if (this.limboTimer) { clearInterval(this.limboTimer); this.limboTimer = null; }
  }

  _showAuthCode(code) {
    const url = `${code.verification_uri}?otc=${encodeURIComponent(code.user_code)}`;
    this.log.info(`Microsoft sign-in needed for ${this.username}: open ${code.verification_uri} and enter ${code.user_code}`);
    // The Snully window shows the same code with a copy button; open it if it isn't.
    this.app.authPrompt = { username: this.username, code: code.user_code, uri: code.verification_uri, url, expiresAt: Date.now() + (code.expires_in || 900) * 1000 };
    this.app.bus.emit('auth:code', this.app.authPrompt);
    if (this.app.appWindow && !this.app.appWindow.isOpen()) this.app.appWindow.open('dashboard').catch(() => {});
    this.enterLimbo('Microsoft sign-in', [
      `${THEME.muted}One time only: go to ${THEME.text}microsoft.com/link${THEME.muted} and enter ${THEME.accent}§l${code.user_code}`,
      `${THEME.muted}The code is also in the Snully window, with a copy button.`,
      `${THEME.muted}You sign in on Microsoft's own site: Snully never sees your password.`,
    ]);
    this.chat(new ChatBuilder().text('  ').text(`${THEME.accent}§n${code.verification_uri}`, { url, hover: `${THEME.muted}Open Microsoft's sign-in page\n${THEME.dim}${code.verification_uri}` }).toJSON());
  }

  _clearClientTab() {
    const world = this.app.world;
    if (world.tab.size && this.client.state === PLAY) {
      this.client.write('player_info', { action: 'remove_player', data: [...world.tab.keys()].map((uuid) => ({ uuid })) });
    }
    world.tab.clear();
  }

  // ───────────────────────────── output helpers ─────────────────────────────

  get isPlaying() { return this.state === 'play'; }

  /** Send a chat line to the player (string with § codes, or a JSON component). */
  chat(message) {
    if (this.client.state !== PLAY) return;
    for (const json of chatPackets(message)) this.client.write('chat', { message: json, position: 0 });
  }

  /** Prefixed Snully message. */
  notice(message) { this.chat(PREFIX + message); }

  actionBar(text) {
    if (this.client.state !== PLAY) return;
    this.client.write('chat', { message: JSON.stringify({ text }), position: 2 });
  }

  title(title, subtitle = '', { fadeIn = 5, stay = 40, fadeOut = 10 } = {}) {
    const c = this.client;
    if (c.state !== PLAY) return;
    c.write('title', { action: 2, fadeIn, stay, fadeOut });
    if (subtitle) c.write('title', { action: 1, text: JSON.stringify({ text: subtitle }) });
    c.write('title', { action: 0, text: JSON.stringify({ text: title }) });
  }

  sound(name, { volume = 1, pitch = 1 } = {}) {
    const c = this.client;
    if (c.state !== PLAY) return;
    const s = this.app.world.self;
    c.write('named_sound_effect', {
      soundName: name, x: Math.round(s.x * 8), y: Math.round(s.y * 8), z: Math.round(s.z * 8),
      volume, pitch: Math.max(0, Math.min(255, Math.round(pitch * 63))),
    });
  }

  /** Send a chat line/command to the server as the player. */
  sendServerChat(message) {
    const up = this.upstream;
    if (this.state !== 'play' || !up || up.state !== PLAY) return false;
    up.write('chat', { message: String(message).slice(0, 100) });
    return true;
  }
}

/** End a connection unless its socket is already closed (end() would arm a 30 s timer for nothing). */
function safeEnd(conn, reason) {
  if (!conn || conn.ended) return;
  try { conn.end(reason); } catch { /* already closing */ }
}

function legacyReason(reason) {
  const c = parseComponent(reason);
  return c ? componentToLegacy(c) : String(reason);
}

function friendlyError(err) {
  switch (err.code) {
    case 'ECONNREFUSED': return 'The server refused the connection.';
    case 'ENOTFOUND': return 'Server address not found (check your internet connection).';
    case 'ETIMEDOUT': return 'Connection timed out.';
    case 'ECONNRESET': return 'Connection was reset.';
    default: return err.message;
  }
}

module.exports = { chatPackets, Session };
