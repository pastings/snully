'use strict';
// The in-game HUD's layout and widgets, as sent to the game (Internal mode).
// Widgets Snully knows about (session, location, party) carry their lines; the game fills
// its own (fps, cps, clock) since only it knows them.

const WIDGETS = {
  session: { title: 'Session', desc: 'Your BedWars games, wins, finals and beds since Snully started.' },
  location: { title: 'Location', desc: 'The game, mode, map and server you are on.' },
  party: { title: 'Party', desc: 'Who is in your party.' },
  fps: { title: 'FPS', desc: 'Frames per second.', local: true },
  cps: { title: 'CPS', desc: 'Your clicks per second (left and right).', local: true },
  clock: { title: 'Clock', desc: 'The time on your computer.', local: true },
};

const fmtDuration = (ms) => {
  const m = Math.floor(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

function lines(app, id, where) {
  if (id === 'session') {
    const bw = app.plugins.exports('bedwars');
    const t = bw && bw.session ? bw.session() : null;
    if (!t) return [['', 'Turn on the BedWars module']];
    return [
      ['Games', `${t.games}`], ['Wins', `${t.wins}`], ['Losses', `${t.losses}`],
      ['Finals', `${t.finals}`], ['Beds', `${t.beds}`], ['Kills', `${t.kills}`],
      ['Played', fmtDuration(Date.now() - t.startedAt)],
    ];
  }
  if (id === 'location') {
    const l = app.locraw && app.locraw.current;
    if (!l) return [['', 'Not on Hypixel yet']];
    return [['Game', where.game || '—'], ['Mode', where.mode || (l.lobbyname ? 'Lobby' : '—')], l.map ? ['Map', l.map] : null, ['Server', l.server || '—']].filter(Boolean);
  }
  if (id === 'party') {
    const p = app.plugins.exports('party');
    const s = p && p.get ? p.get() : null;
    if (!s) return [['', 'Turn on the Party module']];
    if (!s.inParty) return [['', 'Not in a party']];
    return s.members.slice(0, 8).map((m) => ['', m === s.leader ? `${m} §8leader` : m]);
  }
  return [];
}

/** Layout and widgets for the agent state. `where` = { game, mode } of the current location. */
function hudState(app, where = {}) {
  const c = app.config;
  const hud = c.get('hud') || {};
  const w = hud.widgets || {};
  const bw = app.plugins.exports('bedwars');
  const phase = bw && bw.state ? bw.state().phase : 'none';
  const widgets = [];
  for (const [id, meta] of Object.entries(WIDGETS)) {
    const cfg = w[id] || {};
    if (!cfg.enabled) continue;
    widgets.push({ id, title: meta.title, local: !!meta.local, x: cfg.x ?? 0, y: cfg.y ?? 0, scale: cfg.scale ?? 1, lines: meta.local ? [] : lines(app, id, where) });
  }
  const t = c.get('notifications.toast') || {};
  return {
    hud: {
      show: hud.show || 'always', showKey: hud.showKey ?? 15, playing: phase === 'game',
      opacity: hud.opacity ?? 0.78, level: hud.level !== false, bars: hud.bars !== false, icons: hud.icons !== false, header: hud.header !== false,
      x: w.lineup && w.lineup.x != null ? w.lineup.x : null, y: w.lineup && w.lineup.y != null ? w.lineup.y : null,
      widgetOpacity: hud.widgetOpacity ?? 0.65,
    },
    widgets,
    toast: { x: t.x ?? 1, y: t.y ?? 0, scale: t.scale ?? 1, max: t.max ?? 4, bar: t.bar !== false },
  };
}

module.exports = { WIDGETS, hudState };
