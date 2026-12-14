'use strict';
// Player Stats — BedWars stars and ratios in the tab list, chat hover cards and /snully stats.

// Tab layout tokens (like Lilith's tab stats): listed in order, "player" marks where the name goes.
// "rank" is the Hypixel rank from the API; it always sits right before the name, and is left out
// when Hypixel already shows the rank there (in lobbies; in games Hypixel shows team colours).
const TOKENS = ['star', 'rank', 'player', 'fkdr', 'fk', 'fd', 'wlr', 'wins', 'losses', 'kdr', 'bblr', 'ws', 'games', 'threat', 'ping'];
const ALIASES = { finals: 'fk', winstreak: 'ws', name: 'player' };

function parseLayout(text) {
  const out = [];
  for (const raw of String(text || '').toLowerCase().split(/[\s,]+/)) {
    const t = ALIASES[raw] || raw;
    if (TOKENS.includes(t) && !out.includes(t)) out.push(t);
  }
  if (!out.includes('player')) out.unshift('player');
  return out;
}

module.exports = {
  meta: {
    name: 'player-stats',
    displayName: 'Player Stats',
    version: '1.0.0',
    author: 'Snully',
    description: 'BedWars stars and ratios in the tab list and chat, plus /snully stats and /snully who.',
    snully: '>=1.0.0',
    permissions: ['hypixel.api', 'players.decorate'],
    optionalDependencies: { nicks: '>=1.0.0' },
  },

  config: [
    {
      title: 'Tab list',
      description: 'What is shown next to names in the tab list.',
      settings: [
        { key: 'tab.enabled', type: 'toggle', label: 'Show stats in tab', default: true },
        {
          key: 'tab.layout', type: 'text', label: 'Layout', default: 'star rank player fkdr', maxLength: 100,
          description: `Columns in order; "player" is the name. Available: ${TOKENS.join(', ')}. Tags are added automatically.`,
        },
        {
          key: 'tab.separator', type: 'select', label: 'Separator', default: 'bar',
          options: [{ value: 'dot', label: '·' }, { value: 'bar', label: '|' }, { value: 'space', label: 'space' }],
        },
      ],
    },
    {
      title: 'Nametags',
      description: 'Minecraft 1.8 has one extra line under nametags. Snully uses it only while Hypixel does not (in games Hypixel shows health there).',
      settings: [
        { key: 'nametag.enabled', type: 'toggle', label: 'Star under player nametags', default: true },
      ],
    },
    {
      title: 'Chat',
      settings: [
        { key: 'chat.hover', type: 'toggle', label: 'Stats card when hovering names in chat', default: true },
        { key: 'chat.inlineStar', type: 'toggle', label: 'Star before names in chat', default: true, description: 'Only in BedWars games and lobbies.' },
      ],
    },
    {
      title: 'Lookups',
      description: 'Each lookup uses your Hypixel API key, which has a rate limit.',
      settings: [
        {
          key: 'scope', type: 'select', label: 'Look up players', default: 'bedwars-games',
          options: [
            { value: 'bedwars-games', label: 'In games and pre-game lobbies (BedWars, SkyWars, Duels)' },
            { value: 'bedwars', label: 'Anywhere in BedWars (incl. main lobbies)' },
            { value: 'everywhere', label: 'Everywhere' },
          ],
        },
        { key: 'mode', type: 'select', label: 'Stats mode', default: 'overall', options: ['overall', 'solo', 'doubles', 'threes', 'fours', '4v4'] },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading, formatNumber } = api.text;
    const bw = api.bedwars;
    /** uuid -> 'pending' | 'error' | 'done' */
    const state = new Map();
    /** uuid -> last decoration input, to redraw when ping changes */
    const decorated = new Map();

    // One-time move to the 1.1 tab look ([MVP+] Snury | 1.40 FKDR), only where the old defaults were never changed.
    if (!api.storage.get('migrated.tabLayout11')) {
      if (api.config.get('tab.layout') === 'star player fkdr') api.config.set('tab.layout', 'star rank player fkdr');
      if (api.config.get('tab.separator') === 'dot') api.config.set('tab.separator', 'bar');
      api.storage.set('migrated.tabLayout11', true);
    }
    let warnedNoKey = false;
    let fetched = 0;

    const cfg = (k) => api.config.get(k);

    function inScope() {
      const scope = cfg('scope');
      if (scope === 'everywhere') return true;
      const loc = api.session.locraw();
      const game = api.games.gameOf(loc);
      if (!game) return false;
      if (game !== 'bedwars') return !!loc.mode; // SkyWars and Duels: in games only
      return scope === 'bedwars' || !!loc.mode;
    }

    /** The stats for the game you are in: BedWars (configured mode), SkyWars or Duels. */
    function extract(raw) {
      if (!raw) return null;
      const game = api.games.gameOf(api.session.locraw());
      if (game === 'skywars') return api.games.extractSkywars(raw);
      if (game === 'duels') return api.games.extractDuels(raw);
      return bw.extractBedwars(raw, cfg('mode'));
    }

    /** Cached stats: undefined = not fetched, null = never played. */
    function stats(uuid) {
      const raw = api.hypixel.cachedPlayer(uuid);
      if (raw === undefined) return undefined;
      return extract(raw);
    }

    function pingText(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return '§8?ms';
      const c = ms < 60 ? '§a' : ms < 120 ? '§2' : ms < 200 ? '§e' : ms < 350 ? '§6' : '§c';
      return `${c}${ms}ms`;
    }

    function fieldText(s, f, entry) {
      switch (f) {
        case 'star': return bw.formatStar(s.star);
        case 'ping': return pingText(entry && entry.ping);
        case 'fk': return `§f${formatNumber(s.fk)}F`;
        case 'fd': return `§7${formatNumber(s.fd)}FD`;
        case 'losses': return `§7${formatNumber(s.losses)}L`;
        case 'games': return `§7${formatNumber(s.games)}G`;
        case 'ws': return s.winstreak === null ? '§8?WS' : `§b${s.winstreak}WS`;
        case 'fkdr': return `${bw.ratioColor(s.fkdr)}${bw.fmtRatio(s.fkdr)} §7FKDR`;
        case 'wlr': return `${bw.ratioColor(s.wlr, [0.5, 1, 2, 4, 8])}${bw.fmtRatio(s.wlr)}W`;
        case 'kdr': return `${bw.ratioColor(s.kdr, [1, 1.5, 2.5, 4, 6])}${bw.fmtRatio(s.kdr)}K`;
        case 'bblr': return `${bw.ratioColor(s.bblr, [0.5, 1, 2, 4, 7])}${bw.fmtRatio(s.bblr)}B`;
        case 'finals': return `§f${formatNumber(s.fk)}F`;
        case 'wins': return `§f${formatNumber(s.wins)}W`;
        case 'winstreak': return s.winstreak === null ? '§8?WS' : `§b${s.winstreak}WS`;
        case 'threat': { const t = bw.threatIndex(s); return `${bw.threatColor(t)}●`; }
        default: return '';
      }
    }

    function nametag() {
      if (cfg('nametag.enabled')) {
        try { api.nametags.enable('§6✫'); } catch (err) { api.log.warn(`Nametag line unavailable: ${err.message}`); }
      } else api.nametags.disable();
    }

    function decorate(uuid, s, { nickedAs = null } = {}) {
      const entry = api.players.get(uuid);
      if (entry && s && cfg('nametag.enabled')) api.nametags.set(entry.name, s.star);
      if (!cfg('tab.enabled')) { api.displayNames.clear(uuid); return; }
      if (s === null) {
        api.displayNames.set(uuid, { suffix: ' §8[§7no stats§8]', priority: 10 });
        return;
      }
      if (s.game) {
        // SkyWars / Duels: [level] [rank] Name | ratio
        let rank = '';
        if (s.rank && !nickedAs) {
          const shown = api.text.strip(api.players.formattedName(entry ? entry.name : '') || '');
          if (!shown.includes(api.text.strip(s.rank).trim())) rank = `${s.rank.trim()} `;
        }
        const ws = s.winstreak ? ` §8| §b${s.winstreak}WS` : '';
        api.displayNames.set(uuid, { prefix: `${s.level}${nickedAs ? '§6?' : ''} ${rank}`, suffix: ` §8| ${bw.ratioColor(s.main.value, s.main.steps)}${bw.fmtRatio(s.main.value)} §7${s.main.label}${ws}`, priority: 10 });
        decorated.set(uuid, { s, opts: { nickedAs } });
        return;
      }
      const layout = parseLayout(cfg('tab.layout'));
      const at = layout.indexOf('player');
      const sep = { dot: ' §8· ', bar: ' §8| ', space: ' ' }[cfg('tab.separator')] || ' §8| ';
      const before = layout.slice(0, at).filter((f) => f !== 'rank').map((f) => fieldText(s, f, entry) + (f === 'star' && nickedAs ? '§6?' : '')).filter(Boolean);
      const after = layout.slice(at + 1).filter((f) => f !== 'rank').map((f) => fieldText(s, f, entry)).filter(Boolean);
      let rank = '';
      if (layout.includes('rank') && s.rank && !nickedAs) {
        const shown = api.text.strip(api.players.formattedName(entry ? entry.name : '') || '');
        if (!shown.includes(api.text.strip(s.rank).trim())) rank = s.rank.trim();
      }
      const prefix = `${before.length ? `${before.join(sep)} ` : ''}${rank ? `${rank} ` : ''}`;
      const suffix = after.length ? `${sep}${after.join(sep)}` : '';
      api.displayNames.set(uuid, { prefix, suffix, priority: 10 });
      decorated.set(uuid, { s, opts: { nickedAs } });
    }

    async function fetchFor(entry, statsUuid = entry.uuid, opts = {}) {
      const key = `${entry.uuid}:${statsUuid}`;
      if (state.get(key) === 'pending') return;
      const cached = stats(statsUuid);
      if (cached !== undefined) { decorate(entry.uuid, cached, opts); return; }
      state.set(key, 'pending');
      try {
        const player = await api.hypixel.player(statsUuid);
        fetched++;
        state.set(key, 'done');
        if (!api.players.get(entry.uuid)) return; // left meanwhile
        decorate(entry.uuid, extract(player), opts);
      } catch (err) {
        state.set(key, 'error');
        if (err.code === 'NO_KEY' || err.code === 'INVALID_KEY') {
          if (!warnedNoKey) {
            warnedNoKey = true;
            api.notify({ category: 'general', message: `§7Player stats are off: ${err.userMessage}` });
          }
        } else if (err.code === 'RATE_LIMITED') {
          state.delete(key);
          api.timers.setTimeout(() => fetchFor(entry, statsUuid, opts), 15000);
        } else {
          api.log.debug(`stats lookup failed for ${entry.name}`, { error: err.message });
        }
      }
    }

    function consider(entry) {
      if (!inScope()) return;
      if (entry.uuid.charAt(14) === '4') return fetchFor(entry);
      // Nicked (v1 UUID): use the nick plugin's resolution when it is confident.
      const nicks = api.plugins.get('nicks');
      const r = nicks && nicks.resolve(entry.name);
      if (r && r.realUuid && r.confidence === 'likely') fetchFor(entry, r.realUuid, { nickedAs: entry.name });
    }

    function refreshAll() {
      for (const p of api.players.list()) consider(p);
    }

    api.on('player:join', consider);
    api.on('locraw', refreshAll);
    api.on('nicks:resolved', ({ name }) => { const p = api.players.get(name); if (p) consider(p); });
    api.on('hypixel:key-changed', () => { warnedNoKey = false; state.clear(); refreshAll(); });
    api.on('world:change', () => { state.clear(); decorated.clear(); });
    api.on('player:update', ({ player, field }) => {
      if (field !== 'ping' || !parseLayout(cfg('tab.layout')).includes('ping')) return;
      const d = decorated.get(player.uuid);
      if (d && cfg('tab.enabled')) decorate(player.uuid, d.s, d.opts);
    });
    api.config.onChange(() => {
      nametag();
      for (const p of api.players.list()) {
        const s = stats(p.uuid);
        if (s !== undefined) decorate(p.uuid, s);
      }
      if (!cfg('tab.enabled')) api.displayNames.clearAll();
      refreshAll();
    });

    // ── chat hover ──
    api.chatHover.provide((name) => {
      const p = api.players.get(name);
      if (!p) return null;
      const s = stats(p.uuid);
      if (!s) return null;
      const out = {};
      if (cfg('chat.hover')) out.hover = s.game ? api.games.card(s, p.name) : card(s, p.name);
      const loc = api.session.locraw();
      if (cfg('chat.inlineStar') && loc && loc.gametype === 'BEDWARS' && !s.game) out.prefix = `${bw.formatStar(s.star)} `;
      return out;
    });

    function card(s, name) {
      const ws = s.winstreak === null ? '§8hidden' : `§f${s.winstreak}`;
      return [
        `${s.rank}${name} ${bw.formatStar(s.star)}`,
        `§7FKDR ${bw.ratioColor(s.fkdr)}${bw.fmtRatio(s.fkdr)} §8(§f${formatNumber(s.fk)}§7/§f${formatNumber(s.fd)}§8)`,
        `§7WLR ${bw.ratioColor(s.wlr, [0.5, 1, 2, 4, 8])}${bw.fmtRatio(s.wlr)} §8(§f${formatNumber(s.wins)}§7/§f${formatNumber(s.losses)}§8)`,
        `§7KDR §f${bw.fmtRatio(s.kdr)}  §7BBLR §f${bw.fmtRatio(s.bblr)}`,
        `§7Winstreak ${ws}  §7Games §f${formatNumber(s.games)}`,
      ].join('\n');
    }

    // ── commands ──
    api.commands.register({
      name: 'stats', root: true, usage: '[player] [mode|sw|duels]', aliases: ['s'],
      description: 'Stats for a player (default: you); follows the game you are in',
      complete: (i) => (i === 0 ? api.players.list().map((p) => p.name) : [...Object.keys(bw.MODES), 'bedwars', 'sw', 'duels']),
      async handler(ctx) {
        const query = ctx.argv[0] || ctx.session.username;
        const GAME = { sw: 'skywars', skywars: 'skywars', duels: 'duels', duel: 'duels', bw: 'bedwars', bedwars: 'bedwars' };
        const arg = (ctx.argv[1] || '').toLowerCase();
        const game = GAME[arg] || (arg ? 'bedwars' : api.games.gameOf(api.session.locraw()) || 'bedwars');
        const mode = (GAME[arg] || !arg ? cfg('mode') : arg).toLowerCase();
        if (game === 'bedwars' && !bw.MODES.hasOwnProperty(mode)) return ctx.error(`Unknown mode. Use: ${Object.keys(bw.MODES).join(', ')}, sw, duels`);
        ctx.reply(`${THEME.muted}Looking up ${THEME.text}${query}${THEME.muted}…`);
        const r = await api.hypixel.lookup(query);
        if (!r.player) return ctx.error(`${r.name} has never played on Hypixel.`);
        if (game !== 'bedwars') {
          const g = game === 'skywars' ? api.games.extractSkywars(r.player) : api.games.extractDuels(r.player);
          const lines = api.games.card(g, r.name).split('\n');
          const chat = new ChatBuilder().text(heading(g.label)).newline();
          lines.forEach((l) => chat.text(`  ${l}`).newline());
          chat.text('  ');
          for (const [label, cmd] of [['bedwars', 'bedwars'], ['skywars', 'sw'], ['duels', 'duels']]) {
            if (label !== game) chat.button(label, `/snully stats ${r.name} ${cmd}`, `${THEME.muted}Show ${label} stats`).space();
          }
          ctx.chat(chat.newline().text(LINE).toJSON());
          return;
        }
        const s = bw.extractBedwars(r.player, mode);
        const ws = s.winstreak === null ? '§8hidden' : `§f${s.winstreak}`;
        const row = (a, b) => `  ${a.padEnd(0)}${b}`;
        const chat = new ChatBuilder().text(heading(`BedWars ${THEME.muted}${mode}`)).newline()
          .text(`  ${s.rank}${r.name} ${bw.formatStar(s.star)} ${THEME.dim}· ${THEME.muted}${mode}`, { hover: card(s, r.name) }).newline()
          .text(row(`${THEME.muted}FKDR `, `${bw.ratioColor(s.fkdr)}${bw.fmtRatio(s.fkdr)}  ${THEME.dim}finals ${THEME.text}${formatNumber(s.fk)}${THEME.dim}/${THEME.text}${formatNumber(s.fd)}`)).newline()
          .text(row(`${THEME.muted}WLR  `, `${bw.ratioColor(s.wlr, [0.5, 1, 2, 4, 8])}${bw.fmtRatio(s.wlr)}  ${THEME.dim}wins ${THEME.text}${formatNumber(s.wins)}${THEME.dim}/${THEME.text}${formatNumber(s.losses)}`)).newline()
          .text(row(`${THEME.muted}KDR  `, `${THEME.text}${bw.fmtRatio(s.kdr)}  ${THEME.dim}kills ${THEME.text}${formatNumber(s.kills)}${THEME.dim}/${THEME.text}${formatNumber(s.deaths)}`)).newline()
          .text(row(`${THEME.muted}BBLR `, `${THEME.text}${bw.fmtRatio(s.bblr)}  ${THEME.dim}beds ${THEME.text}${formatNumber(s.bedsBroken)}${THEME.dim}/${THEME.text}${formatNumber(s.bedsLost)}`)).newline()
          .text(row(`${THEME.muted}Winstreak `, `${ws}  ${THEME.dim}games ${THEME.text}${formatNumber(s.games)}`)).newline()
          .text('  ');
        for (const m of Object.keys(bw.MODES)) {
          if (m === mode) continue;
          chat.button(m, `/snully stats ${r.name} ${m}`, `${THEME.muted}Show ${m} stats`).space();
        }
        chat.button('sw', `/snully stats ${r.name} sw`, `${THEME.muted}Show SkyWars stats`).space()
          .button('duels', `/snully stats ${r.name} duels`, `${THEME.muted}Show Duels stats`);
        chat.newline().text(LINE);
        ctx.chat(chat.toJSON());
      },
    });
    api.commands.quick('sc', 'stats', { root: true });

    api.commands.register({
      name: 'who', root: true, description: 'Stats of everyone in your lobby, strongest first',
      async handler(ctx) {
        const players = api.players.list().filter((p) => p.uuid.charAt(14) === '4' || p.uuid.charAt(14) === '1');
        if (!players.length) return ctx.error('Nobody is in the tab list.');
        if (api.hypixel.status() === 'missing') return ctx.error('Set a Hypixel API key first: /snully apikey <key>');
        ctx.reply(`${THEME.muted}Checking ${players.length} players…`);
        const nicks = api.plugins.get('nicks');
        const rows = await Promise.all(players.map(async (p) => {
          if (p.uuid.charAt(14) === '1') {
            const r = nicks && nicks.resolve(p.name);
            return { name: p.name, nick: true, real: r && r.realName, s: null };
          }
          try {
            const pl = await api.hypixel.player(p.uuid);
            return { name: p.name, s: pl ? bw.extractBedwars(pl, cfg('mode')) : null };
          } catch (e) { return { name: p.name, err: e.code }; }
        }));
        rows.sort((a, b) => bw.threatIndex(b.s) - bw.threatIndex(a.s));
        const SHOW = 16; // a main lobby has dozens of players: show the strongest, not a wall of chat
        const chat = new ChatBuilder().text(heading(`Lobby ${THEME.dim}(${rows.length})`)).newline();
        for (const r of rows.slice(0, SHOW)) {
          if (r.nick) {
            chat.text(`  §c[NICK] ${THEME.text}${r.name}${r.real ? ` ${THEME.dim}(${THEME.warn}${r.real}?${THEME.dim})` : ''}`).newline();
          } else if (!r.s) {
            chat.text(`  ${THEME.dim}[?] ${THEME.text}${r.name} ${THEME.dim}${r.err ? `(${r.err.toLowerCase()})` : '(no stats)'}`).newline();
          } else {
            const s = r.s;
            chat.text(`  ${bw.threatColor(bw.threatIndex(s))}● ${bw.formatStar(s.star)} ${s.rank}${r.name}`, { hover: card(s, r.name), run: `/snully stats ${r.name}` })
              .text(` ${THEME.dim}FKDR ${bw.ratioColor(s.fkdr)}${bw.fmtRatio(s.fkdr)} ${THEME.dim}WLR ${THEME.text}${bw.fmtRatio(s.wlr)}`).newline();
          }
        }
        if (rows.length > SHOW) chat.text(`  ${THEME.dim}+${rows.length - SHOW} more · everyone is in the Snully window (/snully config)`).newline();
        chat.text(LINE);
        ctx.chat(chat.toJSON());
      },
    });

    api.ui.status(() => [
      { label: 'API key', value: { ok: 'ready', missing: 'not set', invalid: 'rejected', 'rate-limited': 'rate limited' }[api.hypixel.status()] },
      { label: 'Lookups this session', value: fetched },
      { label: 'Active here', value: inScope() ? 'yes' : 'no (outside scope)' },
    ]);

    nametag();
    refreshAll();
    return {
      /** Cached BedWars stats for a tab entry name or uuid. */
      get(query) { const p = api.players.get(query); return p ? stats(p.uuid) : undefined; },
      card,
      onDisable() { api.displayNames.clearAll(); api.nametags.disable(); },
    };
  },
};
