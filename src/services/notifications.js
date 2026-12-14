'use strict';
const { THEME, PREFIX, wrapLegacy } = require('../core/text');

/** Tag icons for in-game notifications (Internal mode), one per category. */
const CATEGORY_ICON = {
  general: 'info', tags: 'cheater-blatant', blacklist: 'blacklist', behavior: 'anticheat', queue: 'sniper', items: 'caution',
  nicks: 'alt', party: 'info', network: 'info', bedwars: 'info', game: 'info',
};
const CATEGORY_NAME = {
  general: 'Snully', tags: 'Cheater tags', blacklist: 'Blacklist', behavior: 'Anticheat', queue: 'Queue', items: 'Item alert',
  nicks: 'Nicks', party: 'Party', network: 'Network', bedwars: 'BedWars', game: 'Game',
};

const CATEGORY_LABEL = {
  general: '§f●', blacklist: '§c⚑', nicks: '§6✎', behavior: '§c§lAC§r', party: '§b☺', bedwars: '§c❤', network: '§a⇅',
  tags: '§c⚠', items: '§6⚔', queue: '§e⚠',
};

/**
 * Routes alerts to chat / title / action bar / sound according to per-category settings.
 * Keeps a short history for the config app.
 */
class Notifications {
  constructor(app) {
    this.app = app;
    this.history = [];
  }

  categories() {
    return this.app.config.get('notifications.categories') || {};
  }

  settingsFor(category) {
    const cats = this.categories();
    return cats[category] || cats.general || { chat: true };
  }

  /**
   * @param {object} n
   * @param {string} [n.category]  one of the configured categories (unknown → "general" settings)
   * @param {string} n.message     § codes allowed
   * @param {string} [n.title]
   * @param {string} [n.sound]     overrides the default sound
   * @param {object} [n.component] extra JSON component appended to the chat line (e.g. buttons)
   * @param {string} [n.hover]     hover text for the message itself (wrapped for 1.8)
   * @param {string} [n.source]    plugin name
   */
  notify(n) {
    const category = n.category || 'general';
    const s = this.settingsFor(category);
    const entry = { time: Date.now(), category, title: n.title || '', message: n.message, source: n.source || 'core' };
    this.history.push(entry);
    if (this.history.length > 100) this.history.shift();
    this.app.bus.emit('notification', entry);

    const session = this.app.session;
    if (!session) return entry;
    const icon = CATEGORY_LABEL[category] || CATEGORY_LABEL.general;
    // Internal mode: a notification in a corner of the game instead of a chat line.
    const toasted = s.chat && this.app.toasts && this.app.toasts.push({ icon: CATEGORY_ICON[category] || 'info', title: n.title || CATEGORY_NAME[category] || 'Snully', text: n.message });
    if (s.chat && !toasted) {
      const line = `${icon} ${THEME.text}${n.message}`;
      const main = { text: `${PREFIX}${line}${n.component ? ' ' : ''}` };
      if (n.hover) main.hoverEvent = { action: 'show_text', value: { text: wrapLegacy(String(n.hover)) } };
      if (n.component || n.hover) session.chat({ text: '', extra: [main, ...(n.component ? [n.component] : [])] });
      else session.chat(`${PREFIX}${line}`);
    }
    if (s.title) session.title(n.title || icon, n.message, { stay: 50 });
    if (s.actionbar) session.actionBar(`${icon} ${n.message}`);
    if (s.sound) session.sound(n.sound || this.app.config.get('notifications.sound') || 'note.pling', { pitch: 1.4 });
    return entry;
  }
}

module.exports = { Notifications, CATEGORY_ICON, CATEGORY_NAME };
