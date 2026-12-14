'use strict';
// Chat text helpers: legacy § codes, JSON chat components, and Snully's visual theme.

const SECTION = '§';
const CODE_RE = /§[0-9a-fk-or]/gi;

/** Snully's in-game palette (legacy codes): black and white. Colour is kept for meaning only
 *  (good/warn/bad, Hypixel ranks and prestiges). */
const THEME = {
  accent: '§f',      // white – highlights, values, clickable things
  brand: '§f',       // white – brand mark
  text: '§f',        // white – primary text
  muted: '§7',       // gray – secondary text
  dim: '§8',         // dark gray – separators, borders
  good: '§a',
  warn: '§e',
  bad: '§c',
};

// One short mark in front of every Snully line, so they are easy to tell apart without crowding chat.
const PREFIX = '§f§lS §8» §r';

function strip(s) {
  return String(s ?? '').replace(CODE_RE, '');
}

const C = '(?:§[0-9a-fk-or])*';
const HYPIXEL_RANK = `${C}\\[${C}(?:VIP|MVP|YOUTUBE|PIG|ADMIN|GM|MOD|HELPER|OWNER|MOJANG|EVENTS|INNIT)(?:${C}\\+){0,2}${C}\\]${C} `;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Put `rank` (legacy text, e.g. "§d[GOD]") in place of the Hypixel rank shown right before `name`
 * in a legacy string, or in front of the name when there is no rank. Returns null if `name`
 * is not in the text. With `onlyChatLine`, a name without a rank is changed only when it starts
 * a chat line ("Name: message").
 */
function replaceRank(text, name, rank, { onlyChatLine = false } = {}) {
  if (typeof text !== 'string' || !name) return null;
  const n = escapeRe(name);
  const withRank = new RegExp(`${HYPIXEL_RANK}(${C})(${n})(?![A-Za-z0-9_])`);
  if (withRank.test(text)) return text.replace(withRank, (m, codes, nm) => `${rank}§r ${activeFormat(rank)}${nm}`);
  const bare = onlyChatLine ? new RegExp(`^(${C})(${n})(${C}:)`) : new RegExp(`(^|[^A-Za-z0-9_§])(${C})(${n})(?![A-Za-z0-9_])`);
  if (!bare.test(text)) return null;
  return onlyChatLine
    ? text.replace(bare, (m, codes, nm, colon) => `${rank}§r ${codes}${nm}${colon}`)
    : text.replace(bare, (m, pre, codes, nm) => `${pre}${rank}§r ${codes}${nm}`);
}

/**
 * Returns the legacy codes still in effect at the end of `s`
 * (last colour + any formats applied after it), so a split string keeps its look.
 */
function activeFormat(s) {
  let color = '';
  let formats = '';
  const re = /§([0-9a-fk-or])/gi;
  let m;
  while ((m = re.exec(s))) {
    const c = m[1].toLowerCase();
    if (/[0-9a-f]/.test(c)) { color = SECTION + c; formats = ''; }
    else if (c === 'r') { color = ''; formats = ''; }
    else if (!formats.includes(c)) formats += SECTION + c;
  }
  return color + formats;
}

/** Flatten a JSON chat component (string or object) to legacy-formatted text. */
const COLOR_NAMES = {
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5', gold: '6', gray: '7',
  dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c', light_purple: 'd', yellow: 'e', white: 'f',
};

function componentToLegacy(component, inherited = '') {
  if (component == null) return '';
  if (typeof component === 'string') return component;
  if (Array.isArray(component)) return component.map((c) => componentToLegacy(c, inherited)).join('');
  let fmt = inherited;
  if (component.color && COLOR_NAMES[component.color]) fmt = SECTION + COLOR_NAMES[component.color];
  if (component.bold) fmt += '§l';
  if (component.italic) fmt += '§o';
  if (component.underlined) fmt += '§n';
  if (component.strikethrough) fmt += '§m';
  if (component.obfuscated) fmt += '§k';
  let out = '';
  if (component.text !== undefined) out += (fmt ? fmt : '') + component.text;
  else if (component.translate) out += fmt + component.translate + (component.with ? ' ' + component.with.map((w) => componentToLegacy(w, fmt)).join(' ') : '');
  if (Array.isArray(component.extra)) out += component.extra.map((c) => componentToLegacy(c, fmt)).join('');
  return out;
}

/** Parse a chat packet's `message` JSON. Returns null on invalid JSON. */
function parseComponent(json) {
  try { return JSON.parse(json); } catch { return null; }
}

/**
 * Fluent builder for JSON chat components.
 * Every segment accepts legacy codes; hover text may be a string with § codes.
 */
// Minecraft 1.8.9 font metrics (advance width incl. 1px spacing, at GUI scale 1). Characters outside
// the default font use the unicode font, roughly 7px wide. Chat is 320px wide by default, and hover
// cards in 1.8 never wrap by themselves, so long lines must be broken up here.
const CHAT_WIDTH = 320;
const HOVER_WIDTH = 230;
const GLYPH_W = (() => {
  const w = {};
  const set = (chars, n) => { for (const ch of chars) w[ch] = n; };
  set('ABCDEFGHJKLMNOPQRSTUVWXYZabcdeghjmnopqrsuvwxyz0123456789#$%&+-/=?\^_', 6);
  set("!,.:;i|'", 2); set('l`', 3); set('It[] ', 4); set('"()*<>fk{}', 5); set('@~', 7);
  set('·»«─│█▌▐░▒▓', 6);
  return w;
})();

/** Rendered width in pixels of legacy-formatted text (bold adds 1px per character). */
function textWidth(legacy) {
  let w = 0; let bold = false;
  const s = String(legacy ?? '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '§') {
      const c = (s[++i] || '').toLowerCase();
      if (c === 'l') bold = true; else if (c === 'r' || /[0-9a-f]/.test(c)) bold = false;
      continue;
    }
    if (ch === '\n') continue;
    w += (GLYPH_W[ch] ?? 7) + (bold ? 1 : 0);
  }
  return w;
}

/** Word-wrap legacy text to `max` pixels, carrying colours and formats onto each new line. */
function wrapLegacy(text, max = HOVER_WIDTH) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (textWidth(line) <= max) { out.push(line); continue; }
    const indent = /^\s*/.exec(strip(line))[0];
    let cur = '';
    for (const word of line.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && textWidth(next) > max) {
        out.push(cur);
        cur = `${indent}${activeFormat(cur)}${word}`;
      } else cur = next;
    }
    out.push(cur);
  }
  return out.join('\n');
}

/** Cut legacy text to fit `max` pixels, ending with "..". */
function fitLegacy(text, max = CHAT_WIDTH) {
  const s = String(text ?? '');
  if (textWidth(s) <= max) return s;
  let cut = s;
  while (cut.length && textWidth(cut + '..') > max) cut = cut.slice(0, -1).replace(/§$/, '');
  return `${cut}${activeFormat(cut)}..`;
}

class ChatBuilder {
  constructor() { this.parts = []; }

  text(text, opts = {}) {
    const part = { text: String(text) };
    if (opts.hover) part.hoverEvent = { action: 'show_text', value: { text: wrapLegacy(String(opts.hover)) } };
    if (opts.run) part.clickEvent = { action: 'run_command', value: opts.run };
    if (opts.suggest) part.clickEvent = { action: 'suggest_command', value: opts.suggest };
    if (opts.url) part.clickEvent = { action: 'open_url', value: opts.url };
    this.parts.push(part);
    return this;
  }

  /** A clickable `[label]` button. */
  button(label, command, hover, color = THEME.accent) {
    return this.text(`${THEME.dim}[${color}${label}${THEME.dim}]`, { run: command, hover });
  }

  newline() { return this.text('\n'); }

  /**
   * Add `items` ({ text, opts }) separated by `sep`, starting a new indented line whenever the
   * next item would not fit in the chat width. `lead` is the text before the first item.
   */
  flow(lead, items, { sep = '§8, ', indent = '    ', max = CHAT_WIDTH } = {}) {
    this.text(lead);
    let used = textWidth(lead);
    items.forEach((it, i) => {
      const w = textWidth((i ? sep : '') + it.text);
      if (i && used + w > max) { this.text(sep.trimEnd()).newline().text(indent); used = textWidth(indent) + textWidth(it.text); }
      else { if (i) this.text(sep); used += w; }
      this.text(it.text, it.opts || {});
    });
    return this;
  }
  space() { return this.text(' '); }

  toJSON() {
    return { text: '', extra: this.parts.length ? this.parts : [{ text: '' }] };
  }

  toString() { return JSON.stringify(this.toJSON()); }
}

// Panel rules are a little under the default chat width (320px) so they never wrap.
const RULE_WIDTH = 304;
const LINE = `${THEME.dim}§m${' '.repeat(RULE_WIDTH / 4)}§r`;

/**
 * A full-width rule with a title in the middle, for the top of a chat panel:
 *   ─────────── » Plugins « ───────────
 * Bottom it with LINE. The title is fitted to the chat width.
 */
function heading(title) {
  const inner = fitLegacy(`§r ${THEME.accent}§l» ${THEME.text}§l${title}§r ${THEME.accent}§l«§r `, RULE_WIDTH - 16);
  const side = Math.max(2, Math.floor((RULE_WIDTH - textWidth(inner)) / 2 / 4)); // a struck space is 4px
  return `${THEME.dim}§m${' '.repeat(side)}${inner}${THEME.dim}§m${' '.repeat(side)}§r`;
}

/** Format a number with sensible precision for ratios. */
function ratio(a, b) {
  if (!b) return a ? Number(a).toFixed(2) : '0.00';
  return (a / b).toFixed(2);
}

function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '?';
  return Number(n).toLocaleString('en-US');
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

module.exports = {
  THEME, PREFIX, LINE, heading, SECTION, strip, activeFormat, replaceRank, componentToLegacy, parseComponent, ChatBuilder,
  ratio, formatNumber, formatDuration, COLOR_NAMES, textWidth, wrapLegacy, fitLegacy, CHAT_WIDTH, HOVER_WIDTH,
};
