'use strict';
const { THEME, PREFIX, LINE, heading, ChatBuilder, textWidth, fitLegacy, CHAT_WIDTH } = require('../core/text');

/**
 * Hypixel (and vanilla) commands a plugin may never claim as its own root command,
 * so Snully can never swallow something the player meant for the server.
 */
const RESERVED_ROOTS = new Set([
  'party', 'p', 'pl', 'pc', 'msg', 'w', 'tell', 'r', 'reply', 'who', 'lobby', 'l', 'hub', 'play', 'rejoin', 'requeue',
  'chat', 'ac', 'friend', 'f', 'fl', 'guild', 'g', 'gc', 'locraw', 'map', 'leave', 'spawn', 'report', 'wdr', 'watchdogreport',
  'block', 'ignore', 'nick', 'unnick', 'shout', 'stats', 'profile', 'help', 'tip', 'boop', 'me', 'emote', 'achievements',
]);

/**
 * Parses chat commands, routes them, renders help and answers tab completion.
 *
 * Layout:
 *   /snully <command> [args]            core + plugin "root" commands
 *   /snully <plugin> <command> [args]   commands a plugin keeps in its own namespace
 *   /<shortcut>                         optional short root a plugin declared (never a reserved name)
 *   /<quick> [args]                     a single command reachable without /snully (e.g. /rq, /sc)
 *   config.aliases                      user shortcuts that expand to another command
 */
class CommandManager {
  constructor(app) {
    this.app = app;
    /** name -> command (direct /snully subcommands, including aliases) */
    this.root = new Map();
    /** plugin namespace -> Map<name, command> */
    this.namespaces = new Map();
    /** short root command (e.g. "bw") -> namespace */
    this.shortRoots = new Map();
    this.pendingServerComplete = null;
  }

  /**
   * @param {object} def
   * @param {string} def.name
   * @param {string} [def.description]
   * @param {string} [def.usage]      e.g. "<player> [mode]"
   * @param {string[]} [def.aliases]
   * @param {(ctx: object) => any} def.handler
   * @param {(argIndex: number, partial: string, argv: string[]) => string[]} [def.complete]
   * @param {string} [def.namespace]  plugin namespace; omit for a /snully root command
   * @param {string} [def.owner]
   */
  register(def) {
    if (!def || !def.name || typeof def.handler !== 'function') throw new Error('Command needs a name and a handler');
    const cmd = {
      name: def.name.toLowerCase(), description: def.description || '', usage: def.usage || '',
      aliases: (def.aliases || []).map((a) => a.toLowerCase()), handler: def.handler, complete: def.complete || null,
      owner: def.owner || 'core', namespace: def.namespace || null, hidden: !!def.hidden,
      isDefault: !!def.default, // run when the namespace is used without a subcommand
    };
    let map = this.root;
    if (cmd.namespace) {
      if (!this.namespaces.has(cmd.namespace)) this.namespaces.set(cmd.namespace, new Map());
      map = this.namespaces.get(cmd.namespace);
    }
    for (const key of [cmd.name, ...cmd.aliases]) {
      if (map.has(key) && map.get(key).owner !== cmd.owner) {
        throw new Error(`Command "${key}" is already registered by ${map.get(key).owner}`);
      }
      map.set(key, cmd);
    }
    return () => {
      for (const key of [cmd.name, ...cmd.aliases]) if (map.get(key) === cmd) map.delete(key);
    };
  }

  registerShortRoot(root, namespace, owner) {
    const r = root.toLowerCase();
    if (r === 'snully' || RESERVED_ROOTS.has(r)) throw new Error(`"/${r}" is a server command and cannot be used as a shortcut`);
    if (this.shortRoots.has(r) && this.shortRoots.get(r).owner !== owner) throw new Error(`"/${r}" is already taken`);
    this.shortRoots.set(r, { namespace, owner });
    return () => { if (this.shortRoots.get(r)?.owner === owner) this.shortRoots.delete(r); };
  }

  /**
   * Make `/<root> [args]` run one command directly (Lilith-style /rq, /sc). Never a server command.
   * `target` is { name, namespace } of an already registered command.
   */
  registerQuick(root, target, owner) {
    const r = root.toLowerCase();
    if (r === 'snully' || r === 'sn' || RESERVED_ROOTS.has(r)) throw new Error(`"/${r}" is a server command and cannot be used as a shortcut`);
    if (this.shortRoots.has(r) && this.shortRoots.get(r).owner !== owner) throw new Error(`"/${r}" is already taken`);
    this.shortRoots.set(r, { owner, direct: target });
    return () => { if (this.shortRoots.get(r)?.owner === owner) this.shortRoots.delete(r); };
  }

  removeOwner(owner) {
    for (const [k, c] of this.root) if (c.owner === owner) this.root.delete(k);
    for (const [ns, map] of this.namespaces) {
      for (const [k, c] of map) if (c.owner === owner) map.delete(k);
      if (!map.size) this.namespaces.delete(ns);
    }
    for (const [k, v] of this.shortRoots) if (v.owner === owner) this.shortRoots.delete(k);
  }

  /** Expand a user alias, if any. Returns the expanded line or the input. */
  expandAlias(line) {
    const aliases = this.app.config.get('aliases') || {};
    const [first, ...rest] = line.split(' ');
    const target = aliases[first.toLowerCase()];
    if (!target || typeof target !== 'string') return line;
    return [target, ...rest].join(' ').trim();
  }

  /**
   * Handle a chat line starting with "/". Returns true when Snully consumed it.
   * Unknown commands fall through to the server untouched.
   */
  handle(session, line) {
    let text = line.trim();
    const expanded = this.expandAlias(text);
    if (expanded !== text) {
      text = expanded;
      if (!/^\/(snully|sn)\b/i.test(text) && !this.shortRoots.has(text.slice(1).split(' ')[0].toLowerCase())) {
        if (!session.sendServerChat(text)) session.notice(`${THEME.bad}Not connected to a server.`);
        return true;
      }
    }
    const argv = tokenize(text.slice(1));
    const root = (argv.shift() || '').toLowerCase();

    if (root === 'snully' || root === 'sn') {
      const sub = (argv.shift() || 'help').toLowerCase();
      if (this.namespaces.has(sub) && !this.root.has(sub)) return this._run(session, this._nsCommand(sub, argv), argv, `/snully ${sub}`, sub);
      const cmd = this.root.get(sub);
      if (!cmd) {
        session.notice(`${THEME.bad}Unknown command ${THEME.text}${sub}${THEME.bad}. Try ${THEME.accent}/snully help`);
        return true;
      }
      return this._run(session, cmd, argv, '/snully');
    }
    const short = this.shortRoots.get(root);
    if (short && short.direct) {
      if (this.app.config.get('commands.quick') === false) return false;
      const map = short.direct.namespace ? this.namespaces.get(short.direct.namespace) : this.root;
      const cmd = map && map.get(short.direct.name);
      if (!cmd) return false;
      return this._run(session, cmd, argv, `/${root}`, short.direct.namespace || null);
    }
    if (short) return this._run(session, this._nsCommand(short.namespace, argv), argv, `/${root}`, short.namespace);
    return false;
  }

  _nsCommand(ns, argv) {
    const map = this.namespaces.get(ns);
    const fallback = map && [...map.values()].find((c) => c.isDefault);
    const sub = (argv.shift() || (fallback ? fallback.name : 'help')).toLowerCase();
    return (map && map.get(sub)) || { missing: sub, namespace: ns };
  }

  _run(session, cmd, argv, base, ns = null) {
    if (cmd.missing !== undefined) {
      if (cmd.missing === 'help') { this.sendHelp(session, ns); return true; }
      session.notice(`${THEME.bad}Unknown command ${THEME.text}${cmd.missing}${THEME.bad}. Try ${THEME.accent}${base} help`);
      return true;
    }
    const ctx = this._context(session, cmd, argv, base);
    const required = (cmd.usage.match(/<[^>]+>/g) || []).length;
    if (argv.length < required) {
      ctx.error(`Usage: ${THEME.text}${base} ${cmd.name} ${cmd.usage}`);
      return true;
    }
    try {
      const r = cmd.handler(ctx);
      if (r && typeof r.catch === 'function') {
        r.catch((err) => {
          this.app.log.child(cmd.owner).error(`Command ${cmd.name} failed`, { error: err });
          ctx.error(err.userMessage || 'Something went wrong running that command. See the Snully console for details.');
        });
      }
    } catch (err) {
      this.app.log.child(cmd.owner).error(`Command ${cmd.name} failed`, { error: err });
      ctx.error(err.userMessage || 'Something went wrong running that command. See the Snully console for details.');
    }
    return true;
  }

  _context(session, cmd, argv, base) {
    return {
      session, argv, command: cmd, base,
      app: this.app,
      reply: (msg) => session.notice(msg),
      success: (msg) => session.notice(`${THEME.good}${msg}`),
      error: (msg) => session.notice(`${THEME.bad}${msg}`),
      chat: (component) => session.chat(component),
      builder: () => new ChatBuilder(),
    };
  }

  /** Render help for /snully (ns = null) or a plugin namespace. */
  sendHelp(session, ns = null, all = false) {
    if (!ns && !all) return this._sendOverview(session);
    const map = ns ? this.namespaces.get(ns) || new Map() : this.root;
    const base = ns ? `/snully ${ns}` : '/snully';
    const unique = [...new Set(map.values())].filter((c) => !c.hidden).sort((a, b) => a.name.localeCompare(b.name));
    const title = ns ? this.app.plugins?.displayName(ns) || ns : 'Snully';
    const chat = new ChatBuilder().text(heading(`${title} ${THEME.muted}commands`)).newline();
    for (const c of unique) {
      // One line per command: name, then as much of the description as fits. Usage and the
      // full description are on hover (1.8 wraps long chat lines awkwardly).
      const head = `  ${THEME.accent}${base} ${c.name}`;
      const room = CHAT_WIDTH - textWidth(head) - textWidth(' ');
      chat.text(head, {
        suggest: `${base} ${c.name}${c.usage ? ' ' : ''}`,
        hover: `${THEME.text}${base} ${c.name}${c.usage ? ` ${THEME.dim}${c.usage}` : ''}\n${THEME.muted}${c.description || ''}${c.aliases.length ? `\n${THEME.muted}Aliases: ${THEME.text}${c.aliases.join(', ')}` : ''}\n${THEME.dim}Click to type`,
      });
      if (c.description && room > 30) chat.text(` ${fitLegacy(`${THEME.dim}${c.description}`, room)}`);
      chat.newline();
    }
    if (!ns && this.namespaces.size) {
      chat.flow(`  ${THEME.muted}Modules `, [...this.namespaces.keys()].sort().map((name) => ({ text: `${THEME.accent}${name}`, opts: { run: `/snully ${name} help`, hover: `${THEME.muted}Show ${name} commands` } })), { sep: `${THEME.dim}, ` });
      chat.newline();
    }
    chat.text(LINE);
    session.chat(chat.toJSON());
  }

  /** Short /snully overview: a few clickable lines instead of every command. */
  _sendOverview(session) {
    const visible = [...new Set(this.root.values())].filter((c) => !c.hidden);
    const has = (n) => visible.some((c) => c.name === n);
    const MAIN = ['stats', 'lobby', 'tags', 'party', 'config', 'info'];
    const main = MAIN.filter(has);
    const chat = new ChatBuilder().text(heading(`Snully ${THEME.dim}v${this.app.version || ''}`)).newline();
    const row = (label, items) => {
      if (!items.length) return;
      chat.flow(`  ${THEME.muted}${label} `, items.map((it) => ({ text: `${THEME.accent}${it.text}`, opts: it.opts })), { sep: `${THEME.dim}, `, indent: '    ' });
      chat.newline();
    };
    const cmdOpts = (c, base = '/snully') => ({
      suggest: `${base} ${c.name}${c.usage ? ' ' : ''}`,
      hover: `${THEME.text}${base} ${c.name}${c.usage ? ' ' + c.usage : ''}
${THEME.muted}${c.description || ''}
${THEME.dim}Click to type`,
    });
    row('Main', main.map((n) => { const c = this.root.get(n); return { text: n, opts: cmdOpts(c) }; }));
    if (this.app.config.get('commands.quick') !== false) {
      const quick = [...this.shortRoots.entries()].filter(([, v]) => v.direct).map(([r, v]) => {
        const map = v.direct.namespace ? this.namespaces.get(v.direct.namespace) : this.root;
        const c = map && map.get(v.direct.name);
        return { text: '/' + r, opts: { suggest: `/${r} `, hover: `${THEME.muted}${(c && c.description) || r}
${THEME.dim}Click to type` } };
      }).sort((a, b) => a.text.localeCompare(b.text));
      row('Quick', quick);
    }
    row('Modules', [...this.namespaces.keys()].sort().map((n) => ({ text: n, opts: { run: `/snully ${n} help`, hover: `${THEME.muted}Show ${this.app.plugins?.displayName(n) || n} commands` } })));
    chat.text(`  ${THEME.dim}Everything: `).text(`${THEME.accent}/snully help all`, { run: '/snully help all', hover: `${THEME.muted}List every command` })
      .text(`${THEME.dim} · Settings: `).text(`${THEME.accent}/snully app`, { run: '/snully app', hover: `${THEME.muted}Open the Snully window` }).newline();
    chat.text(LINE);
    session.chat(chat.toJSON());
  }

  /** All completions for a partial command line (used by tab completion and tests). */
  complete(text) {
    const endsWithSpace = /\s$/.test(text);
    const argv = tokenize(text.slice(1));
    if (endsWithSpace) argv.push('');
    if (argv.length <= 1) {
      const p = (argv[0] || '').toLowerCase();
      const roots = ['snully', ...this.shortRoots.keys(), ...Object.keys(this.app.config.get('aliases') || {}).map((a) => a.slice(1))];
      return roots.filter((r) => r.startsWith(p)).map((r) => '/' + r);
    }
    const root = argv[0].toLowerCase();
    let map; let rest;
    if (root === 'snully' || root === 'sn') {
      if (argv.length === 2) {
        const p = argv[1].toLowerCase();
        const names = new Set([...[...this.root.values()].filter((c) => !c.hidden).map((c) => c.name), ...this.namespaces.keys()]);
        return [...names].filter((n) => n.startsWith(p)).sort();
      }
      const sub = argv[1].toLowerCase();
      if (this.namespaces.has(sub) && !this.root.has(sub)) { map = this.namespaces.get(sub); rest = argv.slice(2); }
      else { const cmd = this.root.get(sub); return cmd ? this._completeArgs(cmd, argv.slice(2)) : []; }
    } else if (this.shortRoots.has(root)) {
      map = this.namespaces.get(this.shortRoots.get(root).namespace) || new Map();
      rest = argv.slice(1);
    } else return [];
    if (rest.length === 1) {
      const p = rest[0].toLowerCase();
      return [...new Set([...map.values()].map((c) => c.name)), 'help'].filter((n) => n.startsWith(p)).sort();
    }
    const cmd = map.get(rest[0].toLowerCase());
    return cmd ? this._completeArgs(cmd, rest.slice(1)) : [];
  }

  _completeArgs(cmd, args) {
    const idx = args.length - 1;
    const partial = (args[idx] || '').toLowerCase();
    let options = [];
    if (cmd.complete) {
      try { options = cmd.complete(idx, partial, args) || []; } catch { options = []; }
    } else {
      // Default: complete player names for an argument called <player>
      const params = cmd.usage.match(/[<[][^>\]]+[>\]]/g) || [];
      if (params[idx] && /player|name/i.test(params[idx])) options = [...this.app.world.tab.values()].map((p) => p.name);
    }
    return options.filter((o) => o.toLowerCase().startsWith(partial)).slice(0, 50);
  }

  /**
   * Tab completion. For our own commands we answer locally; for the bare "/" root we let the
   * server answer and merge our roots into its reply (see onServerTabComplete).
   */
  handleTabComplete(session, text) {
    const first = text.slice(1).split(' ')[0].toLowerCase();
    const ours = first === 'snully' || first === 'sn' || this.shortRoots.has(first);
    if (ours && text.includes(' ')) {
      session.client.write('tab_complete', { matches: this.complete(text) });
      return true;
    }
    if (!session.isPlaying) {
      session.client.write('tab_complete', { matches: this.complete(text) });
      return true;
    }
    this.pendingServerComplete = { text, at: Date.now() };
    return false;
  }

  /** Pipeline hook for server tab_complete replies: add Snully roots to "/" completions. */
  onServerTabComplete(packet) {
    const pending = this.pendingServerComplete;
    this.pendingServerComplete = null;
    if (!pending || Date.now() - pending.at > 3000 || pending.text.includes(' ')) return;
    const extra = this.complete(pending.text).filter((m) => !packet.data.matches.includes(m));
    if (!extra.length) return;
    packet.data.matches = [...packet.data.matches, ...extra].sort();
    packet.markModified();
  }
}

/** Split a command line into arguments; supports "quoted strings". */
function tokenize(s) {
  const out = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out;
}

module.exports = { CommandManager, tokenize, RESERVED_ROOTS };
