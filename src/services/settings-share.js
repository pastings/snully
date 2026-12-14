'use strict';
/**
 * Share your Snully setup and import someone else's.
 *
 * A share holds only settings that are about how Snully looks and behaves: the overlay layout and
 * keys, notifications, plugins and their settings, shortcuts, and game detection. It never holds
 * API keys, servers, sign-in, the window, plugin permissions, or plugin settings marked `private`
 * (such as your dodge list). Importing checks every value like the settings pages do, shows what
 * would change first, and keeps a copy of what it replaced so the import can be undone.
 *
 * Forms: a share code "SNULLY1-…" (deflated JSON, base64url: short enough for a Discord message)
 * or the same JSON as a .snully.json file.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const paths = require('../core/paths');
const { JsonStore, getPath, setPath } = require('../core/json-file');
const { coerce, schemaDefaults } = require('../plugins/manager');
const { DEFAULTS } = require('../core/config');

const FORMAT = 'snully-settings';
const PREFIX = 'SNULLY1-';
const MAX_BYTES = 256 * 1024;

const PARTS = {
  overlay: { label: 'Overlay, widgets and keys', desc: 'Where the overlay and widgets are, their size, what they show, and your keys.' },
  alerts: { label: 'Notifications', desc: 'Where alerts go, sound, and the in-game notification corner and size.' },
  plugins: { label: 'Plugins and their settings', desc: 'Which plugins are on, and how each one is set up.' },
  shortcuts: { label: 'Shortcuts', desc: 'Typed commands that run other commands.' },
  general: { label: 'Game detection and cheater lists', desc: 'Which cheater lists are on (never their keys or links), /locraw, stats cache, tab update speed.' },
};

// Plugin settings never shared, whatever the plugin says.
const SECRET_KEY = /(api.?key|token|secret|password|webhook)/i;
const GENERAL_KEYS = /^(tags\.\w+\.enabled|hypixel\.(autoLocraw|cacheMinutes)|performance\.tabRefreshMs)$/;

// Lazy: these modules require a lot, and some of them require this one.
const hudSchema = () => require('../inject/menu').HUD_SCHEMA;
const coreSchema = () => require('../commands/settings-menu').CORE_SCHEMA;
const editable = () => require('../ui/server').EDITABLE;
const widgets = () => require('../inject/widgets').WIDGETS;

function findSetting(schema, key) {
  for (const sec of schema || []) for (const s of sec.settings || []) if (s.key === key) return s;
  return null;
}
const clamp = (v, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('must be a number');
  return Math.round(Math.min(max, Math.max(min, n)) * 1000) / 1000;
};

/** Which part a core key belongs to, or null if it is never shared. */
function partOf(key) {
  if (key.startsWith('notifications.')) return 'alerts';
  if (key.startsWith('hud.')) return 'overlay';
  if (key === 'aliases') return 'shortcuts';
  if (GENERAL_KEYS.test(key)) return 'general';
  return null;
}

/** The core keys a share holds (in the order they are applied: positions after the corner). */
function coreKeys() {
  const keys = [];
  for (const sec of hudSchema()) for (const s of sec.settings) keys.push(s.key);
  keys.push('notifications.sound', 'notifications.categories', 'notifications.toast.x', 'notifications.toast.y');
  for (const sec of coreSchema()) for (const s of sec.settings) if (GENERAL_KEYS.test(s.key)) keys.push(s.key);
  keys.push('aliases', 'hud.widgets.lineup.x', 'hud.widgets.lineup.y');
  for (const id of Object.keys(widgets())) keys.push(`hud.widgets.${id}.x`, `hud.widgets.${id}.y`, `hud.widgets.${id}.scale`);
  return [...new Set(keys)];
}

/** Check one core value like the settings pages do. Returns the value to store; throws if it is not allowed. */
function validateCore(key, value) {
  const hud = findSetting(hudSchema(), key);
  if (hud) {
    if (hud.type === 'key') {
      const code = Math.round(Number(value));
      if (!Number.isInteger(code) || code < 0 || code > 255) throw new Error('not a key');
      if (code === 1) throw new Error('Esc is taken by the game');
      if (code === 0 && key === 'hud.menuKey') throw new Error('the menu needs a key');
      return code;
    }
    return coerce(hud, value);
  }
  const core = findSetting(coreSchema(), key);
  if (core && GENERAL_KEYS.test(key)) return coerce(core, value);
  if (key === 'notifications.sound' || key === 'aliases') return editable()[key](value);
  if (key === 'notifications.categories') {
    const known = Object.keys(DEFAULTS.notifications.categories);
    return editable()[key](Object.fromEntries(Object.entries(value || {}).filter(([k]) => known.includes(k))));
  }
  let m = /^hud\.widgets\.(\w+)\.(x|y|scale)$/.exec(key);
  if (m && (m[1] === 'lineup' ? m[2] !== 'scale' : widgets()[m[1]])) {
    if (m[2] === 'scale') return clamp(value, 0.5, 2.5);
    if (m[1] === 'lineup' && value === null) return null;
    return clamp(value, 0, 1);
  }
  m = /^notifications\.toast\.(x|y)$/.exec(key);
  if (m) return clamp(value, 0, 1);
  throw new Error('cannot be shared');
}

/** Plugin settings a share may hold. */
function shareable(s) {
  return !s.private && s.type !== 'password' && !SECRET_KEY.test(s.key);
}
function pluginSettings(rec) {
  const out = [];
  for (const sec of rec.schema || []) for (const s of sec.settings || []) if (shareable(s)) out.push(s);
  return out;
}
function pluginValue(rec, key) {
  if (rec.api) return rec.api.config.get(key);
  return getPath(new JsonStore(path.join(paths.pluginConfig(), `${rec.name}.json`), schemaDefaults(rec.schema)).data, key);
}

const coreDefault = (k) => (k === 'aliases' ? {} : structuredClone(getPath(DEFAULTS, k)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Your current shareable settings as a share object. Only values that differ from the defaults are
 * written (a missing value means "the default"), so codes stay short. `plugins` lists every plugin
 * you have, so a plugin left at its defaults is still put back to them on import.
 */
function collect(app, { name = '' } = {}) {
  const settings = {};
  for (const k of coreKeys()) {
    const v = app.config.get(k);
    if (v !== undefined && !same(v, coreDefault(k))) settings[k] = structuredClone(v);
  }
  const plugins = {};
  for (const rec of app.plugins.records.values()) {
    if (rec.loadError) continue;
    const entry = {};
    if (!rec.enabled) entry.enabled = false;
    for (const s of pluginSettings(rec)) {
      const v = pluginValue(rec, s.key);
      if (v !== undefined && !same(v, s.default)) (entry.settings ||= {})[s.key] = v;
    }
    plugins[rec.name] = entry;
  }
  return { format: FORMAT, version: 1, snully: app.version || null, name: String(name || '').slice(0, 60), createdAt: new Date().toISOString().slice(0, 10), settings, plugins };
}

/** The share with every value filled in (missing = default). Aliases are only ever added, so they stay as given. */
function expand(app, share) {
  const settings = {};
  for (const k of coreKeys()) settings[k] = k in share.settings ? share.settings[k] : coreDefault(k);
  for (const [k, v] of Object.entries(share.settings)) if (!(k in settings)) settings[k] = v; // reported as skipped
  const plugins = {};
  for (const [name, p] of Object.entries(share.plugins)) {
    const rec = app.plugins.record(name);
    const given = (p && typeof p.settings === 'object' && p.settings) || {};
    const values = { ...given };
    if (rec && !rec.loadError) for (const s of pluginSettings(rec)) if (!(s.key in values)) values[s.key] = s.default;
    plugins[name] = { enabled: !(p && p.enabled === false), settings: values };
  }
  return { settings, plugins };
}

function encode(share) {
  return PREFIX + zlib.deflateRawSync(Buffer.from(JSON.stringify(share)), { level: 9 }).toString('base64url');
}

/** A share from a code or JSON text. Throws a readable error for anything else. */
function decode(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('Paste a Snully share code or choose a settings file.');
  if (text.length > MAX_BYTES * 2) throw new Error('That is far too long to be Snully settings.');
  let json;
  if (text.startsWith('{')) json = text;
  else {
    const at = text.indexOf(PREFIX);
    if (at < 0) throw new Error('That is not a Snully share code. Codes start with SNULLY1-.');
    const body = text.slice(at + PREFIX.length).replace(/[^A-Za-z0-9_-]/g, '');
    try {
      json = zlib.inflateRawSync(Buffer.from(body, 'base64url'), { maxOutputLength: MAX_BYTES }).toString('utf8');
    } catch {
      throw new Error('That share code is damaged or cut off. Copy all of it and try again.');
    }
  }
  let share;
  try { share = JSON.parse(json); } catch { throw new Error('That file is not Snully settings (it is not valid JSON).'); }
  if (!share || share.format !== FORMAT) throw new Error('That is not a Snully settings file.');
  if (share.version !== 1) throw new Error('These settings come from a newer Snully. Update Snully, then import again.');
  if (typeof share.settings !== 'object' || share.settings === null) share.settings = {};
  if (typeof share.plugins !== 'object' || share.plugins === null) share.plugins = {};
  return share;
}

function labelOf(key) {
  const s = findSetting(hudSchema(), key) || findSetting(coreSchema(), key);
  if (key === 'hud.show') return 'Overlay shows';
  if (key === 'hud.corner') return 'Overlay corner';
  if (s) return s.label;
  let m = /^hud\.widgets\.(\w+)\.(x|y|scale)$/.exec(key);
  if (m) {
    const title = m[1] === 'lineup' ? 'Overlay' : (widgets()[m[1]] || {}).title || m[1];
    return `${title} ${m[2] === 'scale' ? 'size' : 'position'}`;
  }
  m = /^notifications\.toast\.(x|y)$/.exec(key);
  if (m) return m[1] === 'x' ? 'Notifications: side' : 'Notifications: top or bottom';
  return { 'notifications.sound': 'Alert sound', 'notifications.categories': 'Where each alert goes', aliases: 'Shortcuts' }[key] || key;
}
function show(v, key = '') {
  if (key === 'notifications.toast.x' && typeof v === 'number') return v < 0.5 ? 'left' : 'right';
  if (key === 'notifications.toast.y' && typeof v === 'number') return v > 0.5 ? 'bottom' : 'top';
  if (/^hud\.widgets\.\w+\.(x|y)$/.test(key)) return v === null || v === undefined ? 'corner' : `${Math.round(v * 100)}% ${key.endsWith('.x') ? 'across' : 'down'}`;
  if (/(opacity|Opacity)$/.test(key) && typeof v === 'number') return `${Math.round(v * 100)}%`;
  if (/(menuKey|showKey)$/.test(key) && typeof v === 'number') return require('../inject/keys').keyName(v);
  const opt = key && ((findSetting(hudSchema(), key) || findSetting(coreSchema(), key) || {}).options || []).find((o) => typeof o === 'object' && String(o.value) === String(v));
  if (opt) return opt.label;
  if (v === null || v === undefined) return 'default';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'number') return String(Math.round(v * 100) / 100);
  if (Array.isArray(v)) return v.join(', ') || 'none';
  if (typeof v === 'object') return `${Object.keys(v).length} set`;
  return String(v).replace(/§./g, '').slice(0, 40);
}

/**
 * What importing `share` would change, by part. Nothing is written.
 * Each change: { part, kind: 'core'|'plugin'|'enable', key, plugin?, label, from, to, value }.
 */
function plan(app, share) {
  const changes = [];
  const skipped = [];
  const keys = coreKeys();
  const full = expand(app, share);
  for (const [key, raw] of Object.entries(full.settings)) {
    const part = partOf(key);
    if (!part || !keys.includes(key)) { skipped.push(`${key}: not something a share can change`); continue; }
    let value;
    try { value = validateCore(key, raw); } catch (e) { skipped.push(`${labelOf(key)}: ${e.message}`); continue; }
    const from = app.config.get(key);
    if (key === 'aliases') {
      // Shortcuts are added to yours (each one listed), never removed.
      for (const [name, target] of Object.entries(value)) {
        if (from && from[name] === target) continue;
        changes.push({ part, kind: 'alias', key: name, label: name, from: from && from[name] ? from[name] : 'none', to: target, value: target });
      }
      continue;
    }
    if (same(from, value)) continue;
    changes.push({ part, kind: 'core', key, label: labelOf(key), from: show(from, key), to: show(value, key), value });
  }
  for (const [name, p] of Object.entries(full.plugins)) {
    const rec = app.plugins.record(name);
    if (!rec || rec.loadError) { skipped.push(`${name}: this plugin is not installed here`); continue; }
    const title = rec.meta.displayName || name;
    if (typeof p.enabled === 'boolean' && p.enabled !== !!rec.enabled) {
      changes.push({ part: 'plugins', kind: 'enable', plugin: name, key: 'enabled', label: title, from: rec.enabled ? 'on' : 'off', to: p.enabled ? 'on' : 'off', value: p.enabled });
    }
    for (const [key, raw] of Object.entries(p.settings || {})) {
      const s = findSetting(rec.schema, key);
      if (!s || !shareable(s)) { skipped.push(`${title} · ${key}: not something a share can change`); continue; }
      let value;
      try { value = coerce(s, raw); } catch (e) { skipped.push(`${title} · ${e.message}`); continue; }
      const from = pluginValue(rec, key);
      if (same(from, value)) continue;
      changes.push({ part: 'plugins', kind: 'plugin', plugin: name, key, label: `${title} · ${s.label || key}`, from: show(from), to: show(value), value });
    }
  }
  const parts = {};
  for (const [id, meta] of Object.entries(PARTS)) parts[id] = { id, ...meta, changes: changes.filter((c) => c.part === id) };
  return { name: share.name || '', snully: share.snully || null, createdAt: share.createdAt || null, parts, total: changes.length, skipped };
}

function backupFile() { return path.join(paths.home(), 'settings-before-import.json'); }

/** Apply the chosen parts of `share`. Saves what it replaces first, so undo() can put it back. */
function apply(app, share, { parts = Object.keys(PARTS), backup = true } = {}) {
  const p = plan(app, share);
  const chosen = Object.values(p.parts).filter((x) => parts.includes(x.id)).flatMap((x) => x.changes);
  if (backup && chosen.length) {
    paths.ensureDir(paths.home());
    const before = collect(app, { name: 'Before import' });
    // Shortcuts are only ever added; undo removes the ones the import added.
    before.addedAliases = chosen.filter((c) => c.kind === 'alias' && c.from === 'none').map((c) => c.key);
    fs.writeFileSync(backupFile(), JSON.stringify(before, null, 2));
  }
  const failed = [];
  const order = { enable: 0, core: 1, alias: 2, plugin: 3 };
  chosen.sort((a, b) => order[a.kind] - order[b.kind]);
  const general = require('../commands/settings-menu').settingsPage(app, 'general');
  for (const c of chosen) {
    try {
      if (c.kind === 'enable') {
        if (c.value) app.plugins.enable(c.plugin); else app.plugins.disable(c.plugin);
      } else if (c.kind === 'core') {
        if (GENERAL_KEYS.test(c.key)) general.set(c.key, c.value);
        else app.config.set(c.key, c.value);
      } else if (c.kind === 'alias') {
        app.config.set('aliases', { ...(app.config.get('aliases') || {}), [c.key]: c.value });
      } else {
        const rec = app.plugins.record(c.plugin);
        if (rec.enabled) app.plugins.setConfig(c.plugin, c.key, c.value);
        else {
          const store = new JsonStore(path.join(paths.pluginConfig(), `${c.plugin}.json`), schemaDefaults(rec.schema));
          setPath(store.data, c.key, c.value);
          store.flush();
        }
      }
    } catch (e) {
      failed.push(`${c.label}: ${e.message}`);
    }
  }
  if (chosen.some((c) => c.key.startsWith('tags.'))) {
    app.cheaterTags.clearCache();
    app.bus.emit('tags:changed', {});
  }
  if (chosen.some((c) => c.kind === 'enable')) app.refreshMotd();
  app.bus.emit('settings:imported', { count: chosen.length - failed.length });
  return { applied: chosen.length - failed.length, failed, skipped: p.skipped, canUndo: backup && chosen.length > 0 };
}

/** Your settings as a file in Downloads (or the home folder). Returns the path. */
function saveFile(app) {
  const os = require('os');
  const downloads = path.join(os.homedir(), 'Downloads');
  const dir = process.env.SNULLY_DOWNLOADS ? paths.ensureDir(process.env.SNULLY_DOWNLOADS) : fs.existsSync(downloads) ? downloads : os.homedir();
  const file = path.join(dir, 'snully-settings.json');
  fs.writeFileSync(file, JSON.stringify(collect(app), null, 2));
  return file;
}

function canUndo() { return fs.existsSync(backupFile()); }

/** Put back what the last import replaced. */
function undo(app) {
  let before;
  try { before = decode(fs.readFileSync(backupFile(), 'utf8')); } catch { throw new Error('There is no import to undo.'); }
  const added = Array.isArray(before.addedAliases) ? before.addedAliases : [];
  const res = apply(app, before, { backup: false });
  if (added.length) {
    const aliases = { ...(app.config.get('aliases') || {}) };
    for (const k of added) delete aliases[k];
    app.config.set('aliases', aliases);
  }
  fs.rmSync(backupFile(), { force: true });
  return res;
}

/** Windows clipboard (for the in-game menu and commands, which have no clipboard of their own). */
// SNULLY_CLIPBOARD_FILE: tests use a file instead, so they never touch the real clipboard.
function copyToClipboard(text) {
  if (process.env.SNULLY_CLIPBOARD_FILE) return fs.writeFileSync(process.env.SNULLY_CLIPBOARD_FILE, text);
  const { execFileSync } = require('child_process');
  if (process.platform === 'win32') execFileSync('clip.exe', { input: text, windowsHide: true, timeout: 5000 });
  else if (process.platform === 'darwin') execFileSync('pbcopy', { input: text, timeout: 5000 });
  else throw new Error('Copying is only built in on Windows and macOS. Use the Snully window.');
}
function readClipboard() {
  if (process.env.SNULLY_CLIPBOARD_FILE) return fs.readFileSync(process.env.SNULLY_CLIPBOARD_FILE, 'utf8');
  const { execFileSync } = require('child_process');
  if (process.platform === 'win32') {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: MAX_BYTES * 2 });
  }
  if (process.platform === 'darwin') return execFileSync('pbpaste', { encoding: 'utf8', timeout: 5000, maxBuffer: MAX_BYTES * 2 });
  throw new Error('Pasting is only built in on Windows and macOS. Use the Snully window.');
}

module.exports = { PARTS, FORMAT, PREFIX, collect, encode, decode, plan, apply, undo, canUndo, saveFile, copyToClipboard, readClipboard, validateCore, coreKeys };
