'use strict';

/**
 * Tracks which Hypixel server / game / map the player is on, using Hypixel's `/locraw`
 * command. Snully sends it once after each world change and hides the JSON reply it asked for.
 * A reply the player requested themselves is left visible.
 *
 * Reply examples:
 *   {"server":"lobby12","gametype":"BEDWARS","lobbyname":"bedwarslobby12"}
 *   {"server":"mini123A","gametype":"BEDWARS","mode":"BEDWARS_EIGHT_ONE","map":"Aquarium"}
 */
class Locraw {
  constructor(app) {
    this.app = app;
    this.current = null;
    this.requestedAt = 0;
    this.timer = null;
    this.history = [];
  }

  install(pipeline, bus) {
    bus.on('world:change', (e) => {
      this.current = null;
      if (e.reason === 'limbo') return;
      this.schedule();
    }, 'core:locraw');
    bus.on('session:leave', () => { this.current = null; clearTimeout(this.timer); }, 'core:locraw');
    pipeline.add('server', 'chat', (p) => this._onChat(p), { owner: 'core:locraw', priority: 100 });
  }

  isHypixel() {
    const s = this.app.session;
    return !!s && /(^|\.)hypixel\.net$/i.test(s.target.host);
  }

  schedule(delay = 1200) {
    clearTimeout(this.timer);
    if (!this.app.config.get('hypixel.autoLocraw') || !this.isHypixel()) return;
    // Hypixel sends several world changes in a row when switching servers; wait for it to settle.
    this.timer = setTimeout(() => this.request(), delay);
  }

  request() {
    const s = this.app.session;
    if (!s || !s.isPlaying) return false;
    this.requestedAt = Date.now();
    return s.sendServerChat('/locraw');
  }

  _onChat(packet) {
    if (packet.data.position === 2) return;
    const msg = packet.data.message;
    if (!msg.includes('\\"server\\"') && !msg.includes('"server"')) return;
    let data = null;
    try {
      const component = JSON.parse(msg);
      const text = typeof component === 'string' ? component : flatten(component);
      if (!/^\s*\{"server":/.test(text)) return;
      data = JSON.parse(text.trim());
    } catch { return; }
    if (!data || typeof data.server !== 'string') return;
    const expected = Date.now() - this.requestedAt < 8000;
    if (expected) { packet.cancel(); this.requestedAt = 0; }
    this.current = { ...data, at: Date.now() };
    this.history.push(this.current);
    if (this.history.length > 20) this.history.shift();
    this.app.bus.emit('locraw', this.current);
  }
}

function flatten(c) {
  if (typeof c === 'string') return c;
  let s = c.text || '';
  if (Array.isArray(c.extra)) for (const e of c.extra) s += flatten(e);
  return s;
}

module.exports = { Locraw };
