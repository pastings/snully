'use strict';
const fs = require('fs');
const path = require('path');

/** Read JSON, returning `fallback` when missing. Corrupt files are backed up, never silently lost. */
function readJson(file, fallback) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try {
    return JSON.parse(raw);
  } catch {
    const backup = `${file}.corrupt-${Date.now()}`;
    try { fs.renameSync(file, backup); } catch { /* ignore */ }
    return fallback;
  }
}

/** Atomic write: write to a temp file then rename over the target. */
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

/**
 * A JSON document persisted with debounced, atomic writes.
 * Use `.data` directly and call `.save()` after mutating.
 */
class JsonStore {
  constructor(file, defaults = {}, { delay = 500 } = {}) {
    this.file = file;
    this.delay = delay;
    this.data = deepMerge(structuredClone(defaults), readJson(file, {}));
    this._timer = null;
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => this.flush(), this.delay);
    if (this._timer.unref) this._timer.unref();
  }

  flush() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    writeJson(this.file, this.data);
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Merge `src` into `target` recursively (arrays and scalars from src win). */
function deepMerge(target, src) {
  if (!isPlainObject(src)) return target;
  for (const [k, v] of Object.entries(src)) {
    if (isPlainObject(v) && isPlainObject(target[k])) deepMerge(target[k], v);
    else target[k] = v;
  }
  return target;
}

function getPath(obj, key) {
  return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setPath(obj, key, value) {
  const parts = key.split('.');
  let o = obj;
  for (const p of parts.slice(0, -1)) {
    if (!isPlainObject(o[p])) o[p] = {};
    o = o[p];
  }
  o[parts[parts.length - 1]] = value;
}

module.exports = { readJson, writeJson, JsonStore, deepMerge, getPath, setPath, isPlainObject };
