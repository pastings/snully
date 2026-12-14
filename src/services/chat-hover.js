'use strict';
const { activeFormat, parseComponent, wrapLegacy } = require('../core/text');

/**
 * Adds hover cards (and optional inline tags) to player names in chat.
 *
 * Providers are functions `(name) => ({ hover?: string, prefix?: string } | null)` registered
 * by plugins. Only names currently in the tab list (or registered aliases such as nicks)
 * are matched, so ordinary words are never touched. Chat is processed synchronously,
 * so only data already cached is shown — nothing delays a chat message.
 */
class ChatHover {
  constructor(app) {
    this.app = app;
    /** owner -> provider */
    this.providers = new Map();
    this.extraNames = new Set();
    this._regex = null;
    this._dirty = true;
  }

  install(pipeline, bus) {
    pipeline.add('server', 'chat', (p) => this._onChat(p), { owner: 'core:chat-hover', priority: -50 });
    const dirty = () => { this._dirty = true; };
    bus.on('player:join', dirty, 'core:chat-hover');
    bus.on('player:leave', dirty, 'core:chat-hover');
    bus.on('world:change', dirty, 'core:chat-hover');
  }

  addProvider(owner, fn) {
    this.providers.set(owner, fn);
    return () => this.providers.delete(owner);
  }

  removeOwner(owner) { this.providers.delete(owner); }

  /** Names that should be matched although they are not tab entries (e.g. a resolved nick). */
  addName(name) { this.extraNames.add(name); this._dirty = true; }

  _names() {
    if (!this._dirty) return this._regex;
    this._dirty = false;
    const names = new Set(this.extraNames);
    for (const p of this.app.world.tab.values()) if (/^[A-Za-z0-9_]{2,16}$/.test(p.name)) names.add(p.name);
    if (!names.size) { this._regex = null; return null; }
    const alt = [...names].sort((a, b) => b.length - a.length).join('|');
    this._regex = nameRegex(alt);
    return this._regex;
  }

  _onChat(packet) {
    if (!this.providers.size || packet.data.position === 2) return;
    const re = this._names();
    if (!re) return;
    const root = parseComponent(packet.data.message);
    if (root === null) return;
    const cache = new Map();
    const info = (name) => {
      if (cache.has(name)) return cache.get(name);
      const hover = [];
      let prefix = '';
      for (const [owner, fn] of this.providers) {
        try {
          const r = fn(name);
          if (!r) continue;
          if (r.hover) hover.push(r.hover);
          if (r.prefix) prefix += r.prefix;
        } catch (err) {
          this.app.log.child(owner).warn('chat hover provider failed', { error: err.message });
        }
      }
      const out = hover.length || prefix ? { hover: hover.join('\n§8─────────────\n'), prefix } : null;
      cache.set(name, out);
      return out;
    };
    const { node, changed } = decorate(root, re, info);
    if (!changed) return;
    const json = JSON.stringify(node);
    // The 1.8 client disconnects on chat over 32767 characters: keep the original message then.
    if (json.length < 30000) packet.replace({ ...packet.data, message: json });
  }
}

/**
 * Match whole names. A preceding letter/digit means "inside another word", unless it is
 * a § formatting code (as in "§7Name").
 */
function nameRegex(alternation) {
  return new RegExp(`(?<!(?<!§)[A-Za-z0-9_])(${alternation})(?![A-Za-z0-9_])`, 'g');
}

/**
 * Walk a component tree; split text nodes around matched names and attach hover/prefix.
 * Legacy § formatting active before a split is carried into the following pieces.
 */
function decorate(node, re, info) {
  if (typeof node === 'string') node = { text: node };
  if (Array.isArray(node)) node = { text: '', extra: node };
  if (!node || typeof node !== 'object') return { node, changed: false };
  let changed = false;
  const out = { ...node };

  if (typeof node.text === 'string' && node.text && !node.hoverEvent) {
    const pieces = splitText(node.text, re, info);
    if (pieces) {
      changed = true;
      // The node keeps its own style; pieces go first in `extra` so they render before children.
      const extra = Array.isArray(node.extra) ? node.extra : [];
      out.text = '';
      out.extra = [...pieces, ...extra.map((c) => decorate(c, re, info).node)];
      return { node: out, changed };
    }
  }
  if (Array.isArray(node.extra)) {
    out.extra = node.extra.map((c) => {
      const r = decorate(c, re, info);
      if (r.changed) changed = true;
      return r.node;
    });
  }
  return { node: out, changed };
}

function splitText(text, re, info) {
  re.lastIndex = 0;
  const pieces = [];
  let last = 0;
  let any = false;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1];
    const data = info(name);
    if (!data) continue;
    any = true;
    const before = text.slice(0, m.index);
    // Pieces are siblings, so each must restate the formatting that was active at its start.
    if (m.index > last) pieces.push({ text: activeFormat(text.slice(0, last)) + text.slice(last, m.index) });
    const fmt = activeFormat(before);
    if (data.prefix) pieces.push({ text: `${data.prefix}§r${fmt}` });
    const piece = { text: fmt + name };
    if (data.hover) piece.hoverEvent = { action: 'show_text', value: { text: wrapLegacy(data.hover) } };
    pieces.push(piece);
    last = m.index + name.length;
  }
  if (!any) return null;
  if (last < text.length) pieces.push({ text: activeFormat(text.slice(0, last)) + text.slice(last) });
  return pieces;
}

module.exports = { ChatHover, decorate, nameRegex };
