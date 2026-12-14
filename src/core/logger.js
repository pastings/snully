'use strict';
const fs = require('fs');
const path = require('path');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const COLORS = { debug: '\x1b[90m', info: '\x1b[97m', warn: '\x1b[33m', error: '\x1b[31m' };

/** Keys whose values must never reach a log file. */
const SECRET_KEYS = /key|token|secret|password|authorization|link|^url$/i; // tag-list links hold keys

function redact(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return obj;
  if (obj instanceof Error) return { message: obj.message, code: obj.code, stack: obj.stack };
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SECRET_KEYS.test(k) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

/**
 * Structured logger: pretty console output + JSON-lines file.
 * Child loggers carry a `scope` (e.g. a plugin name).
 */
class Logger {
  constructor({ level = 'info', file = null, scope = 'snully', console: useConsole = true, root = null } = {}) {
    this.scope = scope;
    this.root = root || this;
    if (!root) {
      this.level = level;
      this.useConsole = useConsole;
      this.stream = file ? openStream(file) : null;
      this.recent = []; // last entries, shown in the Snully app
    }
  }

  child(scope) {
    return new Logger({ scope, root: this.root });
  }

  setLevel(level) {
    if (LEVELS[level] !== undefined) this.root.level = level;
  }

  log(level, msg, fields) {
    const root = this.root;
    if (LEVELS[level] < LEVELS[root.level]) return;
    const time = new Date();
    const safe = fields ? redact(fields) : undefined;
    root.recent.push({ time: time.getTime(), level, scope: this.scope, msg });
    if (root.recent.length > 300) root.recent.shift();
    if (root.useConsole) {
      const t = time.toTimeString().slice(0, 8);
      const extra = safe && Object.keys(safe).length ? ' ' + JSON.stringify(safe) : '';
      const line = `\x1b[90m${t}\x1b[0m ${COLORS[level]}${level.toUpperCase().padEnd(5)}\x1b[0m \x1b[90m[${this.scope}]\x1b[0m ${msg}${extra}`;
      (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
    }
    if (root.stream) {
      root.stream.write(JSON.stringify({ time: time.toISOString(), level, scope: this.scope, msg, ...safe }) + '\n');
    }
  }

  debug(m, f) { this.log('debug', m, f); }
  info(m, f) { this.log('info', m, f); }
  warn(m, f) { this.log('warn', m, f); }
  error(m, f) { this.log('error', m, f); }

  close() {
    if (this.root.stream) this.root.stream.end();
  }
}

function openStream(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Rotate once the log passes 5 MB so it never grows without bound.
  try {
    if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file + '.1');
  } catch { /* no file yet */ }
  return fs.createWriteStream(file, { flags: 'a' });
}

module.exports = { Logger, redact };
