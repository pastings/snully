'use strict';
const { strip } = require('../core/text');
const tagIcons = require('../../assets/tags/icons');

/**
 * Notifications drawn by Snully inside the game (Internal mode), in a corner, instead of lines in chat.
 * The game asks for recent ones with every poll and shows each new one once.
 *
 * A toast: { id, time, icon, title, text, lines: [{ icon, text }], ttl }
 *   lines  more rows, each with an icon (or `tag`: a cheater tag, whose icon is used)
 *   icon   a tag icon name (assets/tags/icons.js), e.g. 'cheater-blatant', or 'ui:<name>' for a line icon
 *   text   one line; § colour codes are kept (prestige colours), Snully draws the rest in grey and white
 */
class Toasts {
  constructor(app) {
    this.app = app;
    this.list = [];
    this.nextId = 1;
  }

  /** Toasts can be shown: Internal mode, Snully drawing in the game, and not turned off. */
  active() {
    const inj = this.app.inject;
    return !!(inj && inj.inGame() && this.app.config.get('notifications.toasts') !== false);
  }

  /**
   * Show a toast when possible.
   * @returns {boolean} false when it could not be shown (then send it to chat as before)
   */
  push(t) {
    if (!this.active()) return false;
    const toast = {
      id: this.nextId++,
      time: Date.now(),
      icon: t.icon || (t.tag ? tagIcons.iconFor(t.tag) : 'info'),
      title: clean(t.title || ''),
      text: clean(t.text || t.message || ''),
      lines: (t.lines || []).slice(0, 8).map((l) => ({ icon: l.icon || (l.tag ? tagIcons.iconFor(l.tag) : null), text: clean(l.text || '') })),
      ttl: Math.max(2000, Math.min(30000, t.ttl || (this.app.config.get('notifications.toast.seconds') || 6) * 1000 * (t.lines && t.lines.length ? 1.5 : 1))),
    };
    this.list.push(toast);
    if (this.list.length > 30) this.list.shift();
    return true;
  }

  /** What the game gets with each poll: the last few, newest last. */
  recent() {
    const now = Date.now();
    return this.list.filter((t) => now - t.time < t.ttl + 2000).slice(-6);
  }
}

/** Keep § colours, drop formatting codes the menu font has no use for (bold, italic, obfuscated…). */
function clean(s) {
  return String(s).replace(/§[k-o]/gi, '').replace(/\s+/g, ' ').trim();
}

module.exports = { Toasts, clean, strip };
