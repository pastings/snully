'use strict';

/**
 * Synchronous packet pipeline.
 *
 * Each direction ('server' = Hypixel→client, 'client' = client→Hypixel) has hooks per packet name.
 * Hooks run in priority order and may:
 *   - `packet.cancel()`      drop the packet
 *   - `packet.replace(data)` substitute new data (re-encoded on forward)
 *   - mutate `packet.data` and call `packet.markModified()`
 * Unmodified packets are forwarded as their original bytes, so nothing is re-encoded needlessly
 * and ordering is always preserved (no async work happens between receive and forward).
 */
class Pipeline {
  constructor({ onError } = {}) {
    this.hooks = { server: new Map(), client: new Map() };
    this.onError = onError || ((owner, err) => console.error(owner, err));
  }

  add(direction, name, fn, { owner = 'core', priority = 0 } = {}) {
    const map = this.hooks[direction];
    if (!map) throw new Error(`Unknown direction ${direction}`);
    if (!map.has(name)) map.set(name, []);
    const entry = { fn, owner, priority };
    const list = map.get(name);
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority);
    return () => {
      const i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
    };
  }

  removeOwner(owner) {
    for (const map of Object.values(this.hooks)) {
      for (const [name, list] of map) map.set(name, list.filter((h) => h.owner !== owner));
    }
  }

  hasHooks(direction, name) {
    const list = this.hooks[direction].get(name);
    return !!list && list.length > 0;
  }

  /**
   * Run hooks for one packet. Returns { cancelled, modified, data }.
   */
  run(direction, name, data, session) {
    const list = this.hooks[direction].get(name);
    const packet = {
      name,
      direction,
      data,
      session,
      cancelled: false,
      modified: false,
      cancel() { this.cancelled = true; },
      replace(next) { this.data = next; this.modified = true; },
      markModified() { this.modified = true; },
    };
    if (!list || !list.length) return packet;
    for (const hook of list.slice()) {
      try {
        hook.fn(packet);
      } catch (err) {
        this.onError(hook.owner, err, `${direction}:${name}`);
      }
      if (packet.cancelled) break;
    }
    return packet;
  }
}

module.exports = { Pipeline };
