'use strict';
/**
 * The in-game Snully menu (Internal mode, Right Shift): the same pages as the Snully window
 * (src/ui/public/app.js), described as blocks that the game draws with Snully's own fonts and icons.
 *
 * The game sends { route, act?, back?, shift?, values? } to POST /api/agent/menu and draws the page
 * it gets back. `act` is what was clicked: "verb|arg|arg…" (see act() below).
 *
 * Page:   { route, tabs, status, back, head, blocks, live }
 * Blocks: lede · section · card · callout · tiles · cols
 * Rows (in a card): setting · link · text · lineup · table · matrix · feed · figs · progress · you · form · tag · clean
 * Controls (a setting's right side): switch · seg · cycle · stepper · pill · btn · value · chips · chev
 */
const { settingsPage, CORE_SCHEMA } = require('../commands/settings-menu');
const { coerce } = require('../plugins/manager');
const { ICONS, PLUGIN_ICONS } = require('../ui/icons');
const { CATEGORY_ICON } = require('../services/notifications');

const { keyName } = require('./keys');
const { colorOf } = require('../../assets/tags/icons');
const { WIDGETS } = require('./widgets');
const { DEFAULTS } = require('../core/config');
const settingsShare = require('../services/settings-share');

const CORNERS = [{ value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' }];
// The in-game HUD's settings (page id 'hud'), shown on Settings → Overlay and widgets.
const HUD_SCHEMA = [{
  title: 'Lobby overlay',
  sub: 'The lineup of the players in your game.',
  settings: [
    { key: 'hud.enabled', type: 'toggle', label: 'Show the lobby overlay', description: 'The lineup of the players in your game, drawn over the game.' },
    { key: 'hud.show', type: 'select', label: 'When', description: 'Always, while you hold a key, toggled with a key, or only before the game starts.', options: [{ value: 'always', label: 'Always' }, { value: 'hold', label: 'Hold key' }, { value: 'toggle', label: 'Toggle key' }, { value: 'lobby', label: 'Before game' }] },
    { key: 'hud.showKey', type: 'key', label: 'Show key', description: 'For Hold key and Toggle key. Click, then press the key.' },
    { key: 'hud.corner', type: 'select', label: 'Corner', description: 'Or drag it anywhere with Move and resize.', options: CORNERS },
    { key: 'hud.scale', type: 'number', label: 'Size', min: 0.5, max: 2.5, step: 0.1 },
    { key: 'hud.rows', type: 'number', label: 'Players shown', min: 4, max: 24, step: 1 },
    { key: 'hud.opacity', type: 'number', label: 'Background', percent: true, min: 0, max: 1, step: 0.05 },
    { key: 'hud.header', type: 'toggle', label: 'Heading', description: 'The summary line and where you are, above the players.' },
    { key: 'hud.level', type: 'toggle', label: 'Level column' },
    { key: 'hud.icons', type: 'toggle', label: 'Tag icons' },
    { key: 'hud.bars', type: 'toggle', label: 'Stat bars' },
  ],
}, {
  title: 'Widgets',
  sub: 'Small panels you can place anywhere. Move them with Move and resize.',
  settings: [
    ...Object.entries(WIDGETS).map(([id, w]) => ({ key: `hud.widgets.${id}.enabled`, type: 'toggle', label: w.title, description: w.desc })),
    { key: 'hud.widgetOpacity', type: 'number', label: 'Widget background', percent: true, min: 0, max: 1, step: 0.05 },
  ],
}, {
  title: 'Notifications',
  sub: 'Snully alerts in a corner of the game, instead of chat.',
  settings: [
    { key: 'notifications.toasts', type: 'toggle', label: 'Instead of chat', description: 'Alerts set to Chat appear as notifications in game instead.' },
    { key: 'notifications.toast.seconds', type: 'number', label: 'Seconds on screen', description: 'Ones with several lines stay half as long again.', min: 2, max: 20, step: 1 },
    { key: 'notifications.toast.max', type: 'number', label: 'At most at once', min: 1, max: 8, step: 1 },
    { key: 'notifications.toast.scale', type: 'number', label: 'Size', min: 0.5, max: 2.5, step: 0.1 },
    { key: 'notifications.toast.bar', type: 'toggle', label: 'Time left line' },
  ],
}, {
  title: 'Keys',
  settings: [
    { key: 'hud.menuKey', type: 'key', label: 'Open this menu', description: 'Click, then press the key. /snully gui opens it too.' },
  ],
}];

const clamp01 = (v) => Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 1000) / 1000;
/** Where each movable thing keeps its position and size. */
function layoutKeys(id) {
  if (id === 'lineup') return { x: 'hud.widgets.lineup.x', y: 'hud.widgets.lineup.y', scale: 'hud.scale', reset: { x: null, y: null, scale: 1 } };
  if (id === 'toasts') return { x: 'notifications.toast.x', y: 'notifications.toast.y', scale: 'notifications.toast.scale', reset: { x: 1, y: 0, scale: 1 } };
  if (!WIDGETS[id]) throw new Error('Unknown widget');
  const d = DEFAULTS.hud.widgets[id];
  return { x: `hud.widgets.${id}.x`, y: `hud.widgets.${id}.y`, scale: `hud.widgets.${id}.scale`, reset: { x: d.x, y: d.y, scale: 1 } };
}

const PAGES = { home: 'Home', players: 'Players', settings: 'Settings' };
const SUBPAGES = {
  general: { title: 'Connection', sub: 'Your Hypixel API key, servers and game detection.', icon: 'link' },
  hud: { title: 'Overlay and widgets', sub: 'Where the overlay, widgets and notifications go, their size, and your keys.', icon: 'eye' },
  tags: { title: 'Cheater tag sources', sub: 'Urchin, Xadia, Antisniper, Caramel, Winstreak, Celestia, Zumo and your blacklist.', icon: 'shield' },
  plugins: { title: 'All modules', sub: 'Every module with its own settings.', icon: 'grid' },
  notifications: { title: 'Notifications', sub: 'Where each kind of alert appears in game.', icon: 'bell' },
  shortcuts: { title: 'Shortcuts', sub: 'Short commands that run longer ones.', icon: 'command' },
  share: { title: 'Share settings', sub: 'Send your setup to a friend, or use theirs.', icon: 'copy' },
  performance: { title: 'Performance', sub: 'Lookup caching, request limits and update batching.', icon: 'gauge' },
  logs: { title: 'Logs', sub: 'Recent activity from the Snully process.', icon: 'logs' },
  about: { title: 'About', sub: 'Version and what Snully sends where.', icon: 'info' },
};

// The switches people actually use (same list as the window).
const FEATURES = [
  { label: 'Tab stats', desc: 'Star, rank and FKDR next to every name', plugin: 'player-stats', key: 'tab.enabled' },
  { label: 'Cheater tags', desc: 'Urchin badges in tab and a recap', plugin: 'cheater-tags' },
  { label: 'Party callouts', desc: 'Tells your party who is tagged (/pc)', plugin: 'cheater-tags', key: 'callout.enabled' },
  { label: 'Anticheat', desc: 'Flags AutoBlock, NoSlow, Eagle and Tower', plugin: 'behavior' },
  { label: 'Queue stats', desc: 'Who is in your BedWars queue', plugin: 'queue-stats' },
  { label: 'Autododge', desc: 'Leaves and requeues when someone risky joins', plugin: 'queue-stats', key: 'autododge.enabled' },
  { label: 'Item alerts', desc: 'Enemy swords, pearls, fireballs, invisibility', plugin: 'item-alerts' },
  { label: 'Sniper warnings', desc: 'Warns when someone keeps landing in your games', plugin: 'encounters', key: 'warn' },
  { label: 'Prestige progress', desc: 'Your progress to the next prestige', plugin: 'progress' },
  { label: 'Streamer mode', desc: 'Hides names on your screen', plugin: 'streamer-mode', key: 'enabled' },
  { label: 'Custom rank', desc: 'Your own rank text, only you see it', plugin: 'custom-rank', key: 'enabled' },
];

const THREAT = ['Low', 'Medium', 'High', 'Very high', 'Extreme'];
const { SOURCE_NAME, SOURCES: TAG_SOURCES } = require('../services/cheater-tags');
const CATEGORIES = {
  general: ['General', 'Snully itself'], tags: ['Cheater tags', 'The tag recap'], blacklist: ['Blacklist', 'Your own tags'], nicks: ['Nicks', 'Nicked players'],
  queue: ['Queue stats', 'Pre-game summary and dodge warnings'], items: ['Item alerts', 'Enemy items and invisibility'], behavior: ['Anticheat', 'AutoBlock, NoSlow, Eagle, Scaffold and Tower'],
  party: ['Party', 'Members joining and leaving'], bedwars: ['BedWars', 'Beds, finals and game events'], network: ['Network', 'Lag and reconnects'],
};
const AC_SHORT = { autoblock: 'AB', noslow: 'NS', eagle: 'EG', scaffold: 'SC', tower: 'TW' };

const strip = (s) => String(s ?? '').replace(/§./g, '');
const optionValue = (o) => (typeof o === 'object' ? o.value : o);
const optionLabel = (o) => (typeof o === 'object' ? (o.label || o.value) : o);
const getPath = (obj, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtNum = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-US'));
const titleCase = (x) => String(x).toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const GAMETYPE_NAME = { BEDWARS: 'BedWars', SKYWARS: 'SkyWars', DUELS: 'Duels', MAIN: 'Main', PROTOTYPE: 'Prototype', MURDER_MYSTERY: 'Murder Mystery', BUILD_BATTLE: 'Build Battle', ARCADE: 'Arcade', HOUSING: 'Housing', SKYBLOCK: 'SkyBlock', LIMBO: 'Limbo' };
const MODE_NAME = { BEDWARS_EIGHT_ONE: 'Solo', BEDWARS_EIGHT_TWO: 'Doubles', BEDWARS_FOUR_THREE: 'Threes', BEDWARS_FOUR_FOUR: 'Fours', BEDWARS_TWO_FOUR: '4v4', solo_normal: 'Solo', solo_insane: 'Solo Insane', teams_normal: 'Teams', teams_insane: 'Teams Insane' };
function prettyLoc(l) {
  if (!l) return '';
  const g = GAMETYPE_NAME[l.gametype] || (l.gametype ? titleCase(l.gametype) : '');
  const mode = l.mode && l.mode !== 'lobby' ? MODE_NAME[l.mode] || titleCase(String(l.mode).replace(/^(DUELS|BEDWARS)_/, '')) : null;
  return [g, mode || (l.lobbyname || l.mode === 'lobby' ? 'Lobby' : null), l.map].filter(Boolean).join(' · ');
}
const fmtAgo = (t) => {
  if (!t) return '';
  const d = Math.max(0, Date.now() - t) / 86400000;
  if (d < 1) return 'today';
  if (d < 30) return `${Math.floor(d)}d ago`;
  if (d < 365) return `${Math.floor(d / 30)}mo ago`;
  return `${(d / 365).toFixed(1)}y ago`;
};
const fmtDuration = (ms) => {
  const s = Math.floor(ms / 1000); const hh = Math.floor(s / 3600); const mm = Math.floor((s % 3600) / 60);
  return hh ? `${hh}h ${mm}m` : mm ? `${mm}m ${s % 60}s` : `${s}s`;
};

// ───────────── building blocks ─────────────
const card = (title, sub, rows, extra = {}) => ({ t: 'card', title: title || '', sub: sub || '', rows: rows.filter(Boolean), ...extra });
const setting = (title, desc, control, icon) => ({ t: 'setting', title, desc: desc || '', control: control || null, icon: icon || null });
const sw = (on, act) => ({ t: 'switch', on: !!on, act });
const btn = (label, act, extra = {}) => ({ t: 'btn', label, act, ...extra });
const text = (s, tone = 'muted') => ({ t: 'text', text: s, tone });
const section = (s) => ({ t: 'section', text: s });
const callout = (icon, s, action) => ({ t: 'callout', icon, text: s, action: action || null });
const enc = (v) => JSON.stringify(v);

/** Per-player menu state: filter and lookup on the Players page. */
function ui(app) {
  if (!app.menuUi) app.menuUi = { filter: 'all', lookup: null };
  return app.menuUi;
}

/** Where a setting lives: 'hud', 'core' (CORE_SCHEMA) or a plugin name. */
function pageOf(app, id) {
  if (id === 'hud') {
    return {
      schema: HUD_SCHEMA,
      get: (k) => app.config.get(k),
      set: (k, v) => {
        const s = findSetting(HUD_SCHEMA, k);
        if (!s) throw new Error(`Unknown setting "${k}"`);
        if (s.type === 'key') {
          const code = Math.round(Number(v));
          if (!Number.isInteger(code) || code < 0 || code > 255) throw new Error('Unknown key');
          if (code === 1) throw new Error('Esc is taken by the game');
          if (code === 0 && k === 'hud.menuKey') throw new Error('The menu needs a key');
          app.config.set(k, code);
          return;
        }
        app.config.set(k, coerce(s, v));
        // Picking a corner puts the overlay back in it.
        if (k === 'hud.corner') { app.config.set('hud.widgets.lineup.x', null); app.config.set('hud.widgets.lineup.y', null); }
      },
    };
  }
  return settingsPage(app, id === 'core' ? 'general' : id);
}

function findSetting(schema, key) {
  for (const sec of schema || []) for (const s of sec.settings || []) if (s.key === key) return s;
  return null;
}

/** The control for one schema setting (like control() in the window). */
function control(pageId, s, value) {
  const base = `${pageId}|${s.key}`;
  switch (s.type) {
    case 'toggle': return sw(value, `set|${base}|flip`);
    case 'number': return { t: 'stepper', text: s.percent ? `${Math.round((Number(value) || 0) * 100)}%` : String(value ?? ''), act: `set|${base}|step` };
    case 'key': return { t: 'key', text: keyName(value), act: `key|${base}` };
    case 'select': {
      const opts = s.options || [];
      if (opts.length <= 4 && opts.every((o) => strip(optionLabel(o)).length < 14)) {
        return { t: 'seg', items: opts.map((o) => ({ label: strip(optionLabel(o)), on: String(optionValue(o)) === String(value), act: `setv|${base}|${enc(optionValue(o))}` })) };
      }
      const o = opts.find((x) => String(optionValue(x)) === String(value));
      return { t: 'cycle', text: strip(o ? optionLabel(o) : value), act: `set|${base}|cycle` };
    }
    case 'multiselect': {
      const cur = new Set(Array.isArray(value) ? value : []);
      return { t: 'chips', items: (s.options || []).map((o) => ({ label: strip(optionLabel(o)), on: cur.has(optionValue(o)), act: `setm|${base}|${enc(optionValue(o))}` })) };
    }
    default: return null; // text: a form row below
  }
}

/** A schema section as card rows. Text settings are typed in place. */
function schemaRows(pageId, sec, get) {
  const rows = [];
  for (const s of sec.settings || []) {
    const value = get(s.key);
    const c = control(pageId, s, value);
    if (c && c.t === 'chips') {
      rows.push(setting(strip(s.label || s.key), strip(s.description || ''), null));
      rows.push(c);
    } else if (c) rows.push(setting(strip(s.label || s.key), strip(s.description || ''), c));
    else {
      rows.push(setting(strip(s.label || s.key), strip(s.description || ''), null));
      rows.push({ t: 'form', fields: [{ id: 'v', value: String(value ?? ''), placeholder: strip(s.label || s.key), max: s.maxLength || 64 }], buttons: [btn('Save', `sett|${pageId}|${s.key}`)] });
    }
  }
  return rows;
}

// ───────────── shared player pieces ─────────────
const others = (players) => players.filter((p) => !p.self && !p.party);
const isHot = (p) => !p.self && !p.party && (p.tags.length > 0 || p.flags.length > 0 || (p.view && p.view.threatLevel >= 4));
function dangerSort(players) {
  const score = (p) => (p.self || p.party ? -1 : (p.tags.length ? 4e15 : 0) + (p.flags.length ? 2e15 : 0) + (p.encounters >= 3 ? 1e15 : 0) + Math.min(1e14, (p.view && (p.view.threat ?? p.view.ratio * 100)) || 0));
  return players.slice().sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
}
function iconsOf(p) {
  const out = [...new Set(p.tags.map((t) => t.iconName || 'info'))];
  if (p.flags.length) out.push('anticheat');
  return out.slice(0, 3);
}
/** A tag's name in its colour (the same as its icon's); § r returns to the text's own colour. */
const tagText = (t) => `${colorOf(t.iconName || 'info').mc}${t.label}§r`;
function notesOf(p) {
  const n = [];
  if (p.tags.length) n.push(tagText(p.tags[0]) + (p.tags.length > 1 ? ` +${p.tags.length - 1}` : ''));
  if (p.encounters >= 2) n.push(`${p.encounters}×`);
  if (p.flags.length) n.push(`${colorOf('anticheat').mc}${p.flags.map((f) => AC_SHORT[f] || f).join(' ')}§r`);
  if (p.party) n.push('party');
  if (p.nicked) n.push('nick');
  return n.join(' · ');
}
/** The name in its rank colour (first colour of the rank prefix). */
function rankName(v, name) {
  const m = v && /^§([0-9a-f])/.exec(v.rank || '');
  return m ? `§${m[1]}${name}` : name;
}
function finding(lobby) {
  const sm = (lobby && lobby.summary) || {};
  const list = lobby ? others(lobby.players) : [];
  const watch = (sm.tagged || 0) + (sm.flagged || 0);
  if (!list.length) return 'Waiting for players';
  if (watch) return `${plural(watch, 'player')} to watch`;
  if (sm.risky) return `${plural(sm.risky, 'strong player')} here`;
  if (sm.snipers) return `${plural(sm.snipers, 'possible sniper')}`;
  return 'Your lobby looks clean';
}
function lineup(players, limit = Infinity) {
  const list = dangerSort(others(players)).slice(0, limit);
  if (!list.length) return null;
  const top = Math.max(4, ...list.map((p) => (p.view && p.view.ratio) || 0));
  return {
    t: 'lineup',
    label: (list.find((p) => p.view) || {}).view?.ratioLabel || 'FKDR',
    rows: list.map((p) => {
      const v = p.view;
      return {
        lvl: v ? v.level : p.nicked ? '§8nick' : '§8…',
        name: rankName(v, p.name),
        icons: iconsOf(p),
        note: notesOf(p),
        bar: v && v.ratio ? Math.max(0.015, Math.sqrt(v.ratio / top)) : 0,
        val: v ? strip(v.ratioText) : '—',
        thr: v && v.threatLevel !== undefined && v.threatLevel !== null ? THREAT[v.threatLevel] : '',
        hot: isHot(p),
        strong: !!(v && v.threatLevel === 3),
        act: `lookup|${p.name}`,
      };
    }),
  };
}

// ───────────── pages ─────────────
function connectedOf(state) { return state.session.connected && state.session.state === 'play'; }

function pageHome(app, srv) {
  const s = srv._state();
  const sess = s.session;
  const connected = connectedOf(s);
  const lobby = srv._lobby();
  const sm = lobby.summary || {};
  const list = others(lobby.players);
  const watch = list.filter((p) => p.tags.length || p.flags.length);
  const facts = [];
  if (connected && sess.locraw) facts.push(prettyLoc(sess.locraw));
  if (connected) facts.push(plural(list.length, 'other player'));
  const blocks = [];
  const direct = !!(app.session && app.session.direct);
  blocks.push({
    t: 'lede',
    title: connected ? finding(lobby) : 'Not in a game yet',
    sub: connected ? facts.join(' · ') : 'Join Hypixel from Minecraft: Snully works without the proxy in Internal mode.',
    actions: connected && !direct ? [btn('Reconnect', 'reconnect', { icon: 'refresh' })] : [],
  });
  if (s.api.status !== 'ok') {
    const msg = { missing: 'No Hypixel API key is set, so player stats are off.', invalid: 'Hypixel rejected your API key. Set a new one.', 'rate-limited': 'The Hypixel API rate limit was reached; lookups resume shortly.' }[s.api.status] || 'Player stats are off.';
    blocks.push(callout('key', msg, s.api.status === 'rate-limited' ? null : btn('Add your key', 'nav|settings/general')));
  }
  if (!connected) return { blocks, live: true };

  // You.
  const me = lobby.me;
  const v = me && me.view;
  const youRows = [{
    t: 'you', label: 'Playing as', name: `${v && v.rank ? `${v.rank} ` : ''}${rankName(v, sess.username)}`,
    chips: ['Connected', direct ? 'Direct' : 'Through the proxy', prettyLoc(sess.locraw), v ? v.level : null].filter(Boolean),
  }];
  if (v) youRows.push({ t: 'figs', items: [{ label: v.ratioLabel, value: strip(v.ratioText) }, { label: 'WLR', value: strip(v.wlrText) || '—' }, { label: 'Winstreak', value: v.ws === null || v.ws === undefined ? 'hidden' : String(v.ws) }] });
  if (me && me.progress && me.progress.length) for (const p of me.progress) youRows.push({ t: 'progress', now: p.now, next: p.next, pct: Math.max(0, Math.min(1, p.pct)), sub: `${p.game} · ${strip(p.left)} left` });
  else youRows.push(text(s.api.status === 'ok' ? 'Your progress to the next prestige shows here once Snully has your stats.' : 'Add a Hypixel API key to see your stats.', 'dim'));
  blocks.push(card('', '', youRows));

  blocks.push({
    t: 'tiles',
    items: [
      { n: sm.players || 0, label: 'Players', icon: 'ui:users' },
      { n: sm.tagged || 0, label: 'Tagged', icon: 'cheater-blatant', alarm: true },
      { n: sm.risky || 0, label: 'Strong', icon: 'caution' },
      { n: sm.snipers || 0, label: 'Snipers', icon: 'sniper' },
      { n: sm.flagged || 0, label: 'AC flags', icon: 'anticheat', alarm: true },
    ],
  });

  const board = card('Tagged in your lobby', watch.length ? `${watch.length} of ${list.length} players · worst first` : `${list.length} players checked`,
    [watch.length ? lineup(watch) : { t: 'clean', icon: 'clear', title: 'Nobody here is tagged', text: 'Tagged and flagged players show up here as soon as they join.' }],
    { right: btn('All players', 'nav|players', { icon: 'chevron', ghost: true }) });
  const feed = {
    t: 'feed',
    empty: 'Alerts from your modules show up here.',
    items: s.notifications.slice(-8).reverse().map((n) => ({ icon: CATEGORY_ICON[n.category] || 'info', text: n.message, meta: `${(CATEGORIES[n.category] || [n.category])[0]} · ${new Date(n.time).toTimeString().slice(0, 5)}` })),
  };
  blocks.push({ t: 'cols', w: [0.6, 0.4], cols: [[board], [card('Recent alerts', '', [feed])]] });
  return { blocks, live: true };
}

function pagePlayers(app, srv) {
  const s = srv._state();
  const st = ui(app);
  const blocks = [];
  blocks.push(card('', '', [{ t: 'form', icon: 'search', fields: [{ id: 'name', value: st.lookup ? st.lookup.name : '', placeholder: 'Look anyone up by name', max: 16 }], buttons: [btn('Look up', 'lookupf', { primary: true })] }]));
  const L = st.lookup;
  if (L) {
    if (L.loading) blocks.push(card('', '', [text(`Looking up ${L.name}…`)]));
    else if (L.error) blocks.push(callout('alert', L.error, btn('Clear', 'lookupclear')));
    else {
      const r = L.result; const x = r.stats;
      const rows = [{ t: 'you', label: [r.networkLevel !== null ? `Network level ${r.networkLevel}` : null, r.firstLogin ? `First joined ${new Date(r.firstLogin).toISOString().slice(0, 10)}` : null, r.lastLogin ? `Last seen ${fmtAgo(r.lastLogin)}` : null].filter(Boolean).join(' · ') || 'Player',
        name: `${x ? `${x.starText} ` : ''}${x && x.rank ? `${x.rank}` : ''}${r.name}`, chips: [r.tags.length ? plural(r.tags.length, 'tag') : 'No tags'] }];
      if (x) {
        rows.push({ t: 'figs', items: [{ label: 'FKDR', value: strip(x.fkdrText) }, { label: 'WLR', value: strip(x.wlrText) }, { label: 'KDR', value: x.kdr.toFixed(2) }, { label: 'BBLR', value: x.bblr.toFixed(2) }] });
        rows.push({ t: 'figs', items: [{ label: 'Final kills', value: fmtNum(x.fk) }, { label: 'Wins', value: fmtNum(x.wins) }, { label: 'Winstreak', value: x.ws === null || x.ws === undefined ? 'hidden' : String(x.ws) }, { label: 'Threat', value: fmtNum(Math.round(x.threat)) }] });
      }
      if (r.statsError) rows.push(text(r.statsError));
      for (const t of r.tags) rows.push({ t: 'tag', icon: t.iconName || 'info', label: tagText(t), color: colorOf(t.iconName || 'info').hex, source: SOURCE_NAME[t.source] || t.source, reason: t.reason ? `“${t.reason}”` : '', meta: [t.addedBy ? `by ${t.addedBy}` : null, t.addedAt ? fmtAgo(t.addedAt) : null, t.verified ? 'confirmed' : null, t.community ? 'shared list · unverified' : null].filter(Boolean).join(' · ') });
      if (!r.tags.length) rows.push({ t: 'clean', icon: 'clear', title: 'No tags', text: `${r.name} has no tags in the sources you use.` });
      for (const e of r.tagErrors) rows.push(text(e, 'dim'));
      blocks.push(card('', '', rows, { right: btn('Clear', 'lookupclear', { ghost: true }) }));
    }
  }
  if (!connectedOf(s)) {
    blocks.push(card('', '', [{ t: 'clean', icon: 'ui:gamepad', title: 'Not in a game', text: 'Join a server to see the players around you.' }]));
    return { blocks, live: !!(L && L.loading) };
  }
  const lobby = srv._lobby();
  let players = dangerSort(lobby.players);
  if (st.filter === 'tagged') players = players.filter((p) => p.tags.length || p.flags.length);
  if (st.filter === 'threat') players.sort((a, b) => ((b.view && b.view.threatLevel) ?? -1) - ((a.view && a.view.threatLevel) ?? -1) || ((b.view && b.view.ratio) || 0) - ((a.view && a.view.ratio) || 0));
  const label = (players.find((p) => p.view) || {}).view?.ratioLabel || 'FKDR';
  const where = lobby.locraw ? `${prettyLoc(lobby.locraw)}${lobby.locraw.server ? ` · ${lobby.locraw.server}` : ''}` : '';
  const table = {
    t: 'table',
    cols: [{ label: 'Level', w: 0.1 }, { label: 'Player', w: 0.36 }, { label, w: 0.1, right: true }, { label: 'WLR', w: 0.1, right: true }, { label: 'WS', w: 0.08, right: true }, { label: 'Threat', w: 0.16 }, { label: 'Ping', w: 0.1, right: true }],
    empty: st.filter === 'tagged' ? 'Nobody here is tagged or flagged.' : 'Nobody in the tab list yet.',
    rows: players.map((p) => {
      const v = p.view;
      return {
        act: `lookup|${p.name}`,
        tone: p.self ? 'me' : isHot(p) ? 'hot' : v && v.threatLevel === 3 ? 'strong' : '',
        cells: [
          v ? v.level : p.nicked ? '§8nicked' : '§8…',
          { text: `${v && v.rank ? `${v.rank} ` : ''}${rankName(v, p.name)}`, icons: iconsOf(p), note: [p.self ? 'you' : null, notesOf(p)].filter(Boolean).join(' · ') },
          v ? strip(v.ratioText) : '—',
          v && v.wlrText ? strip(v.wlrText) : '—',
          v && v.ws !== null && v.ws !== undefined ? String(v.ws) : '—',
          p.self || p.party ? { text: p.self ? '§8you' : '§8party' } : { meter: v ? v.threatLevel : null },
          p.ping ? `${p.ping}ms` : '—',
        ],
      };
    }),
  };
  blocks.push(card(`${lobby.players.length} players`, `${where ? `${where} · ` : ''}click a name for details`, [table], {
    right: { t: 'seg', items: [['all', 'Everyone'], ['tagged', 'Tagged'], ['threat', 'Highest threat']].map(([v, l]) => ({ label: l, on: st.filter === v, act: `filter|${v}` })) },
  }));
  return { blocks, live: true };
}

function apiKeyCard(app, srv) {
  const c = srv._config();
  const st = srv._state().api.status;
  return card('Hypixel API key', 'Needed for player stats. Free from the Hypixel Developer Dashboard (developer.hypixel.net); development keys last 3 days.', [
    c.hypixel.apiKeyFromEnv ? text('Using the key from the SNULLY_HYPIXEL_KEY environment variable.') : null,
    { t: 'form', fields: [{ id: 'key', value: '', placeholder: c.hypixel.apiKeySet ? `${c.hypixel.apiKey}  ·  paste a new key (Ctrl+V)` : 'Paste your key (Ctrl+V)', max: 36, secret: true }], buttons: [btn('Save and check', 'apikey', { primary: true })] },
  ], { right: { t: 'pill', text: { ok: 'Working', missing: 'Not set', invalid: 'Expired or rejected', 'rate-limited': 'Rate limited' }[st] || st, on: st === 'ok' } });
}

function pageSettings(app, srv) {
  const plugins = srv._plugins();
  const cfg = app.config;
  const blocks = [section('Features')];
  const feats = [];
  for (const f of FEATURES) {
    const p = plugins.find((x) => x.name === f.plugin);
    if (!p) continue;
    const on = p.enabled && (!f.key || !!getPath(p.config, f.key));
    feats.push({ t: 'setting', icon: `ui:${PLUGIN_ICONS[f.plugin] || 'grid'}`, title: f.label, desc: f.desc, control: sw(on, `feature|${f.plugin}|${f.key || ''}`), link: `nav|settings/plugin/${f.plugin}` });
  }
  blocks.push(card('', '', feats));
  blocks.push(section('Account'), apiKeyCard(app, srv));
  blocks.push(section('In game'), card('Overlay and notifications', 'The lineup over the game, widgets, and Snully notifications instead of chat lines.', [
    setting('Show the lobby overlay', 'The lineup of the players in your game.', sw(cfg.get('hud.enabled') !== false, 'set|hud|hud.enabled|flip')),
    setting('Notifications instead of chat', 'Alerts appear in a corner of the game instead of in chat.', sw(cfg.get('notifications.toasts') !== false, 'set|hud|notifications.toasts|flip')),
    { t: 'link', icon: 'ui:eye', title: 'Overlay and widgets', desc: 'Move and resize, when it shows, widgets, notifications and keys.', act: 'nav|settings/hud' },
    setting('On start', 'How Snully.exe starts next time.', { t: 'seg', items: [['ask', 'Ask me'], ['internal', 'Internal'], ['external', 'External']].map(([v, l]) => ({ label: l, on: (cfg.get('mode') || 'ask') === v, act: `cfg|mode|${enc(v)}` })) }),
  ]));
  blocks.push(section('More settings'), card('', '', Object.entries(SUBPAGES).map(([key, p]) => ({ t: 'link', icon: `ui:${p.icon}`, title: p.title, desc: p.sub, act: `nav|settings/${key}` }))));
  return { blocks };
}

function pageGeneral(app, srv) {
  const c = srv._config();
  const blocks = [apiKeyCard(app, srv)];
  const sess = app.session;
  const direct = !!(sess && sess.direct);
  const rows = Object.entries(c.servers || {}).map(([name, s]) => {
    const current = c.target.host === s.host && c.target.port === s.port;
    return { cells: [current ? `§f${name} §8· current` : name, `${s.host}:${s.port}`], actions: current || direct ? [] : [btn(sess ? 'Switch' : 'Use', `server|${name}`)] };
  });
  blocks.push(card('Servers', direct ? 'You joined straight from the game, so Snully is not between you and the server. These are for the proxy.' : 'Where the proxy connects. Switching happens in place.', [
    { t: 'table', cols: [{ label: 'Name', w: 0.4 }, { label: 'Address', w: 0.6 }], rows, empty: 'No saved servers.' },
  ]));
  blocks.push(card('Snully', '', [
    ...schemaRows('core', CORE_SCHEMA[1], (k) => app.config.get(k)),
    setting('Local proxy port', `Minecraft connects to localhost${c.proxy.port !== 25565 ? `:${c.proxy.port}` : ''} for the proxy. Change it in the Snully window.`, { t: 'value', text: String(c.proxy.port) }),
    setting('Open the Snully window when Snully starts', '', sw(c.window ? c.window.openOnStart !== false : true, 'cfgflip|window.openOnStart')),
  ]));
  return { blocks };
}

function pageTags(app, srv) {
  const c = srv._config();
  const t = srv._state().tags || {};
  const pill = (st, extra) => ({ t: 'pill', text: extra || { ok: 'Working', 'no-auth': 'No key', invalid: 'Key rejected', 'rate-limited': 'Rate limited' }[st] || st, on: st === 'ok' });
  const keyForm = (source) => {
    const conf = c.tags[source];
    return { t: 'form', fields: [{ id: 'key', value: '', placeholder: conf.apiKeySet ? `${conf.apiKey} · replace (Ctrl+V)` : 'API key (optional, Ctrl+V)', max: 80, secret: true }],
      buttons: [btn('Save', `tagkey|${source}`), conf.apiKeySet ? btn('Remove', `tagkeyrm|${source}`, { ghost: true }) : null].filter(Boolean) };
  };
  const urchinOn = c.tags.urchin.enabled;
  const seraphOn = c.tags.seraph.enabled;
  const xadiaOn = c.tags.xadia.enabled;
  const linkForm = (src) => {
    const conf = c.tags[src.id];
    return { t: 'form', fields: [{ id: 'link', value: '', placeholder: conf.urlSet ? `${conf.url} · replace (Ctrl+V)` : 'Cubelify link (Ctrl+V)', max: 600, secret: true }],
      buttons: [btn('Save', `taglink|${src.id}`), conf.urlSet ? btn('Remove', `taglinkrm|${src.id}`, { ghost: true }) : null].filter(Boolean) };
  };
  const linkCards = TAG_SOURCES.filter((x) => x.auth === 'link').map((src) => {
    const on = c.tags[src.id].enabled;
    return card(src.name, src.how, [
      setting(`Use ${src.name}`, c.tags[src.id].urlSet ? '' : 'Needs its link', sw(on, `cfgflip|tags.${src.id}.enabled`)),
      on ? setting('Status', '', pill(t[src.id], t[src.id] === 'no-auth' ? 'No link' : t[src.id] === 'invalid' ? 'Link refused' : null)) : null,
      linkForm(src),
    ], { icon: 'ui:shield' });
  });
  return {
    blocks: [
      card('Urchin', 'Community cheater and sniper tags, reviewed by Urchin staff.', [
        setting('Use Urchin', urchinOn ? '' : 'Off', sw(urchinOn, 'cfgflip|tags.urchin.enabled')),
        urchinOn ? setting('Status', '', pill(t.urchin, t.urchinAuth === 'minecraft' && t.urchin === 'ok' ? 'Signed in with your Minecraft account' : null)) : null,
        text('No key needed: Snully signs in to Urchin with your Minecraft account. A key from Urchin replaces that.'),
        keyForm('urchin'),
      ], { icon: 'ui:shield' }),
      card('Xadia', 'Cheater tags with verified and unverified reports. Get a key with /key generate from the Xadia bot in its Discord.', [
        setting('Use Xadia', c.tags.xadia.apiKeySet ? '' : 'Needs a key', sw(xadiaOn, 'cfgflip|tags.xadia.enabled')),
        xadiaOn ? setting('Status', '', pill(t.xadia)) : null,
        setting('Verified tags only', 'Hide reports Xadia has not verified.', sw(!!c.tags.xadia.verifiedOnly, 'cfgflip|tags.xadia.verifiedOnly')),
        keyForm('xadia'),
      ], { icon: 'ui:shield' }),
      ...linkCards,
      card('Seraph', 'Seraph announced in 2026 that it has shut down and erased its data.', [
        setting('Use Seraph', 'Kept so that it works again if the service returns. Needs a Seraph API key.', sw(seraphOn, 'cfgflip|tags.seraph.enabled')),
        seraphOn ? setting('Status', '', pill(t.seraph)) : null,
        keyForm('seraph'),
      ], { icon: 'ui:shield' }),
      card('Your blacklist', 'Players you tagged yourself with /snully bl, and shared lists you imported.', [
        { t: 'link', icon: 'ui:ban', title: 'Manage blacklist', desc: '', act: 'nav|settings/plugin/blacklist' },
        { t: 'link', icon: 'ui:shield', title: 'Recap and icon settings', desc: '', act: 'nav|settings/plugin/cheater-tags' },
      ]),
      callout('info', 'Tags are reports from other players and lists, not proof. Snully only shows them; it never acts on them for you.'),
    ],
  };
}

function pagePlugins(app, srv) {
  const rows = srv._plugins().map((p) => ({
    t: 'setting', icon: `ui:${PLUGIN_ICONS[p.name] || 'grid'}`, title: strip(p.displayName),
    desc: p.error ? `Off: ${strip(p.error)}` : `${strip(p.description)} · v${p.version}`,
    control: sw(p.enabled, `plugin|${p.name}|toggle`), link: `nav|settings/plugin/${p.name}`,
  }));
  return { blocks: [card('', '', rows), callout('info', 'Modules run inside Snully with access to your session. Only add modules (to ~/.snully/plugins) from people you trust.', btn('Reload from disk', 'reload'))] };
}

function pagePlugin(app, srv, name) {
  const p = srv._plugins().find((x) => x.name === name);
  if (!p) return { blocks: [card('', '', [{ t: 'clean', icon: 'ui:grid', title: 'Module not found', text: '' }])], head: { title: 'Module', sub: '' } };
  const blocks = [card('', '', [setting('Module on', p.error ? strip(p.error) : '', sw(p.enabled, `plugin|${p.name}|toggle`), `ui:${PLUGIN_ICONS[p.name] || 'grid'}`)])];
  if (!p.enabled) {
    blocks.push(card('', '', [{ t: 'clean', icon: `ui:${PLUGIN_ICONS[p.name] || 'grid'}`, title: 'This module is off', text: p.error ? strip(p.error) : 'Turn it on to change its settings.' }]));
  } else {
    if (p.status.length) blocks.push(card('', '', [{ t: 'figs', items: p.status.slice(0, 6).map((x) => ({ label: x.label, value: x.value })) }]));
    const rec = app.plugins.record(name);
    for (const sec of p.schema) blocks.push(card(strip(sec.title), strip(sec.description), schemaRows(name, sec, (k) => (rec.api ? rec.api.config.get(k) : undefined))));
    for (const panel of p.panels) {
      const rows = [{ t: 'table', cols: panel.columns.map((c) => ({ label: c, w: 1 / Math.max(1, panel.columns.length) })),
        rows: panel.rows.slice(0, 60).map((r) => ({ cells: r.cells, actions: panel.rowActions.map((a) => btn(a.label, `panel|${panel.plugin}|${panel.id}|${a.id}|${r.id}`, { ghost: true })) })),
        empty: panel.error ? `Error: ${panel.error}` : 'Nothing here yet.' }];
      if (panel.total > 60) rows.push(text(`Showing 60 of ${panel.total}.`, 'dim'));
      if (panel.form) {
        rows.push({ t: 'form', fields: panel.form.fields.map((f) => ({ id: f.key, value: '', placeholder: f.placeholder || f.label, max: 64, options: f.type === 'select' ? f.options || [] : undefined })),
          buttons: [btn(panel.form.submitLabel || 'Add', `panel|${panel.plugin}|${panel.id}|submit|`, { primary: true }), ...(panel.form.extraActions || []).map((x) => btn(x.label, `panel|${panel.plugin}|${panel.id}|${x.id}|`))] });
      }
      blocks.push(card(strip(panel.title), strip(panel.description), rows));
    }
  }
  return { blocks, head: { title: strip(p.displayName), sub: strip(p.description) } };
}

function pageHud(app) {
  const cfg = app.config;
  const blocks = [card('Move and resize', 'Opens the layout editor: drag anything, scroll over it to resize, right-click to put it back.', [
    { t: 'setting', icon: 'ui:grid', title: 'Layout editor', desc: 'Esc or Done when finished.', control: btn('Move and resize', 'local:edit', { primary: true }) },
  ])];
  for (const sec of HUD_SCHEMA) {
    const rows = schemaRows('hud', sec, (k) => cfg.get(k));
    // Moved with the editor: no corner is picked.
    if (cfg.get('hud.widgets.lineup.x') != null) for (const r of rows) if (r.title === 'Corner' && r.control) for (const it of r.control.items) it.on = false;
    if (sec.title === 'Notifications') {
      const t = cfg.get('notifications.toast') || {};
      const at = `${(t.y ?? 0) > 0.5 ? 'bottom' : 'top'}-${(t.x ?? 1) < 0.5 ? 'left' : 'right'}`;
      rows.splice(1, 0, setting('Corner', 'Or drag them anywhere with Move and resize.', { t: 'seg', items: CORNERS.map((c) => ({ label: c.label, on: c.value === at, act: `toastpos|${c.value}` })) }));
    }
    blocks.push(card(sec.title, sec.sub || '', rows));
  }
  return { blocks };
}

/** Share settings: copy a code (the game has no clipboard of its own, so Snully copies and pastes). */
function pageShare(app) {
  const st = ui(app).share;
  const blocks = [card('Share your settings', 'A code to paste to a friend: your overlay and widget layout, keys, notifications, plugins and shortcuts. Never your API keys, servers, sign-in or dodge list.', [
    setting('Copy share code', 'Copied to your clipboard. Paste it in Discord or anywhere.', btn('Copy', 'sharecopy', { primary: true }), 'ui:copy'),
    setting('Save as a file', 'snully-settings.json in your Downloads folder.', btn('Save', 'sharefile'), 'ui:logs'),
  ])];
  if (!st) {
    blocks.push(card("Use someone's settings", 'Copy their code first, then paste it here. You see every change before anything is saved.', [
      setting('Paste share code', 'Reads the code from your clipboard.', btn('Paste', 'sharepaste', { primary: true }), 'ui:plus'),
    ]));
  } else {
    const p = st.plan;
    const parts = Object.values(p.parts).filter((x) => x.changes.length);
    const from = p.name ? `"${p.name}"` : 'These settings';
    const rows = [];
    if (!parts.length) rows.push(text(`${from} are the same as yours. Nothing to change.`));
    for (const part of parts) {
      rows.push(setting(part.label, `${part.changes.length} change${part.changes.length === 1 ? '' : 's'}: ${part.changes.slice(0, 3).map((c) => `${strip(c.label)} → ${c.to}`).join(', ')}${part.changes.length > 3 ? ', …' : ''}`,
        sw(!st.off.includes(part.id), `sharepart|${part.id}`)));
    }
    if (p.skipped.length) rows.push(text(`${p.skipped.length} left out (not installed here, or not something a share can change).`));
    const chosen = parts.filter((x) => !st.off.includes(x.id)).reduce((n, x) => n + x.changes.length, 0);
    rows.push(setting(chosen ? `Import ${chosen} change${chosen === 1 ? '' : 's'}` : 'Nothing picked', 'Your current settings are saved first, so you can undo this.',
      chosen ? btn('Import', 'shareimport', { primary: true }) : null));
    rows.push(setting('Cancel', '', btn('Cancel', 'shareclear')));
    blocks.push(card(`${from}: ${p.total} change${p.total === 1 ? '' : 's'}`, 'Turn off any part you do not want.', rows));
  }
  if (settingsShare.canUndo()) {
    blocks.push(card('', '', [setting('Undo the last import', 'Puts back the settings you had before.', btn('Undo', 'shareundo'))]));
  }
  return { blocks };
}

function pageNotifications(app) {
  const c = app.config.get('notifications');
  const channels = [['chat', 'Chat'], ['title', 'Title'], ['actionbar', 'Action bar'], ['sound', 'Sound']];
  const toasts = c.toasts !== false;
  return {
    blocks: [
      card('Snully notifications', '', [setting('Instead of chat', 'In Internal mode, alerts set to Chat appear in a corner of the game instead.', sw(toasts, 'cfgflip|notifications.toasts'))]),
      card('Where alerts appear', 'Each module sends its alerts in one of these categories.', [{
        t: 'matrix', cols: channels.map(([ch, l]) => (ch === 'chat' && toasts ? 'Corner' : l)),
        rows: Object.entries(c.categories).map(([cat, v]) => ({ title: (CATEGORIES[cat] || [cat])[0], desc: (CATEGORIES[cat] || [null, ''])[1], cells: channels.map(([ch]) => ({ on: !!v[ch], act: `notif|${cat}|${ch}` })) })),
      }]),
      card('', '', [setting('Alert sound', 'Played for categories with Sound turned on.', { t: 'cycle', text: { 'note.pling': 'Pling', 'random.orb': 'Orb', 'note.harp': 'Harp', 'random.successful_hit': 'Ding', 'mob.endermen.portal': 'Warp' }[c.sound] || c.sound, act: 'sound' })]),
    ],
  };
}

function pageShortcuts(app) {
  const aliases = app.config.get('aliases') || {};
  return {
    blocks: [
      callout('info', 'Minecraft never tells a server which keys you press. Create short commands here and bind them with your client\'s keybind or macro feature.'),
      card('Shortcuts', 'Typing the shortcut runs the command; anything after it is passed along (/st Notch → /snully stats Notch).', [
        { t: 'table', cols: [{ label: 'Shortcut', w: 0.35 }, { label: 'Runs', w: 0.65 }], rows: Object.entries(aliases).map(([k, v]) => ({ cells: [k, v], actions: [btn('Remove', `aliasrm|${k}`, { ghost: true })] })), empty: 'No shortcuts yet.' },
        { t: 'form', fields: [{ id: 'k', value: '', placeholder: '/st', max: 24 }, { id: 'v', value: '', placeholder: '/snully stats', max: 100 }], buttons: [btn('Add shortcut', 'alias', { primary: true, icon: 'plus' })] },
      ]),
    ],
  };
}

function pagePerformance(app, srv) {
  const st = srv._state();
  return {
    blocks: [
      { t: 'tiles', items: [
        { n: `${st.memoryMb} MB`, label: 'Memory', icon: 'ui:cpu' },
        { n: st.session.stats ? fmtNum(st.session.stats.modified) : '—', label: 'Packets rewritten', icon: 'ui:activity' },
        { n: fmtNum(st.api.cached), label: 'Cached players', icon: 'ui:chart' },
      ] },
      card('Hypixel API', 'Your key allows a limited number of requests. Caching keeps Snully well under it.', schemaRows('core', CORE_SCHEMA[1], (k) => app.config.get(k))),
      card('Tab list and logging', '', [...schemaRows('core', CORE_SCHEMA[2], (k) => app.config.get(k)), ...schemaRows('core', { settings: [CORE_SCHEMA[3].settings[0]] }, (k) => app.config.get(k))]),
    ],
    live: true,
  };
}

function pageLogs(app) {
  const entries = app.log.root.recent.slice(-80).reverse();
  return {
    blocks: [card('', '', [{ t: 'table', mono: true, cols: [{ label: 'Time', w: 0.1 }, { label: 'Level', w: 0.08 }, { label: 'Where', w: 0.14 }, { label: 'Message', w: 0.68 }],
      rows: entries.map((e) => ({ tone: e.level === 'error' || e.level === 'warn' ? 'hot' : '', cells: [new Date(e.time).toTimeString().slice(0, 8), e.level.toUpperCase(), e.scope, strip(e.msg)] })), empty: 'No log entries yet.' }])],
    live: true,
  };
}

function pageAbout(app, srv) {
  const s = srv._state();
  const plugins = srv._plugins();
  return {
    blocks: [
      { t: 'lede', title: 'Snully', sub: `Version ${s.version} · a lightweight Minecraft 1.8.9 companion for Hypixel.`, actions: [] },
      card('', '', [
        setting('Mode', '', { t: 'value', text: app.mode === 'internal' ? 'Internal' : 'External' }),
        setting('Uptime', '', { t: 'value', text: fmtDuration(s.uptime) }),
        setting('Data folder', '', { t: 'value', text: '~/.snully' }),
        setting('Modules', '', { t: 'value', text: `${plugins.filter((p) => p.enabled).length} of ${plugins.length} on` }),
        setting('In game', '', { t: 'value', text: '/snully help · Right Shift' }),
      ]),
      card('Fair play', '', [text('Snully only shows information. It never moves, attacks, clicks or uses items for you, does not change combat or movement packets, and does not let modules do so. Behaviour alerts and tags are observations and reports, never proof that someone cheats.')], { icon: 'ui:shield' }),
    ],
  };
}

/** Old page names and plugin names still work. */
function normalize(app, route) {
  let r = String(route || '').replace(/^\/+/, '');
  if (!r || r === 'dashboard' || r === 'overlay') return 'home';
  if (r === 'lobby' || r === 'lookup') return 'players';
  if (SUBPAGES[r]) return `settings/${r}`;
  if (r.startsWith('plugin/')) r = `settings/${r}`;
  if (!r.includes('/') && !PAGES[r] && app.plugins.record(r)) return `settings/plugin/${r}`;
  const [top, ...rest] = r.split('/');
  if (!PAGES[top]) return 'home';
  if (top === 'settings' && rest.length) {
    const sub = rest.join('/');
    if (!SUBPAGES[sub] && !(sub.startsWith('plugin/') && app.plugins.record(sub.slice(7)))) return 'settings';
  }
  return r;
}

/** What the menu shows at a route. */
function view(app, srv, route) {
  route = normalize(app, route);
  const [top, ...restParts] = route.split('/');
  const rest = restParts.join('/');
  let page;
  if (top === 'home') page = pageHome(app, srv);
  else if (top === 'players') page = pagePlayers(app, srv);
  else if (!rest) page = pageSettings(app, srv);
  else if (rest === 'general') page = pageGeneral(app, srv);
  else if (rest === 'tags') page = pageTags(app, srv);
  else if (rest === 'plugins') page = pagePlugins(app, srv);
  else if (rest.startsWith('plugin/')) page = pagePlugin(app, srv, rest.slice(7));
  else if (rest === 'hud') page = pageHud(app, srv);
  else if (rest === 'notifications') page = pageNotifications(app, srv);
  else if (rest === 'shortcuts') page = pageShortcuts(app, srv);
  else if (rest === 'share') page = pageShare(app);
  else if (rest === 'performance') page = pagePerformance(app, srv);
  else if (rest === 'logs') page = pageLogs(app, srv);
  else page = pageAbout(app, srv);

  const s = srv._state();
  const connected = connectedOf(s);
  let lobby = null;
  try { lobby = srv._lobby(); } catch { /* not in game */ }
  const flagged = lobby && lobby.summary ? lobby.summary.tagged + lobby.summary.flagged : 0;
  let head = page.head || null;
  if (!head && top === 'settings' && rest && SUBPAGES[rest]) head = { title: SUBPAGES[rest].title, sub: SUBPAGES[rest].sub };
  return {
    route,
    tabs: Object.entries(PAGES).map(([id, label]) => ({ id, label, on: top === id, count: id === 'players' && flagged ? flagged : 0 })),
    status: { on: connected, text: connected ? s.session.username : 'Not in game' },
    back: top === 'settings' && rest ? { label: 'Back', act: `nav|${rest.startsWith('plugin/') ? 'settings/plugins' : 'settings'}` } : null,
    head,
    blocks: page.blocks.filter(Boolean),
    live: !!page.live,
    toast: page.toast || null,
  };
}

/** Next or previous value of a schema setting. */
function stepValue(s, value, { back, shift }) {
  if (s.type === 'toggle') return !value;
  if (s.type === 'select') {
    const opts = s.options || [];
    if (!opts.length) return value;
    const idx = Math.max(0, opts.findIndex((o) => String(optionValue(o)) === String(value)));
    return optionValue(opts[(idx + (back ? opts.length - 1 : 1)) % opts.length]);
  }
  if (s.type === 'number') {
    const step = (s.step || 1) * (shift ? 10 : 1) * (back ? -1 : 1);
    const n = Math.min(s.max ?? Infinity, Math.max(s.min ?? -Infinity, Number(value) + step));
    return Math.round(n * 100) / 100;
  }
  return value;
}

/**
 * A click. Returns the page to show next.
 *   nav|route · set|page|key|flip/cycle/step · setv|page|key|json · setm|page|key|json · sett|page|key (values.v)
 *   cfg|key|json · cfgflip|key · feature|plugin|key · plugin|name|toggle · notif|cat|channel · sound
 *   filter|v · lookup|name · lookupf (values.name) · lookupclear · apikey (values.key) · tagkey|src · tagkeyrm|src · taglink|src (values.link) · taglinkrm|src
 *   server|name · reconnect · reload · alias (values.k, values.v) · aliasrm|k · panel|plugin|id|action|rowId (values)
 */
async function act(app, srv, body) {
  let route = normalize(app, body.route);
  const a = String(body.act || '');
  const [verb, ...args] = a.split('|');
  const opts = { back: !!body.back, shift: !!body.shift };
  const values = body.values && typeof body.values === 'object' ? body.values : {};
  let toast = null;
  const patch = (key, value) => srv._route('PATCH', ['config'], { key, value });
  const ok = (msg) => { toast = { text: msg }; };
  const fail = (msg) => { toast = { text: msg, error: true }; };
  try {
    switch (verb) {
      case 'nav': route = normalize(app, args.join('|')); break;
      case 'set': case 'setv': case 'setm': case 'sett': {
        const [pageId, key] = args;
        const pg = pageOf(app, pageId);
        const s = pg && findSetting(pg.schema, key);
        if (!s) throw new Error('Unknown setting');
        const cur = pg.get(key);
        let next;
        if (verb === 'set') next = stepValue(s, cur, opts);
        else if (verb === 'setv') next = JSON.parse(args.slice(2).join('|'));
        else if (verb === 'setm') {
          const v = JSON.parse(args.slice(2).join('|'));
          const set = new Set(Array.isArray(cur) ? cur : []);
          if (set.has(v)) set.delete(v); else set.add(v);
          next = (s.options || []).map(optionValue).filter((x) => set.has(x));
        } else next = String(values.v ?? '');
        pg.set(key, next);
        if (verb === 'sett') ok('Saved');
        break;
      }
      case 'cfg': await patch(args[0], JSON.parse(args.slice(1).join('|'))); break;
      case 'cfgflip': await patch(args[0], !app.config.get(args[0])); break;
      case 'feature': {
        const [name, key] = args;
        const on = app.plugins.isEnabled(name);
        const rec = app.plugins.record(name);
        const cur = on && (!key || !!(rec.api && rec.api.config.get(key)));
        if (!cur && !on) await srv._route('POST', ['plugins', name, 'enable'], {});
        if (key) await srv._route('PATCH', ['plugins', name], { key, value: !cur });
        else if (cur) await srv._route('POST', ['plugins', name, 'disable'], {});
        break;
      }
      case 'plugin': await srv._route('POST', ['plugins', args[0], app.plugins.isEnabled(args[0]) ? 'disable' : 'enable'], {}); break;
      case 'notif': {
        const cats = structuredClone(app.config.get('notifications.categories'));
        if (!cats[args[0]]) throw new Error('Unknown category');
        cats[args[0]][args[1]] = !cats[args[0]][args[1]];
        await patch('notifications.categories', cats);
        break;
      }
      case 'sound': {
        const list = ['note.pling', 'random.orb', 'note.harp', 'random.successful_hit', 'mob.endermen.portal'];
        const i = list.indexOf(app.config.get('notifications.sound'));
        const next = list[(Math.max(0, i) + (opts.back ? list.length - 1 : 1)) % list.length];
        await patch('notifications.sound', next);
        if (app.session) app.session.sound(next, { pitch: 1.4 });
        break;
      }
      case 'filter': ui(app).filter = ['all', 'tagged', 'threat'].includes(args[0]) ? args[0] : 'all'; break;
      case 'lookup': case 'lookupf': {
        const name = String(verb === 'lookup' ? args[0] : values.name || '').trim();
        if (!name) break;
        route = 'players';
        const st = ui(app);
        st.lookup = { name, loading: true };
        try { st.lookup = { name, result: await srv._lookup(name) }; } catch (err) { st.lookup = { name, error: err.message }; }
        break;
      }
      case 'lookupclear': ui(app).lookup = null; break;
      case 'apikey': {
        const v = String(values.key || '').trim();
        if (!v) { fail('Paste your key first (Ctrl+V).'); break; }
        await patch('hypixel.apiKey', v);
        const r = await srv._route('POST', ['hypixel', 'verify'], {});
        if (r && r.ok) ok('Your key works. Stats are on.'); else fail((r && r.error) || 'Hypixel rejected the key.');
        break;
      }
      case 'tagkey': {
        const v = String(values.key || '').trim();
        if (!v) { fail('Paste a key first (Ctrl+V).'); break; }
        await patch(`tags.${args[0]}.apiKey`, v);
        if (args[0] === 'xadia') await patch('tags.xadia.enabled', true);
        ok('Key saved');
        break;
      }
      case 'taglink': {
        const v = String(values.link || '').trim();
        if (!v) { fail('Paste the link first (Ctrl+V).'); break; }
        await patch(`tags.${args[0]}.url`, v); await patch(`tags.${args[0]}.enabled`, true);
        app.cheaterTags.clearCache(); ok('Link saved');
        break;
      }
      case 'taglinkrm': await patch(`tags.${args[0]}.url`, ''); await patch(`tags.${args[0]}.enabled`, false); ok('Link removed'); break;
      case 'tagkeyrm': await patch(`tags.${args[0]}.apiKey`, ''); ok('Key removed'); break;
      case 'server': {
        const s = (app.config.get('servers') || {})[args[0]];
        if (!s) throw new Error('Unknown server');
        if (app.session && !app.session.direct) await srv._route('POST', ['session', 'switch'], s);
        else await patch('target', s);
        ok(app.session ? `Switching to ${args[0]}…` : `${args[0]} is now the target`);
        break;
      }
      case 'reconnect': await srv._route('POST', ['session', 'reconnect'], {}); ok('Reconnecting…'); break;
      case 'reload': await srv._route('POST', ['plugins', 'reload'], {}); ok('Modules reloaded'); break;
      case 'alias': {
        let k = String(values.k || '').trim(); let v = String(values.v || '').trim();
        if (!k || !v) { fail('Enter a shortcut and a command.'); break; }
        if (!k.startsWith('/')) k = `/${k}`;
        if (!v.startsWith('/')) v = `/${v}`;
        app.config.set('aliases', { ...(app.config.get('aliases') || {}), [k.toLowerCase()]: v });
        ok('Shortcut saved');
        break;
      }
      case 'aliasrm': {
        const next = { ...(app.config.get('aliases') || {}) };
        delete next[args[0]];
        app.config.set('aliases', next);
        break;
      }
      case 'key': {
        // A keybind: values.v is the key pressed; right-click (back) clears it.
        const [pageId, key] = args;
        const pg = pageOf(app, pageId);
        const s = pg && findSetting(pg.schema, key);
        if (!s || s.type !== 'key') throw new Error('Unknown setting');
        pg.set(key, opts.back ? 0 : Number(values.v));
        ok(opts.back ? `${strip(s.label)}: none` : `${strip(s.label)}: ${keyName(values.v)}`);
        break;
      }
      case 'toastpos': {
        const [v, h] = String(args[0] || '').split('-');
        app.config.set('notifications.toast.x', h === 'left' ? 0 : 1);
        app.config.set('notifications.toast.y', v === 'bottom' ? 1 : 0);
        break;
      }
      // The layout editor: hudpos|id (values.x, values.y: 0..1) · hudscale|id (values.v) · hudreset|id
      case 'hudpos': {
        const k = layoutKeys(args[0]);
        app.config.set(k.x, clamp01(values.x));
        app.config.set(k.y, clamp01(values.y));
        break;
      }
      case 'hudscale': {
        const k = layoutKeys(args[0]);
        app.config.set(k.scale, Math.round(Math.min(2.5, Math.max(0.5, Number(values.v) || 1)) * 10) / 10);
        break;
      }
      case 'hudreset': {
        const k = layoutKeys(args[0]);
        for (const p of ['x', 'y', 'scale']) app.config.set(k[p], k.reset[p]);
        ok('Put back');
        break;
      }
      // Share settings (see pageShare)
      case 'sharecopy': {
        settingsShare.copyToClipboard(settingsShare.encode(settingsShare.collect(app)));
        ok('Share code copied');
        break;
      }
      case 'sharefile': {
        const file = settingsShare.saveFile(app);
        ok(`Saved ${require('path').basename(file)} in Downloads`);
        break;
      }
      case 'sharepaste': {
        const input = settingsShare.readClipboard();
        const plan = settingsShare.plan(app, settingsShare.decode(input));
        ui(app).share = { input, plan, off: [] };
        break;
      }
      case 'sharepart': {
        const st = ui(app).share;
        if (st) st.off = st.off.includes(args[0]) ? st.off.filter((x) => x !== args[0]) : [...st.off, args[0]];
        break;
      }
      case 'shareimport': {
        const st = ui(app).share;
        if (!st) throw new Error('Paste a share code first');
        const parts = Object.keys(settingsShare.PARTS).filter((id) => !st.off.includes(id));
        const r = settingsShare.apply(app, settingsShare.decode(st.input), { parts });
        ui(app).share = null;
        if (r.failed.length) fail(`Imported ${r.applied}; ${r.failed.length} could not be changed`); else ok(`Imported ${r.applied} change${r.applied === 1 ? '' : 's'}`);
        break;
      }
      case 'shareclear': ui(app).share = null; break;
      case 'shareundo': {
        settingsShare.undo(app);
        ok('Your previous settings are back');
        break;
      }
      case 'panel': {
        const [plugin, id, action, rowId] = args;
        const r = await srv._route('POST', ['panels', plugin, id], { action, rowId: rowId || null, values });
        ok((r && r.result) || 'Done');
        break;
      }
      case '': break;
      default: throw new Error(`Unknown action "${verb}"`);
    }
  } catch (err) {
    fail(err.userMessage || err.message);
  }
  const page = view(app, srv, route);
  page.toast = toast;
  return page;
}

/** The line icons the menu uses, as 24×24 SVG paths. */
function icons() { return ICONS; }

/** Change an overlay / widget / notification setting, checked like the in-game menu does (used by the window). */
function setHud(app, key, value) { pageOf(app, 'hud').set(key, value); }

/** Put every widget, the overlay and the notifications back where they start. */
function resetLayout(app) {
  for (const id of ['lineup', 'toasts', ...Object.keys(WIDGETS)]) {
    const k = layoutKeys(id);
    for (const p of ['x', 'y', 'scale']) app.config.set(k[p], k.reset[p]);
  }
}

module.exports = { view, act, icons, normalize, HUD_SCHEMA, setHud, resetLayout, CORNERS };
