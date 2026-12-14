'use strict';
// Encounters — remembers who was in your games, so a player who keeps landing in your lobbies
// (a sniper following you, or a streamer-sniper) stands out:
//
//   S » ⚠ Snury was in 3 of your games in the last 2h (last 14m ago)
//
// Everything is local: it counts the players Hypixel shows in your tab list, once per game
// server, and keeps a few days of history. Your party is never counted.

const DAY = 24 * 3600 * 1000;
const MAX_PLAYERS = 3000;

module.exports = {
  meta: {
    name: 'encounters',
    displayName: 'Encounters',
    version: '1.0.0',
    author: 'Snully',
    description: 'Warns when the same player keeps showing up in your games (snipers). Local history, no API needed.',
    snully: '>=1.0.0',
    permissions: ['players.decorate'],
    optionalDependencies: { party: '>=1.0.0' },
  },

  config: [
    {
      title: 'Snipers',
      description: 'A "game" is one game server (from /locraw). Lobbies are not counted.',
      settings: [
        { key: 'warn', type: 'toggle', label: 'Warn when someone keeps showing up in your games', default: true },
        { key: 'threshold', type: 'number', label: 'Warn at this many games together', default: 3, min: 2, max: 20 },
        { key: 'windowHours', type: 'number', label: '…within this many hours', default: 2, min: 1, max: 72 },
        { key: 'tab', type: 'toggle', label: 'Show the count in tab (e.g. [3×])', default: true },
        { key: 'keepDays', type: 'number', label: 'Keep history for (days)', default: 7, min: 1, max: 60 },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder } = api.text;
    const cfg = (k) => api.config.get(k);
    /** uuid -> { name, games: [{ at, server, mode }] } */
    const seen = api.storage.get('players', {});
    let server = null; // current game server, or null outside games
    const counted = new Set(); // uuids counted on this server
    const warned = new Set(); // uuids warned about on this server
    let saveTimer = null;

    const inMyParty = (name) => { const pt = api.plugins.get('party'); return !!(pt && pt.ignores && pt.ignores(name)); };

    function save() {
      if (saveTimer) return;
      saveTimer = api.timers.setTimeout(() => { saveTimer = null; prune(); api.storage.set('players', seen); }, 2000);
    }

    function prune() {
      const cutoff = Date.now() - cfg('keepDays') * DAY;
      for (const [id, r] of Object.entries(seen)) {
        r.games = r.games.filter((g) => g.at >= cutoff);
        if (!r.games.length) delete seen[id];
      }
      const ids = Object.keys(seen);
      if (ids.length > MAX_PLAYERS) {
        ids.sort((a, b) => seen[a].games[seen[a].games.length - 1].at - seen[b].games[seen[b].games.length - 1].at);
        for (const id of ids.slice(0, ids.length - MAX_PLAYERS)) delete seen[id];
      }
    }

    /** Games together within the warning window, including the current one. */
    function recent(uuid) {
      const r = seen[uuid];
      if (!r) return 0;
      const cutoff = Date.now() - cfg('windowHours') * 3600 * 1000;
      return r.games.filter((g) => g.at >= cutoff).length;
    }

    const ago = (ms) => (ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))}m` : ms < DAY ? `${Math.round(ms / 3600e3)}h` : `${Math.round(ms / DAY)}d`);

    function decorate(p) {
      const n = recent(p.uuid);
      if (cfg('tab') && n >= cfg('threshold')) api.displayNames.set(p.uuid, { suffix: ` §8[§e${n}×§8]`, priority: 20 });
      else api.displayNames.clear(p.uuid);
    }

    function count(p) {
      if (!server || !p || !p.uuid || p.uuid.charAt(14) !== '4') return; // real accounts only (no NPCs, nicks)
      const me = api.session.info();
      if (p.uuid === me.uuid || inMyParty(p.name)) return;
      if (counted.has(p.uuid)) return;
      counted.add(p.uuid);
      const r = seen[p.uuid] || (seen[p.uuid] = { name: p.name, games: [] });
      const prevAt = r.games.length ? r.games[r.games.length - 1].at : null;
      r.name = p.name;
      r.games.push({ at: Date.now(), server, mode: (api.session.locraw() || {}).mode || null });
      save();
      decorate(p);
      const n = recent(p.uuid);
      if (cfg('warn') && n >= cfg('threshold') && !warned.has(p.uuid)) {
        warned.add(p.uuid);
        const hover = r.games.slice(-8).reverse().map((g) => `§7${ago(Date.now() - g.at)} ago §8· §f${g.mode || '?'} §8(${g.server})`).join('\n');
        api.notify({
          category: 'queue',
          message: `${api.players.formattedName(p.name) || p.name}§r §7was in §e${n}§7 of your games in ${cfg('windowHours')}h${prevAt ? ` §8(last ${ago(Date.now() - prevAt)} ago)` : ''}`,
          hover: `§eSeen with you\n${hover}\n\n§8Someone who keeps landing in your lobbies may be sniping you.`,
          sound: 'note.bass',
        });
      }
    }

    api.on('locraw', (loc) => {
      const game = loc && loc.mode && loc.mode !== 'lobby' && loc.server ? loc.server : null;
      if (game === server) return;
      server = game;
      counted.clear();
      warned.clear();
      if (server) for (const p of api.players.list()) count(p);
    });
    api.on('world:change', () => { server = null; counted.clear(); });
    api.on('player:join', (p) => count(p));

    // ── commands ──
    api.commands.register({
      name: 'list', default: true, usage: '[player]', description: 'Who keeps showing up in your games, or one player\'s history',
      complete: (i) => (i === 0 ? api.players.list().map((p) => p.name) : []),
      handler(ctx) {
        const q = (ctx.argv[0] || '').toLowerCase();
        if (q) {
          const entry = Object.values(seen).find((r) => r.name.toLowerCase() === q);
          if (!entry) return ctx.reply(`${THEME.muted}You haven't been in a game with ${THEME.text}${ctx.argv[0]}${THEME.muted} (last ${cfg('keepDays')} days).`);
          const chat = new ChatBuilder().text(`${api.text.PREFIX}${THEME.text}${entry.name} ${THEME.muted}was in ${THEME.text}${entry.games.length}${THEME.muted} of your games`).newline();
          for (const g of entry.games.slice(-6).reverse()) chat.text(`  ${THEME.dim}${ago(Date.now() - g.at)} ago ${THEME.muted}${g.mode || '?'} ${THEME.dim}(${g.server})`).newline();
          return ctx.chat(chat.toJSON());
        }
        const cutoff = Date.now() - cfg('windowHours') * 3600 * 1000;
        const rows = Object.values(seen).map((r) => ({ r, n: r.games.filter((g) => g.at >= cutoff).length })).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 10);
        if (!rows.length) return ctx.reply(`${THEME.muted}Nobody has been in more than one of your games in the last ${cfg('windowHours')}h.`);
        const chat = new ChatBuilder().text(`${api.text.PREFIX}${THEME.text}Seen again ${THEME.dim}(last ${cfg('windowHours')}h)`).newline();
        for (const { r, n } of rows) {
          chat.text(`  ${n >= cfg('threshold') ? THEME.warn : THEME.text}${r.name} ${THEME.dim}${n} games · last ${ago(Date.now() - r.games[r.games.length - 1].at)} ago`, { run: `/snully encounters ${r.name}`, hover: `${THEME.muted}Show history` }).newline();
        }
        ctx.chat(chat.toJSON());
      },
    });
    api.commands.register({
      name: 'clear', description: 'Forget all encounter history',
      handler(ctx) { for (const k of Object.keys(seen)) delete seen[k]; api.storage.set('players', seen); counted.clear(); for (const p of api.players.list()) decorate(p); ctx.success('Encounter history cleared.'); },
    });
    api.commands.quick('seen', 'list');

    api.ui.status(() => [
      { label: 'Players remembered', value: Object.keys(seen).length },
      { label: 'Current game', value: server || 'not in a game' },
    ]);

    return { recent, threshold: () => cfg('threshold') };
  },
};
