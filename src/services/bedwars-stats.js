'use strict';
// BedWars statistics from a Hypixel `player` object, plus colour formatting.

const EASY_LEVEL_EXP = [500, 1000, 2000, 3500];
const NORMAL_LEVEL_EXP = 5000;
const EXP_PER_PRESTIGE = 487000; // 500+1000+2000+3500 + 96*5000

/** BedWars level (star) from total BedWars experience. */
function levelFromExp(exp) {
  exp = Math.max(0, Number(exp) || 0);
  const prestiges = Math.floor(exp / EXP_PER_PRESTIGE);
  let rest = exp % EXP_PER_PRESTIGE;
  let level = prestiges * 100;
  for (const need of EASY_LEVEL_EXP) {
    if (rest < need) return level + rest / need;
    rest -= need;
    level++;
  }
  return level + rest / NORMAL_LEVEL_EXP;
}

/** Mode prefixes as used in Hypixel's stat keys ("" = overall). */
const MODES = {
  overall: '',
  solo: 'eight_one_',
  doubles: 'eight_two_',
  threes: 'four_three_',
  fours: 'four_four_',
  '4v4': 'two_four_',
};

function div(a, b) {
  if (!b) return a ? a : 0;
  return a / b;
}

/**
 * Extract the BedWars numbers Snully displays.
 * Missing fields are 0; `winstreak` is null when the player hides it.
 */
function extractBedwars(player, mode = 'overall') {
  if (!player) return null;
  const bw = (player.stats && player.stats.Bedwars) || {};
  const p = MODES[mode] ?? '';
  const n = (k) => Number(bw[`${p}${k}`]) || 0;
  const star = player.achievements && Number.isFinite(player.achievements.bedwars_level)
    ? player.achievements.bedwars_level
    : Math.floor(levelFromExp(bw.Experience));
  const fk = n('final_kills_bedwars');
  const fd = n('final_deaths_bedwars');
  const wins = n('wins_bedwars');
  const losses = n('losses_bedwars');
  const kills = n('kills_bedwars');
  const deaths = n('deaths_bedwars');
  const bb = n('beds_broken_bedwars');
  const bl = n('beds_lost_bedwars');
  const ws = bw[`${p}winstreak`];
  return {
    name: player.displayname || null,
    uuid: player.uuid || null,
    mode,
    star,
    fk, fd, fkdr: div(fk, fd),
    wins, losses, wlr: div(wins, losses),
    kills, deaths, kdr: div(kills, deaths),
    bedsBroken: bb, bedsLost: bl, bblr: div(bb, bl),
    games: n('games_played_bedwars'),
    winstreak: ws === undefined ? null : Number(ws),
    rank: formatRank(player),
  };
}

const COLOR_CODE = {
  BLACK: '0', DARK_BLUE: '1', DARK_GREEN: '2', DARK_AQUA: '3', DARK_RED: '4', DARK_PURPLE: '5', GOLD: '6', GRAY: '7',
  DARK_GRAY: '8', BLUE: '9', GREEN: 'a', AQUA: 'b', RED: 'c', LIGHT_PURPLE: 'd', YELLOW: 'e', WHITE: 'f',
};

/** Rank tag with Hypixel's colours, e.g. "§b[MVP§c+§b] ". Empty for non-ranked players. */
function formatRank(player) {
  if (!player) return '';
  if (player.prefix) return `${player.prefix} `;
  const plus = `§${COLOR_CODE[player.rankPlusColor] || 'c'}`;
  switch (player.rank) {
    case 'ADMIN': return '§c[ADMIN] ';
    case 'GAME_MASTER': return '§2[GM] ';
    case 'MODERATOR': return '§2[MOD] ';
    case 'HELPER': return '§9[HELPER] ';
    case 'YOUTUBER': return '§c[§fYOUTUBE§c] ';
    default:
  }
  if (player.monthlyPackageRank === 'SUPERSTAR') {
    const c = player.monthlyRankColor === 'AQUA' ? '§b' : '§6';
    return `${c}[MVP${plus}++${c}] `;
  }
  switch (player.newPackageRank) {
    case 'MVP_PLUS': return `§b[MVP${plus}+§b] `;
    case 'MVP': return '§b[MVP] ';
    case 'VIP_PLUS': return '§a[VIP§6+§a] ';
    case 'VIP': return '§a[VIP] ';
    default: return '§7';
  }
}

const PRESTIGE_COLORS = ['§7', '§f', '§6', '§b', '§2', '§3', '§4', '§d', '§9', '§5'];
const RAINBOW = ['§c', '§6', '§e', '§a', '§b', '§d', '§5'];

/** "[123✫]" coloured by prestige. 1000+ stars are drawn as a gradient. */
function formatStar(star) {
  if (star === null || star === undefined) return '§7[?✫]';
  const s = Math.floor(star);
  if (s < 1000) {
    const c = PRESTIGE_COLORS[Math.floor(s / 100)];
    return `${c}[${s}✫]`;
  }
  const text = `[${s}✪]`;
  const offset = Math.floor(s / 100) % RAINBOW.length;
  return [...text].map((ch, i) => RAINBOW[(i + offset) % RAINBOW.length] + ch).join('');
}

/** Colour thresholds for ratios (fkdr, wlr, ...). */
function ratioColor(v, steps = [1, 2, 4, 7, 10]) {
  const colors = ['§7', '§f', '§e', '§6', '§c', '§5'];
  let i = 0;
  while (i < steps.length && v >= steps[i]) i++;
  return colors[i];
}

function fmtRatio(v) {
  if (!Number.isFinite(v)) return '?';
  return v >= 100 ? v.toFixed(0) : v.toFixed(2);
}

/**
 * Rough "threat" index combining stars and FKDR, a common community heuristic.
 * Shown only as a relative indicator.
 */
function threatIndex(s) {
  if (!s) return 0;
  return s.star * s.fkdr * s.fkdr;
}

function threatColor(index) {
  if (index >= 10000) return '§4';
  if (index >= 3000) return '§c';
  if (index >= 1000) return '§6';
  if (index >= 300) return '§e';
  return '§a';
}

module.exports = { levelFromExp, extractBedwars, formatStar, formatRank, ratioColor, fmtRatio, threatIndex, threatColor, MODES };
