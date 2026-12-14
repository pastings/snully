'use strict';
// Anticheat — flags other players whose movement or combat a vanilla 1.8 client can't produce.
//
// Starfish-style: each check builds a violation level (VL) from repeated evidence and alerts at a
// threshold with one chat line:
//
//   S » AC Snury flagged AutoBlock (VL 6) [WDR]
//
// It only reads what Hypixel already sends your client (positions, rotations, swings, sneak and
// "using item" flags, held items, block updates). It never acts on anyone by itself; [WDR] only
// types the report command for you. Lag can cause false flags, so a flag is evidence, not proof.

const SWORDS = new Set([267, 268, 272, 276, 283]);
const SNEAK = 0x02;
const USE = 0x10; // metadata index 0, bit 4: eating / drinking / blocking / drawing a bow
const EVAL_MS = 250; // movement checks are scored at most 4 times a second per player

const CHECKS = {
  autoblock: {
    label: 'AutoBlock', threshold: 6, decayMs: 4000, on: true,
    explain: 'Hit with their sword while blocking, and was still blocking right after. A vanilla 1.8 client has to stop blocking to attack.',
  },
  noslow: {
    label: 'NoSlow', threshold: 6, decayMs: 3000, on: true,
    explain: 'Moved at sprinting speed while blocking, eating or drawing a bow. Using an item slows a vanilla player to about a fifth of walking speed.',
  },
  eagle: {
    label: 'Eagle', threshold: 8, decayMs: 2000, on: true,
    explain: 'Bridged diagonally while looking down, crouching on and off faster than a person can (Eagle / diagonal shift-scaffold).',
  },
  scaffold: {
    label: 'Scaffold', threshold: 8, decayMs: 2000, on: false,
    explain: 'Placed blocks under themselves while moving faster than walking speed without crouching. Off by default: skilled bridging techniques can trip it.',
  },
  tower: {
    label: 'Tower', threshold: 4, decayMs: 6000, on: true,
    explain: 'Climbed while placing blocks under themselves faster than jump-towering allows (about 2 blocks a second without Jump Boost).',
  },
};

const deg = (b) => ((b ?? 0) * 360) / 256; // 1.8 sends angles as bytes

module.exports = {
  meta: {
    name: 'behavior',
    displayName: 'Anticheat',
    version: '2.0.0',
    author: 'Snully',
    description: 'Flags AutoBlock, NoSlow, Eagle, Scaffold and Tower from what Hypixel shows your client. Alerts only; it never acts on anyone.',
    snully: '>=1.0.0',
    permissions: [],
    optionalDependencies: { party: '>=1.0.0' },
  },

  config: [
    {
      title: 'Checks',
      description: 'Each check alerts when its violation level (VL) reaches the number you set.',
      settings: Object.entries(CHECKS).flatMap(([id, c]) => [
        { key: `checks.${id}.enabled`, type: 'toggle', label: c.label, description: c.explain, default: c.on },
        { key: `checks.${id}.threshold`, type: 'number', label: `${c.label}: alert at VL`, default: c.threshold, min: 2, max: 50 },
      ]),
    },
    {
      title: 'Alerts',
      settings: [
        { key: 'cooldownSec', type: 'number', label: 'Seconds between alerts for the same player and check', default: 30, min: 2, max: 600 },
        { key: 'onlyInGames', type: 'toggle', label: 'Only during games (not in lobbies)', default: true },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE } = api.text;
    const trackers = new Map(); // entityId -> tracker
    /** player name -> { vl: {check: total}, flags: {check: n}, last } for this Snully session */
    const flagged = new Map();
    const lastAlert = new Map(); // `${name}|${check}` -> time
    const blockPlaces = []; // { x, y, z, at }

    const cfg = (k) => api.config.get(k);
    const enabled = (check) => cfg(`checks.${check}.enabled`);

    function active() {
      if (!cfg('onlyInGames')) return true;
      const loc = api.session.locraw();
      return !!(loc && loc.mode && loc.mode !== 'lobby');
    }

    function tracker(e) {
      let t = trackers.get(e.entityId);
      if (!t) {
        t = { score: {}, scoredAt: {}, evalAt: {}, usingSince: 0, sneaking: false, sneaks: [], swingAt: 0, hurtAt: 0, moves: [], abHits: [], climb: null };
        trackers.set(e.entityId, t);
      }
      return t;
    }

    /** Throttle movement checks so the score grows with time, not with packet rate. */
    function due(t, check, time) {
      if (time - (t.evalAt[check] || 0) < EVAL_MS) return false;
      t.evalAt[check] = time;
      return true;
    }

    function holdingBlock(e) { return !!(e.heldItem && e.heldItem.blockId > 0 && e.heldItem.blockId < 256); }

    /** Horizontal speed in blocks/s over roughly the last `ms`. */
    function speed(t, ms = 500) {
      const last = t.moves[t.moves.length - 1];
      const first = t.moves.find((m) => last.at - m.at <= ms);
      const span = first ? (last.at - first.at) / 1000 : 0;
      if (!first || span < 0.2) return null;
      return { v: Math.hypot(last.x - first.x, last.z - first.z) / span, dx: last.x - first.x, dz: last.z - first.z, dy: (last.y - first.y) / span };
    }

    function placedBelow(e, time, ms = 600) {
      const bx = Math.floor(e.x); const bz = Math.floor(e.z); const by = Math.floor(e.y) - 1;
      return blockPlaces.some((b) => Math.abs(b.x - bx) <= 1 && Math.abs(b.z - bz) <= 1 && Math.abs(b.y - by) <= 1 && time - b.at < ms);
    }

    /** Your own party isn't a threat: no warnings about its members (Party module setting). */
    const inMyParty = (name) => { const pt = api.plugins.get('party'); return !!(pt && pt.ignores && pt.ignores(name)); };

    function flag(e, check, amount = 1, detail = '') {
      if (!e.name || !e.uuid || e.uuid.charAt(14) === '2') return; // NPCs use version-2 UUIDs
      if (inMyParty(e.name)) return;
      const t = tracker(e);
      const now = Date.now();
      // Decay: one point per quiet period.
      const since = now - (t.scoredAt[check] || now);
      t.score[check] = Math.max(0, (t.score[check] || 0) - Math.floor(since / CHECKS[check].decayMs));
      t.scoredAt[check] = now;
      t.score[check] += amount;
      const rec = flagged.get(e.name) || { vl: {}, flags: {}, last: 0 };
      rec.vl[check] = (rec.vl[check] || 0) + amount;
      flagged.set(e.name, rec);
      if (t.score[check] < cfg(`checks.${check}.threshold`)) return;
      t.score[check] = 0;
      rec.flags[check] = (rec.flags[check] || 0) + 1;
      rec.last = now;
      const key = `${e.name}|${check}`;
      if (now - (lastAlert.get(key) || 0) < cfg('cooldownSec') * 1000) return;
      lastAlert.set(key, now);
      const c = CHECKS[check];
      const name = api.players.formattedName(e.name) || e.name;
      const hover = `§c${c.label} §8· §7VL ${rec.vl[check]}\n§7${c.explain}${detail ? `\n\n§f${detail}` : ''}\n\n§8Lag can cause false flags. Watch them before you report.`;
      api.notify({
        category: 'behavior',
        message: `${name}§r §7flagged §c${c.label} §8(§7VL ${rec.vl[check]}§8)`,
        hover,
        component: new ChatBuilder()
          .text('§8[§cWDR§8]', { suggest: `/wdr ${e.name} `, hover: `§7Report §f${e.name}§7 to Hypixel\n§8Types /wdr ${e.name} for you; you pick the reason` }).toJSON(),
      });
    }

    // ── flags: sneak, using an item ──
    api.on('entity:metadata', ({ entity: e }) => {
      const t = tracker(e);
      const now = Date.now();
      const using = (e.flags & USE) !== 0;
      if (using && !t.usingSince) t.usingSince = now;
      if (!using) t.usingSince = 0;
      const sneaking = (e.flags & SNEAK) !== 0;
      if (sneaking && !t.sneaking) { t.sneaks.push(now); while (t.sneaks.length && now - t.sneaks[0] > 2000) t.sneaks.shift(); }
      t.sneaking = sneaking;
    });

    // ── AutoBlock: blocking before the hit, and still blocking right after it ──
    api.on('entity:animation', ({ entity: e, animation, time }) => {
      const t = tracker(e);
      if (animation === 1) { t.hurtAt = time; return; } // took damage
      if (animation !== 0) return;
      if (time - t.swingAt < 100) return; // one swing per 100 ms
      t.swingAt = time;
      if (!active() || !enabled('autoblock')) return;
      const sword = e.heldItem && SWORDS.has(e.heldItem.blockId);
      if (!sword || !t.usingSince || time - t.usingSince < 150) return;
      const blockedSince = t.usingSince;
      setTimeout(() => {
        if (!trackers.has(e.entityId) || t.usingSince !== blockedSince) return; // stopped blocking: legit
        t.abHits.push(time);
        while (t.abHits.length && time - t.abHits[0] > 1000) t.abHits.shift();
        if (t.abHits.length >= 2) flag(e, 'autoblock', 1, `Blocking for ${time - blockedSince} ms when they swung, and still blocking after.`);
      }, 175).unref?.();
    });

    // ── movement checks ──
    api.on('entity:move', ({ entity: e, prev, teleport, time }) => {
      if (teleport || !active()) return;
      const t = tracker(e);
      t.moves.push({ x: e.x, y: e.y, z: e.z, at: time });
      while (t.moves.length && time - t.moves[0].at > 1000) t.moves.shift();
      const recentlyHit = time - t.hurtAt < 1500;

      if (enabled('noslow') && t.usingSince && time - t.usingSince > 400 && !recentlyHit && e.onGround && due(t, 'noslow', time)) {
        const s = speed(t, 500);
        // Using an item: ~1.2 b/s. Sprinting is ~5.6 b/s; Speed II ~7.8 b/s.
        if (s && s.v > 4.2) flag(e, 'noslow', 1, `Moving ${s.v.toFixed(1)} blocks/s while using an item for ${time - t.usingSince} ms.`);
      }

      const pitch = deg(e.pitch);
      const building = holdingBlock(e) && time - t.swingAt < 500 && !recentlyHit;

      if (enabled('eagle') && building && pitch >= 30 && e.onGround && due(t, 'eagle', time)) {
        const s = speed(t, 500);
        if (s && s.v > 2.5 && t.sneaks.filter((at) => time - at <= 2000).length > 6) {
          const angle = Math.abs(((Math.atan2(s.dz, s.dx) * 180) / Math.PI) % 90);
          const offCardinal = Math.min(angle, 90 - angle);
          if (offCardinal > 15) flag(e, 'eagle', 1, `${t.sneaks.length} crouches in 2 s while bridging diagonally at ${s.v.toFixed(1)} blocks/s.`);
        }
      }

      if (enabled('scaffold') && building && pitch >= 25 && !t.sneaking && e.onGround && due(t, 'scaffold', time)) {
        const s = speed(t, 500);
        if (s && s.v > 5 && Math.abs(s.dy) < 0.5 && placedBelow(e, time, 500)) flag(e, 'scaffold', 1, `Placing blocks below at ${s.v.toFixed(1)} blocks/s without crouching.`);
      }

      if (enabled('tower')) {
        const dy = e.y - prev.y;
        if (dy > 0 && !recentlyHit) {
          if (!t.climb || time - t.climb.lastAt > 700) t.climb = { startY: prev.y, startAt: time, lastAt: time, placed: 0 };
          t.climb.lastAt = time;
          if (placedBelow(e, time)) t.climb.placed++;
          const climbed = e.y - t.climb.startY;
          const secs = (time - t.climb.startAt) / 1000;
          if (climbed >= 4 && secs > 0 && t.climb.placed >= 3) {
            const rate = climbed / secs;
            if (rate > 3.2) flag(e, 'tower', 1, `Climbed ${climbed.toFixed(1)} blocks in ${secs.toFixed(2)} s (${rate.toFixed(1)} blocks/s) placing blocks below.`);
            t.climb = null;
          }
        }
      }
    });

    api.on('block:change', (b) => {
      if (b.type === 0) return;
      blockPlaces.push({ x: b.x, y: b.y, z: b.z, at: b.time });
      while (blockPlaces.length > 200 || (blockPlaces.length && b.time - blockPlaces[0].at > 2000)) blockPlaces.shift();
    });

    api.on('entity:remove', (e) => trackers.delete(e.entityId));
    api.on('world:change', () => { trackers.clear(); blockPlaces.length = 0; });

    // ── commands: /flags, /anticheat checks, /anticheat clear ──
    const vlText = (rec) => Object.entries(rec.vl).filter(([c]) => rec.flags[c]).map(([c, v]) => `§c${CHECKS[c].label} §8(§7VL ${v}§8)`).join('§8, ');
    api.commands.register({
      name: 'list', default: true, description: 'Players flagged this session',
      handler(ctx) {
        const rows = [...flagged.entries()].filter(([, r]) => Object.keys(r.flags).length).sort((a, b) => b[1].last - a[1].last);
        if (!rows.length) return ctx.reply(`${THEME.muted}Nobody flagged this session.`);
        const chat = new ChatBuilder().text(`${api.text.PREFIX}${THEME.text}Flagged ${THEME.dim}(${rows.length})`).newline();
        for (const [name, r] of rows.slice(0, 12)) {
          chat.text(`  ${THEME.text}${name} `, { suggest: `/wdr ${name} `, hover: `§7Click to type /wdr ${name}` }).text(api.text.fitLegacy(vlText(r), api.text.CHAT_WIDTH - api.text.textWidth(`  ${name} `))).newline();
        }
        ctx.chat(chat.toJSON());
      },
    });
    api.commands.register({
      name: 'checks', description: 'What each check looks for',
      handler(ctx) {
        const chat = new ChatBuilder().text(`${api.text.PREFIX}${THEME.text}Anticheat checks ${THEME.dim}(hover for details)`).newline();
        for (const [id, c] of Object.entries(CHECKS)) {
          chat.text(`  ${enabled(id) ? '§a●' : '§8●'} ${THEME.text}${c.label} ${THEME.dim}alert at VL ${cfg(`checks.${id}.threshold`)}`, { hover: `§7${c.explain}` }).newline();
        }
        ctx.chat(chat.toJSON());
      },
    });
    api.commands.register({
      name: 'clear', description: 'Forget this session\'s flags',
      handler(ctx) { flagged.clear(); lastAlert.clear(); ctx.success('Flags cleared.'); },
    });
    // /ac is Hypixel's all-chat, so: /flags, and /anticheat <checks|clear>.
    api.commands.shortcut('anticheat');
    api.commands.quick('flags', 'list');

    api.ui.panel({
      id: 'observations',
      title: 'Flagged this session',
      description: 'Lag can cause false flags. Watch a player before you report them.',
      columns: ['Player', 'Checks', 'Flags'],
      rows: () => [...flagged.entries()].filter(([, r]) => Object.keys(r.flags).length).map(([name, r]) => ({
        id: name, cells: [name, Object.entries(r.flags).map(([c]) => `${CHECKS[c].label} (VL ${r.vl[c]})`).join(', '), String(Object.values(r.flags).reduce((a, b) => a + b, 0))],
      })),
      rowActions: [{ id: 'forget', label: 'Forget' }],
      onAction(action, rowId) { if (action === 'forget') { flagged.delete(rowId); return 'Forgotten'; } throw new Error('Unknown action'); },
    });

    api.ui.status(() => [
      { label: 'Watching', value: active() ? `${trackers.size} players` : 'paused (not in a game)' },
      { label: 'Flagged', value: [...flagged.values()].filter((r) => Object.keys(r.flags).length).length },
    ]);

    return { flagged: () => new Map(flagged), CHECKS };
  },
};
