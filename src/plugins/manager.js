'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('../core/paths');
const semver = require('../core/semver');
const { JsonStore } = require('../core/json-file');
const { createPluginApi, PERMISSIONS } = require('./api');
const BUILTIN = require('./builtin');

// Loads user plugins from disk. createRequire also works inside the single-file Snully.exe,
// where the bundled `require` can only load Node's own modules.
const diskRequire = (file) => require('module').createRequire(file)(file);

const NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;
const ERROR_LIMIT = 10;
const ERROR_WINDOW_MS = 60000;

/**
 * Discovers, validates, orders, enables and disables plugins.
 *
 * A plugin is a folder with `index.js` (or a single `.js` file) exporting:
 *   { meta: {name, version, ...}, config?: [sections], setup(api) → exports? }
 * Built-in plugins live in /plugins, user plugins in ~/.snully/plugins.
 */
class PluginManager {
  constructor(app, { dirs } = {}) {
    this.app = app;
    this.log = app.log.child('plugins');
    this.dirs = dirs || [{ registry: BUILTIN, builtin: true }, { dir: paths.userPlugins(), builtin: false }];
    /** name -> record */
    this.records = new Map();
    this.order = [];
  }

  // ─────────────── discovery ───────────────

  discover() {
    const found = [];
    for (const { dir, builtin, registry } of this.dirs) {
      if (registry) {
        for (const [name, load] of Object.entries(registry)) found.push({ file: `builtin:${name}`, builtin, load });
        continue;
      }
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        let file = null;
        if (e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'index.js'))) file = path.join(dir, e.name, 'index.js');
        else if (e.isFile() && e.name.endsWith('.js')) file = path.join(dir, e.name);
        if (file) found.push({ file, builtin });
      }
    }
    return found;
  }

  _loadModule(file, builtin, load = null) {
    const record = {
      name: load ? file.slice('builtin:'.length) : path.basename(file === path.join(path.dirname(file), 'index.js') ? path.dirname(file) : file, '.js'),
      file, builtin, meta: {}, module: null, schema: [], enabled: false, error: null,
      instance: null, disposers: [], errors: [], panels: new Map(), statusProvider: null, config: null, data: null,
    };
    try {
      let mod;
      if (load) mod = load();
      else {
        const req = require('module').createRequire(file);
        delete req.cache[req.resolve(file)];
        mod = diskRequire(file);
      }
      if (!mod || typeof mod !== 'object' || typeof mod.setup !== 'function' || !mod.meta) {
        throw new Error('Plugin must export { meta, setup(api) }');
      }
      const meta = mod.meta;
      if (!NAME_RE.test(meta.name || '')) throw new Error(`Invalid plugin name "${meta.name}" (lowercase letters, digits and dashes)`);
      if (!semver.parse(meta.version || '')) throw new Error(`Invalid version "${meta.version}"`);
      if (meta.snully && !semver.satisfies(this.app.version, meta.snully)) {
        throw new Error(`Requires Snully ${meta.snully} (this is ${this.app.version})`);
      }
      for (const p of meta.permissions || []) if (!PERMISSIONS[p]) throw new Error(`Unknown permission "${p}"`);
      record.name = meta.name;
      record.meta = { displayName: meta.name, description: '', author: 'unknown', dependencies: {}, optionalDependencies: {}, permissions: [], ...meta };
      record.module = mod;
      record.schema = Array.isArray(mod.config) ? mod.config : [];
    } catch (err) {
      record.error = err.message;
      record.meta = { name: record.name, displayName: record.name, version: '?' };
    }
    return record;
  }

  // ─────────────── lifecycle ───────────────

  loadAll() {
    this.records.clear();
    for (const { file, builtin, load } of this.discover()) {
      const rec = this._loadModule(file, builtin, load);
      if (this.records.has(rec.name)) {
        this.log.warn(`Skipping ${file}: a plugin named "${rec.name}" is already loaded`);
        continue;
      }
      this.records.set(rec.name, rec);
    }
    this.order = this._resolveOrder();
    for (const rec of this.records.values()) {
      rec.loadError = rec.error;
      if (rec.error) this.log.error(`Could not load plugin ${rec.name}: ${rec.error}`);
    }
    for (const name of this.order) {
      const rec = this.records.get(name);
      if (rec.error) continue;
      if (this.app.config.get(`plugins.enabled.${name}`) === false) continue;
      this.enable(name, { persist: false });
    }
    const on = [...this.records.values()].filter((r) => r.enabled).length;
    this.log.info(`${on}/${this.records.size} plugins enabled`);
  }

  /** Topological order by required dependencies; marks missing/mismatched/cyclic ones as errored. */
  _resolveOrder() {
    const order = [];
    const state = new Map(); // name -> 'visiting' | 'done'
    const visit = (name, chain) => {
      const rec = this.records.get(name);
      if (!rec || state.get(name) === 'done') return;
      if (state.get(name) === 'visiting') {
        rec.error = `Circular dependency: ${[...chain, name].join(' → ')}`;
        return;
      }
      state.set(name, 'visiting');
      if (!rec.error) {
        for (const [dep, range] of Object.entries(rec.meta.dependencies || {})) {
          const d = this.records.get(dep);
          if (!d) { rec.error = `Missing dependency "${dep}"`; break; }
          visit(dep, [...chain, name]);
          if (d.error) { rec.error = `Dependency "${dep}" failed to load`; break; }
          if (!semver.satisfies(d.meta.version, range)) { rec.error = `Needs ${dep} ${range}, found ${d.meta.version}`; break; }
        }
        for (const dep of Object.keys(rec.meta.optionalDependencies || {})) if (this.records.has(dep)) visit(dep, [...chain, name]);
      }
      state.set(name, 'done');
      order.push(name);
    };
    for (const name of [...this.records.keys()].sort()) visit(name, []);
    return order;
  }

  enable(name, { persist = true } = {}) {
    const rec = this.records.get(name);
    if (!rec) throw new Error(`No plugin named "${name}"`);
    if (rec.enabled) return true;
    if (rec.loadError) throw new Error(rec.loadError);
    for (const dep of Object.keys(rec.meta.dependencies || {})) {
      if (!this.isEnabled(dep)) {
        try { this.enable(dep, { persist }); } catch (e) { throw new Error(`Cannot enable ${name}: dependency ${dep} failed (${e.message})`); }
      }
    }
    rec.error = null;
    rec.errors = [];
    rec.config = new JsonStore(path.join(paths.pluginConfig(), `${name}.json`), schemaDefaults(rec.schema));
    rec.data = rec.data || new JsonStore(path.join(paths.pluginData(), `${name}.json`), {});
    try {
      const api = createPluginApi(this.app, rec);
      rec.api = api;
      rec.instance = rec.module.setup(api) || {};
      rec.enabled = true;
    } catch (err) {
      this._cleanup(rec);
      rec.error = err.message;
      this.log.error(`Plugin ${name} failed to start`, { error: err });
      throw err;
    }
    if (persist) this.app.config.set(`plugins.enabled.${name}`, true);
    this.app.bus.emit('plugin:enabled', { name });
    return true;
  }

  disable(name, { persist = true, reason = null } = {}) {
    const rec = this.records.get(name);
    if (!rec) throw new Error(`No plugin named "${name}"`);
    if (!rec.enabled) return false;
    // Dependents go first.
    for (const other of this.records.values()) {
      if (other.enabled && other.meta.dependencies && other.meta.dependencies[name]) this.disable(other.name, { persist: false, reason: `${name} was disabled` });
    }
    try {
      if (rec.instance && typeof rec.instance.onDisable === 'function') rec.instance.onDisable();
    } catch (err) {
      this.log.warn(`Plugin ${name} onDisable failed`, { error: err.message });
    }
    this._cleanup(rec);
    rec.enabled = false;
    if (reason) rec.error = reason;
    if (persist) this.app.config.set(`plugins.enabled.${name}`, false);
    this.app.bus.emit('plugin:disabled', { name, reason });
    return true;
  }

  _cleanup(rec) {
    for (const d of rec.disposers.splice(0)) { try { d(); } catch { /* ignore */ } }
    this.app.bus.removeOwner(rec.name);
    this.app.pipeline.removeOwner(rec.name);
    this.app.commands.removeOwner(rec.name);
    this.app.displayNames.clearOwner(rec.name);
    this.app.chatHover.removeOwner(rec.name);
    rec.panels.clear();
    rec.statusProvider = null;
    rec.instance = null;
    try { rec.config?.flush(); rec.data?.flush(); } catch (e) { this.log.warn(`Could not save ${rec.name} data`, { error: e.message }); }
  }

  /** Disable everything, re-read plugin files from disk and start again. */
  reload() {
    for (const name of [...this.order].reverse()) {
      if (this.records.get(name)?.enabled) this.disable(name, { persist: false });
    }
    this.loadAll();
  }

  /** Called for every exception thrown inside plugin code. */
  reportError(owner, err, where = '') {
    const rec = this.records.get(owner);
    const log = this.app.log.child(owner);
    log.error(`Error in ${where || 'handler'}: ${err && err.message}`, { stack: err && err.stack });
    if (!rec || !rec.enabled) return;
    const now = Date.now();
    rec.errors = rec.errors.filter((t) => now - t < ERROR_WINDOW_MS);
    rec.errors.push(now);
    rec.lastError = `${where}: ${err && err.message}`;
    if (rec.errors.length >= ERROR_LIMIT) {
      this.disable(owner, { persist: false, reason: `Disabled after ${ERROR_LIMIT} errors in a minute (last: ${err && err.message})` });
      this.app.notifications.notify({ category: 'general', message: `§c${rec.meta.displayName} was turned off because it kept failing. §7See the Snully console.` });
    }
  }

  // ─────────────── queries ───────────────

  isEnabled(name) { return !!this.records.get(name)?.enabled; }

  exports(name) {
    const rec = this.records.get(name);
    return rec && rec.enabled ? rec.instance : undefined;
  }

  displayName(name) { return this.records.get(name)?.meta.displayName; }

  list() {
    return [...this.records.values()].map((r) => ({
      name: r.name,
      displayName: r.meta.displayName,
      version: r.meta.version,
      author: r.meta.author,
      description: r.meta.description,
      builtin: r.builtin,
      enabled: r.enabled,
      error: r.error,
      lastError: r.lastError || null,
      permissions: (r.meta.permissions || []).map((p) => ({
        id: p, description: PERMISSIONS[p],
        granted: !((this.app.config.get(`plugins.deniedPermissions.${r.name}`) || []).includes(p)),
      })),
      dependencies: r.meta.dependencies || {},
    }));
  }

  record(name) { return this.records.get(name); }

  /** Set a plugin config value from outside (UI / commands), firing the plugin's listeners. */
  setConfig(name, key, value) {
    const rec = this.records.get(name);
    if (!rec || !rec.enabled) throw new Error(`Plugin ${name} is not enabled`);
    const setting = findSetting(rec.schema, key);
    if (!setting) throw new Error(`Unknown setting "${key}"`);
    rec.api.config.set(key, coerce(setting, value));
  }
}

function schemaDefaults(schema) {
  const out = {};
  for (const section of schema || []) {
    for (const s of section.settings || []) {
      const parts = s.key.split('.');
      let o = out;
      for (const p of parts.slice(0, -1)) o = o[p] = o[p] || {};
      o[parts[parts.length - 1]] = s.default;
    }
  }
  return out;
}

function findSetting(schema, key) {
  for (const section of schema || []) for (const s of section.settings || []) if (s.key === key) return s;
  return null;
}

/** Validate and convert a value for a setting definition. */
function coerce(s, value) {
  switch (s.type) {
    case 'toggle': return value === true || value === 'true' || value === 'on';
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`${s.label || s.key} must be a number`);
      if (s.min !== undefined && n < s.min) throw new Error(`${s.label || s.key} must be at least ${s.min}`);
      if (s.max !== undefined && n > s.max) throw new Error(`${s.label || s.key} must be at most ${s.max}`);
      return n;
    }
    case 'select': {
      const opts = (s.options || []).map((o) => (typeof o === 'object' ? o.value : o));
      const match = opts.find((o) => String(o) === String(value));
      if (match === undefined) throw new Error(`${s.label || s.key} must be one of: ${opts.join(', ')}`);
      return match;
    }
    case 'multiselect': {
      const opts = (s.options || []).map((o) => (typeof o === 'object' ? o.value : o));
      const arr = Array.isArray(value) ? value : String(value).split(',').map((v) => v.trim()).filter(Boolean);
      for (const v of arr) if (!opts.includes(v)) throw new Error(`Unknown option "${v}"`);
      return arr;
    }
    case 'text': return String(value).slice(0, s.maxLength || 200);
    default: return value;
  }
}

module.exports = { PluginManager, schemaDefaults, coerce };
