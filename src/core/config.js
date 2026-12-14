'use strict';
const { JsonStore, getPath, setPath } = require('./json-file');
const paths = require('./paths');

const DEFAULTS = {
  proxy: {
    host: '127.0.0.1', // loopback only — never expose the proxy to the LAN by default
    port: 25565,
  },
  target: { host: 'mc.hypixel.net', port: 25565 },
  servers: {
    hypixel: { host: 'mc.hypixel.net', port: 25565 },
  },
  auth: {
    // 'microsoft' for real servers. 'offline' is only for local test servers.
    mode: 'microsoft',
  },
  hypixel: {
    apiKey: '',
    cacheMinutes: 15,
    maxConcurrent: 3,
    autoLocraw: true,
  },
  // Community cheater lists. Urchin works without a key (it uses your Minecraft sign-in).
  // Xadia needs a key. Antisniper, Caramel, Winstreak, Celestia and Zumo are called with the personal
  // Cubelify link each one gives you (url). Seraph announced its shutdown in 2026, so it is off by default.
  tags: {
    urchin: { enabled: true, apiKey: '' },
    xadia: { enabled: false, apiKey: '', verifiedOnly: false },
    antisniper: { enabled: false, url: '' },
    caramel: { enabled: false, url: '' },
    winstreak: { enabled: false, url: '' },
    celestia: { enabled: false, url: '' },
    zumo: { enabled: false, url: '' },
    seraph: { enabled: false, apiKey: '' },
  },
  // Optional browser settings page. Off by default: every setting is also in game (/snully config).
  ui: { enabled: false, port: 25580, openOnStart: false },
  // The Snully desktop window (src/ui/app-window.js)
  // Start mode: 'ask' shows the launcher (Internal / External), or start straight in one.
  mode: 'ask',
  // The in-game HUD of Internal mode. Keys are LWJGL key codes (54 = Right Shift, 15 = Tab, 0 = none).
  // Widget positions are fractions of the free space: x 0 = left edge, 1 = right edge; y likewise.
  hud: {
    enabled: true, corner: 'top-left', scale: 1, rows: 12, menuKey: 54,
    show: 'always', // always | hold | toggle | lobby: when the lineup is on screen
    showKey: 15, // the key for hold / toggle (15 = Tab)
    opacity: 0.78, level: true, bars: true, icons: true, header: true,
    widgetOpacity: 0.65,
    widgets: {
      lineup: { x: null, y: null }, // null: from `corner`
      session: { enabled: false, x: 0, y: 0.45, scale: 1 },
      location: { enabled: false, x: 0.5, y: 0, scale: 1 },
      party: { enabled: false, x: 1, y: 0.45, scale: 1 },
      fps: { enabled: false, x: 1, y: 1, scale: 1 },
      cps: { enabled: false, x: 0.9, y: 1, scale: 1 },
      clock: { enabled: false, x: 0.8, y: 1, scale: 1 },
    },
  },
  window: {
    openOnStart: true, quitOnClose: true, width: 1180, height: 780, overlay: { width: 470, height: 520, onTop: true, opacity: 0.85 },
    // How the Snully window looks: text size, spacing, animations.
    ui: { textSize: 'default', density: 'comfortable', motion: true },
  },
  logging: { level: 'info' },
  notifications: {
    sound: 'note.pling',
    // Internal mode: alerts that would go to chat appear as Snully notifications in a corner of the game.
    toasts: true,
    // Where and how big they are; `seconds` on screen (longer for ones with several lines), at most `max` at once.
    toast: { x: 1, y: 0, scale: 1, seconds: 6, max: 4, bar: true },
    // per category: where an alert is shown
    categories: {
      general: { chat: true, sound: false, title: false, actionbar: false },
      blacklist: { chat: true, sound: true, title: true, actionbar: false },
      nicks: { chat: true, sound: true, title: false, actionbar: false },
      behavior: { chat: true, sound: true, title: false, actionbar: false },
      party: { chat: true, sound: false, title: false, actionbar: false },
      bedwars: { chat: true, sound: true, title: false, actionbar: true },
      network: { chat: true, sound: false, title: false, actionbar: false },
      tags: { chat: true, sound: true, title: false, actionbar: false },
      items: { chat: true, sound: true, title: false, actionbar: false },
      queue: { chat: true, sound: true, title: false, actionbar: false },
    },
  },
  plugins: {
    enabled: {}, // name -> boolean (missing = enabled)
    deniedPermissions: {}, // name -> [permission]
  },
  // Shortcuts: a typed command that expands to another. Minecraft never sends key presses to a server,
  // so these are what you bind with your client's own macro/keybind feature.
  aliases: {
    '/sst': '/snully stats',
    '/sbl': '/snully blacklist',
  },
  performance: {
    tabRefreshMs: 150, // batching window for tab-list decoration updates
  },
};

/** Persistent application config with change notifications. */
class Config {
  constructor(file = paths.config()) {
    this.store = new JsonStore(file, DEFAULTS);
    this.listeners = new Set();
  }

  get data() { return this.store.data; }

  get(key) { return getPath(this.store.data, key); }

  set(key, value) {
    setPath(this.store.data, key, value);
    this.store.save();
    for (const l of this.listeners) {
      try { l(key, value); } catch { /* listeners must not break config writes */ }
    }
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** API key from env takes precedence; never logged. */
  hypixelKey() {
    return process.env.SNULLY_HYPIXEL_KEY || this.get('hypixel.apiKey') || '';
  }

  save() { this.store.save(); }
  flush() { this.store.flush(); }
}

module.exports = { Config, DEFAULTS };
