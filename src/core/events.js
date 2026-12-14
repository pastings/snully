'use strict';

/**
 * Event bus with per-listener error isolation and ownership tracking.
 * A listener that throws never breaks other listeners or the packet flow;
 * the error is reported to `onError(owner, err, event)`.
 */
class EventBus {
  constructor({ onError } = {}) {
    /** @type {Map<string, Array<{fn: Function, owner: string}>>} */
    this.listeners = new Map();
    this.onError = onError || ((owner, err) => console.error(`[${owner}]`, err));
  }

  on(event, fn, owner = 'core') {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    const entry = { fn, owner };
    this.listeners.get(event).push(entry);
    return () => this.off(event, entry);
  }

  off(event, entry) {
    const list = this.listeners.get(event);
    if (!list) return;
    const i = list.indexOf(entry);
    if (i >= 0) list.splice(i, 1);
  }

  /** Remove every listener registered by `owner`. */
  removeOwner(owner) {
    for (const [event, list] of this.listeners) {
      this.listeners.set(event, list.filter((l) => l.owner !== owner));
    }
  }

  has(event) {
    const list = this.listeners.get(event);
    return !!list && list.length > 0;
  }

  emit(event, payload) {
    const list = this.listeners.get(event);
    if (!list || !list.length) return;
    for (const { fn, owner } of list.slice()) {
      try {
        const r = fn(payload);
        if (r && typeof r.catch === 'function') r.catch((err) => this.onError(owner, err, event));
      } catch (err) {
        this.onError(owner, err, event);
      }
    }
  }
}

module.exports = { EventBus };
