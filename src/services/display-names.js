'use strict';
const { componentToLegacy, parseComponent, replaceRank } = require('../core/text');

/**
 * Composes tab-list names from decorations added by several plugins.
 *
 * In 1.8 the tab list shows `displayName` when set, otherwise team prefix + name + team suffix.
 * Snully therefore rebuilds the full name (keeping Hypixel's team formatting) and adds
 * decorations around it, re-sending whenever teams or decorations change.
 * Tab sorting is by team, not display name, so Hypixel's ordering is preserved.
 */
class DisplayNames {
  constructor(app) {
    this.app = app;
    /** uuid -> Map<owner, {prefix, suffix, priority, name}> (name replaces the player's name, e.g. streamer mode) */
    this.decorations = new Map();
    this.pending = new Set();
    this.timer = null;
    /** uuids we have overridden on the client (to restore them when cleared) */
    this.applied = new Set();
  }

  install(pipeline, bus) {
    pipeline.add('server', 'player_info', (p) => this._onPlayerInfo(p), { owner: 'core:display-names', priority: -100 });
    bus.on('team:update', ({ players }) => {
      for (const name of players) {
        const entry = this._byName(name);
        if (entry && this.decorations.has(entry.uuid)) this._queue(entry.uuid);
      }
    }, 'core:display-names');
    bus.on('session:leave', () => { this.applied.clear(); this.pending.clear(); }, 'core:display-names');
    bus.on('world:change', () => { this.applied.clear(); }, 'core:display-names');
  }

  set(uuid, owner, { prefix = '', suffix = '', priority = 0, name = null, rank = null } = {}) {
    if (!this.decorations.has(uuid)) this.decorations.set(uuid, new Map());
    const map = this.decorations.get(uuid);
    const prev = map.get(owner);
    if (prev && prev.prefix === prefix && prev.suffix === suffix && prev.priority === priority && prev.name === name && prev.rank === rank) return;
    map.set(owner, { prefix, suffix, priority, name, rank });
    this._queue(uuid);
    if (this.decorations.size > 3000) {
      // Keep memory bounded: drop decorations of players no longer in tab.
      for (const id of this.decorations.keys()) if (!this.app.world.tab.has(id)) this.decorations.delete(id);
    }
  }

  clear(uuid, owner) {
    const map = this.decorations.get(uuid);
    if (!map || !map.delete(owner)) return;
    if (!map.size) this.decorations.delete(uuid);
    this._queue(uuid);
  }

  clearOwner(owner) {
    for (const [uuid, map] of this.decorations) {
      if (map.delete(owner)) {
        if (!map.size) this.decorations.delete(uuid);
        this._queue(uuid);
      }
    }
  }

  get(uuid) {
    return this.decorations.get(uuid);
  }

  /** Full legacy-formatted name for a tab entry (or null if not decorated). */
  compose(entry) {
    const map = this.decorations.get(entry.uuid);
    if (!map || !map.size) return null;
    const list = [...map.values()].sort((a, b) => b.priority - a.priority);
    const prefix = list.map((d) => d.prefix).filter(Boolean).join('');
    const suffix = list.map((d) => d.suffix).filter(Boolean).join('');
    let base = this._base(entry);
    const ranked = list.find((d) => d.rank);
    if (ranked) base = replaceRank(base, entry.name, ranked.rank) || base;
    const rename = list.find((d) => d.name);
    if (rename) base = base.split(entry.name).join(rename.name);
    // A name without colour of its own after a rank (e.g. one added from the API) takes the rank's
    // colour, as Hypixel draws it; otherwise the reset before the name would leave it white.
    let nameColor = '';
    if (prefix && !/^(?:§[0-9a-fr])*§[0-9a-f]/i.test(base)) {
      const m = /(§[0-9a-f])\[(?:VIP|MVP|YOUTUBE|ADMIN|GM|MOD|HELPER|OWNER|PIG|INNIT|EVENTS|MOJANG)[^[]*\]\s*$/.exec(prefix);
      if (m) nameColor = m[1];
    }
    return `${prefix}${prefix ? '§r' : ''}${nameColor}${base}${suffix ? '§r' : ''}${suffix}`;
  }

  _base(entry) {
    if (entry.displayName) {
      const c = parseComponent(entry.displayName);
      if (c) return componentToLegacy(c);
    }
    return this.app.world.formattedName(entry.name);
  }

  _byName(name) {
    for (const e of this.app.world.tab.values()) if (e.name === name) return e;
    return null;
  }

  _onPlayerInfo(packet) {
    const d = packet.data;
    if (d.action !== 'add_player' && d.action !== 'update_display_name') return;
    let changed = false;
    for (const item of d.data) {
      const entry = this.app.world.tab.get(item.uuid);
      if (!entry) continue;
      const composed = this.compose(entry);
      if (composed === null) { this.applied.delete(item.uuid); continue; }
      item.displayName = JSON.stringify({ text: composed });
      this.applied.add(item.uuid);
      this.pending.delete(item.uuid);
      changed = true;
    }
    if (changed) packet.markModified();
  }

  _queue(uuid) {
    this.pending.add(uuid);
    if (this.timer) return;
    const delay = this.app.config.get('performance.tabRefreshMs') ?? 150;
    this.timer = setTimeout(() => this.flush(), delay);
  }

  /** Send all pending updates in one player_info packet. */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const session = this.app.session;
    if (!session || !session.isPlaying || session.client.state !== 'play') { this.pending.clear(); return; }
    const data = [];
    for (const uuid of this.pending) {
      const entry = this.app.world.tab.get(uuid);
      if (!entry) continue;
      const composed = this.compose(entry);
      if (composed !== null) {
        data.push({ uuid, displayName: JSON.stringify({ text: composed }) });
        this.applied.add(uuid);
      } else if (this.applied.has(uuid)) {
        // Restore what the server had set (or nothing).
        data.push({ uuid, displayName: entry.displayName ?? undefined });
        this.applied.delete(uuid);
      }
    }
    this.pending.clear();
    if (data.length) session.client.write('player_info', { action: 'update_display_name', data });
  }
}

module.exports = { DisplayNames };
