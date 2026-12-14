'use strict';
// Minimal semver: MAJOR.MINOR.PATCH comparison and simple ranges (">=1.2.0", "^1.0.0", "~1.2.0", "1.x", "*").

function parse(v) {
  const m = /^v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(String(v).trim());
  if (!m) return null;
  const n = (s) => (s === undefined || s === 'x' || s === '*' ? null : Number(s));
  return [Number(m[1]), n(m[2]), n(m[3])];
}

function compare(a, b) {
  const pa = parse(a), pb = parse(b);
  if (!pa || !pb) throw new Error(`Invalid version: ${!pa ? a : b}`);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function satisfies(version, range) {
  if (!range || range === '*') return true;
  return String(range).split(/\s+/).filter(Boolean).every((part) => satisfiesOne(version, part));
}

function satisfiesOne(version, range) {
  const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(range);
  const op = m[1] || '=';
  const target = m[2];
  const t = parse(target);
  if (!t) throw new Error(`Invalid range: ${range}`);
  const c = compare(version, target);
  const v = parse(version);
  switch (op) {
    case '>=': return c >= 0;
    case '<=': return c <= 0;
    case '>': return c > 0;
    case '<': return c < 0;
    case '^': return c >= 0 && v[0] === t[0];
    case '~': return c >= 0 && v[0] === t[0] && v[1] === (t[1] ?? v[1]);
    default:
      // "1.x" style wildcards match any value in the null slots
      return t.every((part, i) => part === null || part === v[i]);
  }
}

module.exports = { parse, compare, satisfies };
