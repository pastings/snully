'use strict';
// BedWars Utilities — game state, match tracker, team overview, magic milk timer,
// height-limit indicator and pre-game party-join detection.

const MILK_BUCKET = 335;
const FACE = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const TEAM_NAMES = { c: 'Red', 9: 'Blue', a: 'Green', e: 'Yellow', b: 'Aqua', f: 'White', d: 'Pink', 8: 'Gray', 7: 'Gray' };

module.exports = {
  meta: {
    name: 'bedwars',
    displayName: 'BedWars Utilities',
    version: '1.0.0',
    author: 'Snully',
    description: 'Game state, live match tracker, teams, magic milk timer, height limit indicator and party-join detection.',
    snully: '>=1.0.0',
    permissions: ['packets.modify'],
  },

  config: [
    {
      title: 'Magic Milk',
      settings: [
        { key: 'milk.enabled', type: 'toggle', label: 'Magic Milk timer', default: true },
        { key: 'milk.seconds', type: 'number', label: 'Duration (seconds)', default: 30, min: 5, max: 120 },
        { key: 'milk.warnAt', type: 'number', label: 'Warn when this many seconds are left', default: 5, min: 0, max: 30 },
      ],
    },
    {
      title: 'Height limit',
      description: 'Learned per map from placements the server rejects, or set with /snully bedwars height <y>.',
      settings: [
        { key: 'height.enabled', type: 'toggle', label: 'Height limit indicator', default: true },
        { key: 'height.within', type: 'number', label: 'Show when within (blocks)', default: 6, min: 1, max: 40 },
      ],
    },
    {
      title: 'Pre-game lobby',
      settings: [
        { key: 'parties.enabled', type: 'toggle', label: 'Detect parties joining together', default: true },
        { key: 'parties.windowMs', type: 'number', label: 'Joins within (ms) count as one party', default: 350, min: 50, max: 2000 },
      ],
    },
    {
      title: 'Match',
      settings: [
        { key: 'match.summary', type: 'toggle', label: 'Show a summary when the game ends', default: true },
        { key: 'match.finalAlerts', type: 'toggle', label: 'Action bar note when a team is eliminated', default: true },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading, strip } = api.text;
    const store = api.storage;
    if (!store.get('heightLimits')) store.set('heightLimits', {});
    if (!store.get('session')) store.set('session', {});

    const game = {
      phase: 'none', // none | lobby | pregame | game | ended
      mode: null, map: null, startedAt: null,
      players: new Map(), // name -> { kills, finals, beds, deaths, finalDead }
      beds: new Map(), // team letter/color -> destroyed?
      eliminated: new Set(),
      result: null,
    };
    const totals = { games: 0, wins: 0, losses: 0, finals: 0, kills: 0, beds: 0, deaths: 0, startedAt: Date.now() };
    let milkUntil = 0;
    let milkWarned = false;
    let drinkStart = 0;
    let lastBar = '';
    const placements = []; // pending { x, y, z, at }
    const rejected = new Map(); // y -> count (this game)
    let highestPlaced = -1;
    let joinBurst = [];
    let burstTimer = null;
    const lobbyParties = [];

    const self = () => api.session.info().username;

    function resetGame(phase) {
      game.phase = phase;
      game.startedAt = phase === 'game' ? Date.now() : null;
      game.players.clear();
      game.beds.clear();
      game.eliminated.clear();
      game.result = null;
      rejected.clear();
      highestPlaced = -1;
      if (phase !== 'pregame') lobbyParties.length = 0;
    }

    // ── state from /locraw ──
    api.on('locraw', (loc) => {
      if (loc.gametype !== 'BEDWARS') { game.phase = 'none'; game.mode = null; game.map = null; return; }
      game.mode = loc.mode || null;
      game.map = loc.map || null;
      if (!loc.mode) resetGame('lobby');
      else if (game.phase !== 'game') resetGame('pregame');
    });
    api.on('world:change', () => { if (game.phase === 'game' || game.phase === 'ended') resetGame('none'); });

    function stat(name) {
      if (!game.players.has(name)) game.players.set(name, { kills: 0, finals: 0, beds: 0, deaths: 0, finalDead: false });
      return game.players.get(name);
    }

    function namesIn(text) {
      const out = [];
      const re = /[A-Za-z0-9_]{1,16}/g;
      let m;
      while ((m = re.exec(text))) if (api.players.get(m[0])) out.push(m[0]);
      return out;
    }

    // ── chat parsing ──
    api.on('chat', (e) => {
      if (e.position === 2) return;
      const text = e.text.trim();
      if (game.phase === 'none') return;

      if (text === 'Protect your bed and destroy the enemy beds.') {
        resetGame('game');
        api.emit('bedwars:game-start', { mode: game.mode, map: game.map });
        return;
      }
      if (game.phase === 'pregame' && api.config.get('parties.enabled')) {
        const m = /^([A-Za-z0-9_]{1,16}) has joined \((\d+)\/(\d+)\)!$/.exec(text);
        if (m) return onLobbyJoin(m[1]);
      }
      if (game.phase !== 'game') return;

      if (text.startsWith('BED DESTRUCTION >')) {
        const team = /BED DESTRUCTION > (\w+) Bed/.exec(text);
        const names = namesIn(text.slice(18));
        const breaker = names[names.length - 1];
        if (breaker) stat(breaker).beds++;
        if (team) game.beds.set(team[1] === 'Your' ? 'yours' : team[1].toLowerCase(), true);
        return;
      }
      const elim = /^TEAM ELIMINATED > (\w+) Team has been eliminated!$/.exec(text);
      if (elim) {
        game.eliminated.add(elim[1].toLowerCase());
        if (api.config.get('match.finalAlerts')) api.notify({ category: 'bedwars', message: `§7${elim[1]} team eliminated §8(${aliveTeams()} left)` });
        return;
      }
      if (/^1st Killer - /.test(text)) { endGame(null); return; }
      {
        const names = namesIn(text);
        if (names.length === 0 || names.length > 2 || text.includes(':')) return; // chat lines have "name: msg"
        const final = text.endsWith('FINAL KILL!');
        const isDeath = /\b(killed|died|fell|void|knocked|slain|shot|thrown|struck|squashed|eaten|blown|pushed|stomped|hit|wrecked|smashed|was)\b/i.test(text);
        if (!isDeath) return;
        const victim = names[0];
        const killer = names[1];
        const v = stat(victim);
        v.deaths++;
        if (final) v.finalDead = true;
        if (killer) { const k = stat(killer); if (final) k.finals++; else k.kills++; }
      }
    });

    // VICTORY / GAME OVER titles (read only)
    api.intercept('title', (p) => {
      if (game.phase !== 'game' || p.data.action !== 0) return;
      let t = '';
      try { t = strip(api.text.componentToLegacy(JSON.parse(p.data.text))); } catch { return; }
      if (/VICTORY/i.test(t)) endGame(true);
      else if (/GAME OVER/i.test(t)) endGame(false);
    });

    function aliveTeams() {
      const colors = new Set();
      for (const t of api.players.teams()) {
        const m = /§([0-9a-f])/.exec(t.prefix || '');
        if (m && t.players.size && TEAM_NAMES[m[1]]) colors.add(TEAM_NAMES[m[1]].toLowerCase());
      }
      return [...colors].filter((c) => !game.eliminated.has(c)).length;
    }

    function endGame(win) {
      if (game.phase !== 'game') { if (win !== null && game.phase === 'ended') game.result = win; return; }
      game.phase = 'ended';
      game.result = win;
      const me = game.players.get(self()) || { kills: 0, finals: 0, beds: 0, deaths: 0 };
      totals.games++;
      if (win === true) totals.wins++;
      if (win === false) totals.losses++;
      totals.finals += me.finals; totals.kills += me.kills; totals.beds += me.beds; totals.deaths += me.deaths;
      api.emit('bedwars:game-end', { win, stats: me });
      if (api.config.get('match.summary')) {
        api.timers.setTimeout(() => {
          const dur = game.startedAt ? Math.round((Date.now() - game.startedAt) / 60000) : '?';
          const res = win === true ? '§a§lVictory' : win === false ? '§c§lDefeat' : '§7§lGame over';
          if (api.toast({
            icon: win === true ? 'clear' : 'info',
            title: `${win === true ? 'Victory' : win === false ? 'Defeat' : 'Game over'} · ${game.map || 'BedWars'} · ${dur} min`,
            lines: [
              { text: `§7You §f${me.finals} §7finals · §f${me.kills} §7kills · §f${me.beds} §7beds · §f${me.deaths} §7deaths` },
              { text: `§7Session §f${totals.wins}W ${totals.losses}L §7· §f${totals.finals} §7finals in §f${totals.games} §7games` },
            ],
          })) return;
          const chat = new ChatBuilder().text(heading(`${res} ${THEME.dim}· ${game.map || 'BedWars'} · ${dur} min`)).newline()
            .text(`  ${THEME.muted}You: ${THEME.text}${me.finals} ${THEME.muted}finals · ${THEME.text}${me.kills} ${THEME.muted}kills · ${THEME.text}${me.beds} ${THEME.muted}beds · ${THEME.text}${me.deaths} ${THEME.muted}deaths`).newline()
            .text(`  ${THEME.muted}Session: ${THEME.text}${totals.wins}W ${totals.losses}L ${THEME.dim}· ${THEME.text}${totals.finals} ${THEME.muted}finals in ${THEME.text}${totals.games} ${THEME.muted}games  `)
            .button('match', '/snully bedwars match', '§7Everyone\'s numbers this game').newline()
            .text(LINE);
          api.chat(chat.toJSON());
        }, 1500);
      }
    }

    // ── party join detection (pre-game) ──
    function onLobbyJoin(name) {
      joinBurst.push({ name, at: Date.now() });
      api.timers.clear(burstTimer);
      burstTimer = api.timers.setTimeout(flushBurst, api.config.get('parties.windowMs'));
    }

    function flushBurst() {
      const group = joinBurst;
      joinBurst = [];
      if (group.length < 2) return;
      const names = group.map((g) => g.name);
      lobbyParties.push(names);
      const pt = api.plugins.get('party');
      if (pt && pt.ignores && names.every((n) => pt.ignores(n))) return; // that's your own party
      api.notify({ category: 'bedwars', message: `§7Probable party of §f${names.length}§7 joined: §f${names.join('§7, §f')} §8(joined together)` });
    }

    // ── magic milk ──
    api.on('self:use-item', (e) => {
      if (e.item && e.item.blockId === MILK_BUCKET && e.useInAir) drinkStart = e.time;
      if (e.item && !e.useInAir) {
        const f = FACE[e.direction];
        if (f) placements.push({ x: e.location.x + f[0], y: e.location.y + f[1], z: e.location.z + f[2], at: e.time });
        while (placements.length > 20) placements.shift();
      }
    });
    api.on('self:held', () => { drinkStart = 0; });
    api.on('self:slot', (e) => {
      if (!api.config.get('milk.enabled') || !drinkStart) return;
      const held = 36 + api.players.self().heldSlot;
      if (e.slot !== held || !e.before || e.before.blockId !== MILK_BUCKET) return;
      if (e.item && e.item.blockId === MILK_BUCKET && e.item.itemCount >= e.before.itemCount) return;
      const elapsed = Date.now() - drinkStart;
      drinkStart = 0;
      if (elapsed < 1000 || elapsed > 4000) return; // drinking takes 1.6 s
      milkUntil = Date.now() + api.config.get('milk.seconds') * 1000;
      milkWarned = false;
      api.sound('random.orb', { pitch: 1.6 });
    });

    // ── height limit ──
    api.on('block:change', (b) => {
      const now = Date.now();
      const i = placements.findIndex((p) => p.x === b.x && p.y === b.y && p.z === b.z && now - p.at < 1500);
      if (i < 0) return;
      placements.splice(i, 1);
      if (b.type !== 0) { highestPlaced = Math.max(highestPlaced, b.y); return; }
      // The server put air back where we placed: the placement was rejected.
      if (game.phase !== 'game' || !game.map || b.y < 60 || b.y <= highestPlaced) return;
      const n = (rejected.get(b.y) || 0) + 1;
      rejected.set(b.y, n);
      const limits = store.get('heightLimits');
      const known = limits[game.map];
      if (n >= 2 && (!known || known.source === 'learned') && (!known || known.y !== b.y - 1)) {
        limits[game.map] = { y: b.y - 1, source: 'learned', at: Date.now() };
        store.set('heightLimits', limits);
        api.log.info(`Learned height limit for ${game.map}: Y ${b.y - 1}`);
      }
    });

    function heightLimit() {
      const l = game.map && store.get('heightLimits')[game.map];
      return l ? l.y : null;
    }

    // ── action bar (milk + height) ──
    api.timers.setInterval(() => {
      const parts = [];
      const now = Date.now();
      if (milkUntil > now) {
        const left = Math.ceil((milkUntil - now) / 1000);
        parts.push(`§bMagic Milk §f${left}s`);
        if (!milkWarned && left <= api.config.get('milk.warnAt')) {
          milkWarned = true;
          api.notify({ category: 'bedwars', message: `§bMagic Milk §7runs out in §f${left}s` });
        }
      } else if (milkUntil && now - milkUntil < 1500) {
        parts.push('§cMagic Milk expired');
      }
      const limit = heightLimit();
      if (api.config.get('height.enabled') && limit !== null && game.phase === 'game') {
        const y = Math.floor(api.players.self().y);
        const left = limit - y;
        if (left <= api.config.get('height.within')) parts.push(left <= 0 ? '§c▲ At the height limit' : `§7▲ §f${left} §7block${left === 1 ? '' : 's'} to height limit`);
      }
      const bar = parts.join('  §8│  ');
      if (bar) api.actionBar(bar);
      else if (lastBar) api.actionBar('');
      lastBar = bar;
    }, 500);

    // ── commands ──
    api.commands.shortcut('bw');

    api.commands.register({
      name: 'match', default: true, description: 'Kills, finals and beds of everyone this game',
      handler(ctx) {
        if (game.phase !== 'game' && game.phase !== 'ended') return ctx.reply(`${THEME.muted}No BedWars game in progress.`);
        const rows = [...game.players.entries()].sort((a, b) => (b[1].finals * 3 + b[1].kills + b[1].beds * 2) - (a[1].finals * 3 + a[1].kills + a[1].beds * 2));
        const chat = new ChatBuilder().text(heading(`Match ${THEME.dim}${game.map || ''} ${game.mode ? `· ${game.mode.replace('BEDWARS_', '').toLowerCase()}` : ''}`)).newline();
        for (const [name, s] of rows.slice(0, 16)) {
          chat.text(`  ${s.finalDead ? '§8§m' : ''}${api.players.formattedName(name)}§r ${THEME.dim}F ${THEME.text}${s.finals} ${THEME.dim}K ${THEME.text}${s.kills} ${THEME.dim}B ${THEME.text}${s.beds} ${THEME.dim}D ${THEME.text}${s.deaths}`).newline();
        }
        if (!rows.length) chat.text(`  ${THEME.muted}Nothing has happened yet.`).newline();
        ctx.chat(chat.text(LINE).toJSON());
      },
    });

    api.commands.register({
      name: 'teams', description: 'Teams, players and bed status',
      handler(ctx) {
        const byColor = new Map();
        for (const t of api.players.teams()) {
          const m = /§([0-9a-f])/.exec(t.prefix || '');
          if (!m || !t.players.size) continue;
          const color = TEAM_NAMES[m[1]] || `§${m[1]}`;
          if (!byColor.has(color)) byColor.set(color, { code: m[1], players: [] });
          byColor.get(color).players.push(...t.players);
        }
        if (!byColor.size) return ctx.reply(`${THEME.muted}No teams yet.`);
        const chat = new ChatBuilder().text(heading('Teams')).newline();
        for (const [color, t] of byColor) {
          const key = color.toLowerCase();
          const bed = game.eliminated.has(key) ? '§8✖ eliminated' : game.beds.get(key) ? '§c✖ bed gone' : '§a✔ bed';
          const players = t.players.map((n) => `${game.players.get(n)?.finalDead ? '§8§m' : `§${t.code}`}${n}§r`).join('§7, ');
          chat.text(`  §${t.code}■ ${color} ${bed} ${THEME.dim}· ${players}`).newline();
        }
        ctx.chat(chat.text(LINE).toJSON());
      },
    });

    api.commands.register({
      name: 'parties', description: 'Groups that joined this pre-game lobby together',
      handler(ctx) {
        if (!lobbyParties.length) return ctx.reply(`${THEME.muted}No parties detected in this lobby.`);
        ctx.reply(`${THEME.text}${lobbyParties.length} probable part${lobbyParties.length === 1 ? 'y' : 'ies'}: ${lobbyParties.map((p) => `${THEME.accent}${p.join(', ')}`).join(`${THEME.dim} | `)}`);
      },
    });

    api.commands.register({
      name: 'height', usage: '[y|clear]', description: 'Show or set the height limit for this map',
      handler(ctx) {
        if (!game.map) return ctx.error('Snully does not know the current map yet.');
        const limits = store.get('heightLimits');
        const arg = ctx.argv[0];
        if (!arg) {
          const l = limits[game.map];
          return ctx.reply(l ? `${THEME.text}${game.map}${THEME.muted}: height limit Y ${THEME.accent}${l.y} ${THEME.dim}(${l.source})` : `${THEME.muted}No height limit known for ${game.map}. Set one with /snully bedwars height <y>.`);
        }
        if (arg === 'clear') { delete limits[game.map]; store.set('heightLimits', limits); return ctx.success(`Cleared the limit for ${game.map}.`); }
        const y = Number(arg);
        if (!Number.isInteger(y) || y < 1 || y > 255) return ctx.error('Y must be a whole number 1-255.');
        limits[game.map] = { y, source: 'manual', at: Date.now() };
        store.set('heightLimits', limits);
        ctx.success(`Height limit for ${game.map} set to Y ${y}.`);
      },
    });

    api.commands.register({
      name: 'session', description: 'Your BedWars numbers since Snully started',
      handler(ctx) {
        const t = totals;
        ctx.reply(`${THEME.text}${t.games} ${THEME.muted}games · ${THEME.text}${t.wins}W ${t.losses}L ${THEME.muted}· ${THEME.text}${t.finals} ${THEME.muted}finals · ${THEME.text}${t.kills} ${THEME.muted}kills · ${THEME.text}${t.beds} ${THEME.muted}beds · ${THEME.text}${t.deaths} ${THEME.muted}deaths`);
      },
    });
    api.commands.quick('session', 'session');

    api.ui.status(() => [
      { label: 'Phase', value: game.phase },
      { label: 'Map', value: game.map || '—' },
      { label: 'Session', value: `${totals.games} games · ${totals.wins}W/${totals.losses}L · ${totals.finals} finals` },
      { label: 'Height limits known', value: Object.keys(store.get('heightLimits')).length },
    ]);

    api.ui.panel({
      id: 'heights',
      title: 'Height limits',
      description: 'Learned from your rejected block placements, or set manually.',
      columns: ['Map', 'Y', 'Source'],
      rows: () => Object.entries(store.get('heightLimits')).map(([map, l]) => ({ id: map, cells: [map, String(l.y), l.source] })),
      rowActions: [{ id: 'remove', label: 'Forget', danger: true }],
      form: { submitLabel: 'Save', fields: [{ key: 'map', label: 'Map' }, { key: 'y', label: 'Y', type: 'number' }] },
      onAction(action, rowId, values) {
        const limits = store.get('heightLimits');
        if (action === 'remove') { delete limits[rowId]; store.set('heightLimits', limits); return 'Removed'; }
        if (action === 'submit') {
          const y = Number(values.y);
          if (!values.map || !Number.isInteger(y) || y < 1 || y > 255) throw new Error('Enter a map name and a Y from 1 to 255');
          limits[String(values.map).slice(0, 40)] = { y, source: 'manual', at: Date.now() };
          store.set('heightLimits', limits);
          return 'Saved';
        }
        throw new Error('Unknown action');
      },
    });

    return {
      state: () => ({ phase: game.phase, mode: game.mode, map: game.map, startedAt: game.startedAt }),
      matchStats: () => new Map(game.players),
      /** This Snully session's totals (games, wins, losses, finals, kills, beds, deaths, startedAt). */
      session: () => ({ ...totals }),
      heightLimit,
    };
  },
};
