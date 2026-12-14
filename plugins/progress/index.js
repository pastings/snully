'use strict';
// Progress — when you land in a pre-game lobby, one line per game shows how far you are from
// your next prestige or title, shown only to you (client-side chat):
//
//   S » BedWars [352✫] ||||||||||·········· 51% » [400✫] Emerald · 48 stars
//   S » Duels Diamond II ||||||||||||||····· 75% » Diamond III · 50 wins
//
// Uses your own Hypixel stats (one API call per game, needs your API key).

const GAMES = { BEDWARS: 'bedwars', SKYWARS: 'skywars', DUELS: 'duels' };
const BAR = 20;

module.exports = {
  meta: {
    name: 'progress',
    displayName: 'Progress',
    version: '1.0.0',
    author: 'Snully',
    description: 'Shows your progress to the next prestige or title when you join a pre-game lobby.',
    snully: '>=1.0.0',
    permissions: ['hypixel.api'],
  },

  config: [
    {
      title: 'In the pre-game lobby',
      description: 'One line per game, only you see it. Hover a line for the exact numbers.',
      settings: [
        { key: 'bedwars', type: 'toggle', label: 'BedWars: stars to the next prestige', default: true },
        { key: 'skywars', type: 'toggle', label: 'SkyWars: levels to the next prestige', default: true },
        { key: 'duels', type: 'toggle', label: 'Duels: wins to the next overall title', default: true },
        { key: 'duelsMode', type: 'toggle', label: 'Duels: also the title for the mode you queued', default: true },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, PREFIX, fitLegacy, CHAT_WIDTH } = api.text;
    const cfg = (k) => api.config.get(k);
    let shownOn = null; // server the lines were last shown on

    function bar(pct) {
      const full = Math.max(0, Math.min(BAR, Math.floor(pct * BAR)));
      return `§a${'|'.repeat(full)}§8${'|'.repeat(BAR - full)}`;
    }

    function line(p) {
      const pct = Math.max(0, Math.min(1, p.pct));
      const text = `${PREFIX}${THEME.text}${p.game} ${p.now} ${bar(pct)} §f${Math.floor(pct * 100)}% §8» ${p.next} §8· ${p.left}`;
      return new ChatBuilder().text(fitLegacy(text, CHAT_WIDTH), {
        hover: `${THEME.text}${p.game}\n§7Now ${p.now}\n§7Next ${p.next}\n${p.left} §7left · ${p.detail}`,
      }).toJSON();
    }

    /** Progress entries for one game, from a raw Hypixel player object. */
    function entries(game, raw, mode) {
      if (game === 'bedwars') return cfg('bedwars') ? [api.games.bedwarsProgress(raw)] : [];
      if (game === 'skywars') return cfg('skywars') ? [api.games.skywarsProgress(raw)] : [];
      if (game === 'duels' && cfg('duels')) {
        const list = api.games.duelsProgress(raw, cfg('duelsMode') ? mode : null) || [];
        return list;
      }
      return [];
    }

    async function show(game, mode, { reply } = {}) {
      const self = api.players.self();
      const uuid = self.uuid || (api.session.info() || {}).uuid;
      if (!uuid) return reply && reply(`${THEME.muted}Join a server first.`);
      if (api.hypixel.status() !== 'ok') return reply && reply(`${THEME.muted}Needs a working Hypixel API key: /snully apikey <key>`);
      let raw;
      try { raw = await api.hypixel.player(uuid, { force: !reply }); } catch (err) { return reply && reply(`${THEME.bad}${err.userMessage || err.message}`); }
      const list = entries(game, raw, mode).filter(Boolean);
      if (!list.length) return reply && reply(`${THEME.muted}Nothing to show for ${game} yet.`);
      for (const p of list) {
        const pct = Math.max(0, Math.min(1, p.pct));
        if (!reply && api.toast({ icon: 'info', title: `${p.game} · ${Math.floor(pct * 100)}% to ${p.next.replace(/§./g, '')}`, text: `${p.now} §8» ${p.next} §8· §7${p.left} left` })) continue;
        api.chat(line(p));
      }
    }

    api.on('locraw', (loc) => {
      const game = loc && GAMES[loc.gametype];
      const pregame = game && loc.mode && loc.mode !== 'lobby' && loc.server;
      if (!pregame || loc.server === shownOn) return;
      shownOn = loc.server;
      // A moment after joining, so it lands below Hypixel's own join messages.
      api.timers.setTimeout(() => { show(game, loc.mode).catch(() => {}); }, 1200);
    });

    api.commands.register({
      name: 'show', default: true, usage: '[bedwars|skywars|duels]', description: 'Your progress to the next prestige or title',
      complete: (i) => (i === 0 ? ['bedwars', 'skywars', 'duels'] : []),
      async handler(ctx) {
        const loc = api.session.locraw() || {};
        const pick = (ctx.argv[0] || '').toLowerCase();
        const alias = { bw: 'bedwars', sw: 'skywars', d: 'duels' };
        const game = alias[pick] || (Object.values(GAMES).includes(pick) ? pick : GAMES[loc.gametype] || 'bedwars');
        await show(game, game === 'duels' ? loc.mode : null, { reply: (m) => ctx.reply(m) });
      },
    });
    api.commands.quick('progress', 'show');

    return {};
  },
};
