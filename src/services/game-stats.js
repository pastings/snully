'use strict';
// SkyWars and Duels numbers from a Hypixel player object, in one shape so the tab list, /sc and
// chat hover cards can show whichever game you are in. BedWars has its own, richer module
// (bedwars-stats.js); `forGame` picks the right one.
const bw = require('./bedwars-stats');

const div = (a, b) => (b ? a / b : a || 0);

/** Pre-2024 SkyWars levelling (used only when Hypixel does not send levelFormatted). */
const SW_XP = [0, 20, 70, 150, 250, 500, 1000, 2000, 3500, 6000, 10000, 15000];
function skywarsLevel(xp) {
  xp = Number(xp) || 0;
  if (xp >= 15000) return Math.floor((xp - 15000) / 10000) + 12;
  let lvl = 1;
  for (let i = 0; i < SW_XP.length; i++) if (xp >= SW_XP[i]) lvl = i + 1;
  return lvl;
}
const SW_COLORS = ['§7', '§f', '§6', '§b', '§2', '§3', '§c', '§d', '§9', '§5'];

function extractSkywars(player) {
  if (!player) return null;
  const sw = (player.stats && player.stats.SkyWars) || {};
  const n = (k) => Number(sw[k]) || 0;
  let level = typeof sw.levelFormatted === 'string' && sw.levelFormatted ? sw.levelFormatted.trim() : null;
  if (!level) {
    const l = skywarsLevel(sw.skywars_experience);
    level = `${SW_COLORS[Math.min(Math.floor(l / 5), SW_COLORS.length - 1)]}${l}⋆`;
  }
  const kills = n('kills'); const deaths = n('deaths'); const wins = n('wins'); const losses = n('losses');
  return {
    game: 'skywars', label: 'SkyWars',
    name: player.displayname || null,
    level: `§8[${level}§8]`,
    kills, deaths, kdr: div(kills, deaths),
    wins, losses, wlr: div(wins, losses),
    winstreak: sw.win_streak === undefined ? null : Number(sw.win_streak),
    main: { label: 'KDR', value: div(kills, deaths), steps: [0.5, 1, 2, 3, 5] },
    rank: bw.formatRank(player),
  };
}

function duelsWinsColor(w) {
  return w >= 20000 ? '§d' : w >= 10000 ? '§e' : w >= 4000 ? '§6' : w >= 2000 ? '§3' : w >= 1000 ? '§b' : w >= 500 ? '§e' : w >= 200 ? '§f' : '§7';
}

function extractDuels(player) {
  if (!player) return null;
  const d = (player.stats && player.stats.Duels) || {};
  const n = (k) => Number(d[k]) || 0;
  const kills = n('kills'); const deaths = n('deaths'); const wins = n('wins'); const losses = n('losses');
  const ws = d.current_winstreak;
  return {
    game: 'duels', label: 'Duels',
    name: player.displayname || null,
    level: `§8[${duelsWinsColor(wins)}${wins >= 1000 ? `${(wins / 1000).toFixed(1).replace(/\.0$/, '')}k` : wins}W§8]`,
    kills, deaths, kdr: div(kills, deaths),
    wins, losses, wlr: div(wins, losses),
    winstreak: ws === undefined ? null : Number(ws),
    bestWinstreak: d.best_overall_winstreak === undefined ? null : Number(d.best_overall_winstreak),
    main: { label: 'WLR', value: div(wins, losses), steps: [0.5, 1, 2, 4, 8] },
    rank: bw.formatRank(player),
  };
}

/** Which game a /locraw location is, for stats: 'bedwars' | 'skywars' | 'duels' | null. */
function gameOf(loc) {
  const g = loc && loc.gametype;
  return g === 'BEDWARS' ? 'bedwars' : g === 'SKYWARS' ? 'skywars' : g === 'DUELS' ? 'duels' : null;
}

/** Hover card lines for a SkyWars/Duels stats object. */
function card(s, name) {
  const ws = s.winstreak === null ? '§8hidden' : `§f${s.winstreak}`;
  return [
    `${s.rank}${name} ${s.level} §8· §7${s.label}`,
    `§7WLR ${bw.ratioColor(s.wlr, [0.5, 1, 2, 4, 8])}${bw.fmtRatio(s.wlr)} §8(§f${s.wins.toLocaleString('en-US')}§7/§f${s.losses.toLocaleString('en-US')}§8)`,
    `§7KDR ${bw.ratioColor(s.kdr, [0.5, 1, 2, 3, 5])}${bw.fmtRatio(s.kdr)} §8(§f${s.kills.toLocaleString('en-US')}§7/§f${s.deaths.toLocaleString('en-US')}§8)`,
    `§7Winstreak ${ws}${s.bestWinstreak ? `  §7Best §f${s.bestWinstreak}` : ''}`,
  ].join('\n');
}

// ───────────────────── progress to the next prestige / title ─────────────────────
// Each returns { game, now, next, pct, left, detail } (legacy-coloured strings) or null.

const BW_EXP_PER_PRESTIGE = 487000;
const BW_PRESTIGES = ['Stone', 'Iron', 'Gold', 'Diamond', 'Emerald', 'Sapphire', 'Ruby', 'Crystal', 'Opal', 'Amethyst', 'Rainbow',
  'Iron Prime', 'Gold Prime', 'Diamond Prime', 'Emerald Prime', 'Sapphire Prime', 'Ruby Prime', 'Crystal Prime', 'Opal Prime', 'Amethyst Prime',
  'Mirror', 'Light', 'Dawn', 'Dusk', 'Air', 'Wind', 'Nebula', 'Thunder', 'Earth', 'Water', 'Fire'];
const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
const fmtShort = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(/\.?0+$/, '')}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k` : fmtInt(n));

function bedwarsProgress(player) {
  const b = player && player.stats && player.stats.Bedwars;
  if (!b) return null;
  const exp = Math.max(0, Number(b.Experience) || 0);
  const star = Math.floor(bw.levelFromExp(exp));
  const nextP = (Math.floor(star / 100) + 1) * 100;
  const target = (nextP / 100) * BW_EXP_PER_PRESTIGE;
  const name = BW_PRESTIGES[nextP / 100];
  return {
    game: 'BedWars',
    now: bw.formatStar(star),
    next: `${bw.formatStar(nextP)}${name ? ` §7${name}` : ''}`,
    pct: (exp % BW_EXP_PER_PRESTIGE) / BW_EXP_PER_PRESTIGE,
    left: `§f${nextP - star}§7 stars`,
    detail: `§f${fmtShort(target - exp)}§7 XP to go`,
  };
}

// Classic SkyWars levelling: a prestige every 5 levels.
const SW_PRESTIGES = ['None', 'Iron', 'Gold', 'Diamond', 'Emerald', 'Sapphire', 'Ruby', 'Crystal', 'Opal', 'Amethyst', 'Rainbow'];
function swXpForLevel(l) { return l <= 12 ? SW_XP[l - 1] : 15000 + (l - 12) * 10000; }
function skywarsProgress(player) {
  const sw = player && player.stats && player.stats.SkyWars;
  if (!sw) return null;
  const xp = Math.max(0, Number(sw.skywars_experience) || 0);
  const level = skywarsLevel(xp);
  // Hypixel's own level wins: if it disagrees with this formula, the levelling has changed and
  // any number we print would be wrong, so print nothing.
  const shown = typeof sw.levelFormatted === 'string' ? Number((sw.levelFormatted.replace(/§./g, '').match(/\d+/) || [])[0]) : NaN;
  if (Number.isFinite(shown) && shown !== level) return null;
  const nextP = (Math.floor(level / 5) + 1) * 5;
  const from = swXpForLevel(Math.floor(level / 5) * 5 || 1);
  const target = swXpForLevel(nextP);
  const color = (l) => SW_COLORS[Math.min(Math.floor(l / 5), SW_COLORS.length - 1)];
  const name = SW_PRESTIGES[nextP / 5];
  return {
    game: 'SkyWars',
    now: `${color(level)}[${level}⋆]`,
    next: `${color(nextP)}[${nextP}⋆]${name ? ` §7${name}` : ''}`,
    pct: Math.min(1, (xp - from) / (target - from)),
    left: `§f${nextP - level}§7 level${nextP - level === 1 ? '' : 's'}`,
    detail: `§f${fmtShort(target - xp)}§7 XP to go`,
  };
}

// Duels titles. Wins needed for one mode; the overall ("all modes") title needs twice as many.
const DUELS_DIVISIONS = [
  { name: 'Rookie', color: '§8', at: 50, step: 10 },
  { name: 'Iron', color: '§f', at: 100, step: 30 },
  { name: 'Gold', color: '§6', at: 250, step: 50 },
  { name: 'Diamond', color: '§3', at: 500, step: 100 },
  { name: 'Master', color: '§2', at: 1000, step: 200 },
  { name: 'Legend', color: '§4', at: 2000, step: 600 },
  { name: 'Grandmaster', color: '§e', at: 5000, step: 1000 },
  { name: 'Godlike', color: '§5', at: 10000, step: 3000 },
  { name: 'Celestial', color: '§b', at: 25000, step: 5000 },
  { name: 'Divine', color: '§d', at: 50000, step: 10000 },
  { name: 'Ascended', color: '§c', at: 100000, step: 10000 },
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
/** Every title step (division + level) as [{ label, wins }], scaled for overall titles. */
function duelsSteps(scale) {
  const out = [];
  DUELS_DIVISIONS.forEach((d, i) => {
    const end = DUELS_DIVISIONS[i + 1] ? DUELS_DIVISIONS[i + 1].at : d.at + d.step * 10;
    for (let k = 0, w = d.at; w < end && k < ROMAN.length; k++, w += d.step) {
      out.push({ label: `${d.color}${d.name}${k ? ` ${ROMAN[k]}` : ''}`, division: d.name, wins: w * scale });
    }
  });
  return out;
}
const DUELS_MODE_GROUPS = {
  Classic: ['classic_duel'], Bow: ['bow_duel'], OP: ['op_duel', 'op_doubles'],
  UHC: ['uhc_duel', 'uhc_doubles', 'uhc_four', 'uhc_meetup'], Sumo: ['sumo_duel'],
  Bridge: ['bridge_duel', 'bridge_doubles', 'bridge_threes', 'bridge_four', 'bridge_2v2v2v2', 'bridge_3v3v3v3', 'capture_threes'],
  SkyWars: ['sw_duel', 'sw_doubles'], Combo: ['combo_duel'], Blitz: ['blitz_duel'], NoDebuff: ['potion_duel'],
  Boxing: ['boxing_duel'], Parkour: ['parkour_eight'], MegaWalls: ['mw_duel', 'mw_doubles'], 'Bow Spleef': ['bowspleef_duel'],
};
/** The Duels mode group for a /locraw mode such as "DUELS_UHC_DOUBLES" → ['UHC', [...prefixes]]. */
function duelsGroup(mode) {
  const key = String(mode || '').toLowerCase().replace(/^duels_/, '');
  return Object.entries(DUELS_MODE_GROUPS).find(([, keys]) => keys.includes(key)) || null;
}
function duelsTitle(wins, scale, label) {
  const steps = duelsSteps(scale);
  let i = -1;
  while (i + 1 < steps.length && wins >= steps[i + 1].wins) i++;
  const next = steps[i + 1];
  if (!next) return null; // top title
  const from = i >= 0 ? steps[i].wins : 0;
  const nowLabel = i >= 0 ? steps[i].label : '§7No title';
  return {
    game: label,
    now: nowLabel,
    next: next.label,
    pct: (wins - from) / (next.wins - from),
    left: `§f${fmtInt(next.wins - wins)}§7 win${next.wins - wins === 1 ? '' : 's'}`,
    detail: `§f${fmtInt(wins)}§7/§f${fmtInt(next.wins)}§7 wins`,
  };
}
/** Overall Duels title progress, plus the title for the mode you queued (from /locraw) if known. */
function duelsProgress(player, mode) {
  const d = player && player.stats && player.stats.Duels;
  if (!d) return null;
  const out = [];
  const overall = duelsTitle(Number(d.wins) || 0, 2, 'Duels');
  if (overall) out.push(overall);
  const group = duelsGroup(mode);
  if (group) {
    const wins = group[1].reduce((sum, k) => sum + (Number(d[`${k}_wins`]) || 0), 0);
    const t = duelsTitle(wins, 1, `${group[0]} Duels`);
    if (t) out.push(t);
  }
  return out.length ? out : null;
}

module.exports = { extractSkywars, extractDuels, skywarsLevel, gameOf, card, bedwarsProgress, skywarsProgress, duelsProgress, duelsSteps, duelsGroup };
