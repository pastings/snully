'use strict';
// Party Utilities — keeps track of your Hypixel party from party chat messages and /party list.
// Hypixel has no party API, so everything here comes from the messages Hypixel shows you.

const NAME = '(?:\\[[^\\]]+\\] )?([A-Za-z0-9_]{1,16})';
const RE = {
  joinedOther: new RegExp(`^You have joined ${NAME}'s? party!$`),
  memberJoined: new RegExp(`^${NAME} joined the party\\.$`),
  memberLeft: new RegExp(`^${NAME} has left the party\\.$`),
  memberRemoved: new RegExp(`^${NAME} has been removed from the party\\.$`),
  kicked: new RegExp(`^You have been kicked from the party by ${NAME}`),
  disbandedBy: new RegExp(`^${NAME} has disbanded the party!$`),
  transferred: new RegExp(`^The party was transferred to ${NAME} by ${NAME}$`),
  invited: new RegExp(`^${NAME} invited ${NAME} to the party!`),
  promoted: new RegExp(`^${NAME} has promoted ${NAME} to Party (Moderator|Leader)$`),
  listCount: /^Party Members \((\d+)\)$/,
  listRole: /^Party (Leader|Moderators|Members): (.+)$/,
};

module.exports = {
  meta: {
    name: 'party',
    displayName: 'Party',
    version: '1.0.0',
    author: 'Snully',
    description: 'Tracks your party (leader, members, changes) from Hypixel\'s party messages, with stats for everyone in it.',
    snully: '>=1.0.0',
    permissions: ['chat.server', 'packets.modify', 'hypixel.api'],
    optionalDependencies: { 'player-stats': '>=1.0.0' },
  },

  config: [
    {
      title: 'Party',
      settings: [
        { key: 'notify', type: 'toggle', label: 'Notify on party changes (joins, leaves, transfers)', default: true },
        { key: 'autoRefresh', type: 'toggle', label: 'Read /party list silently when you join Hypixel', default: false, description: 'Sends one /party list command per connection.' },
        { key: 'statsOnJoin', type: 'toggle', label: 'Show stats of players who join your party', default: true },
        { key: 'ignoreWarnings', type: 'toggle', label: 'No warnings about party members', default: true, description: 'Tags, the anticheat, queue dodge warnings, autododge, blacklist and item alerts leave your own party alone.' },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading } = api.text;
    const party = { inParty: false, leader: null, moderators: new Set(), members: new Set(), updatedAt: null, source: null };
    let requestedAt = 0;
    let hideUntil = 0; // hide /party list output Snully asked for
    let refreshedThisSession = false;
    let listing = null; // collecting a /party list reply

    const me = () => api.session.info().username;

    function reset(inParty = false) {
      party.inParty = inParty;
      party.leader = null;
      party.moderators.clear();
      party.members.clear();
      party.updatedAt = Date.now();
    }

    function add(name) { party.inParty = true; party.members.add(name); party.updatedAt = Date.now(); }
    function removeMember(name) { party.members.delete(name); party.moderators.delete(name); party.updatedAt = Date.now(); }
    function changed(msg, source = 'chat') {
      party.source = source;
      api.emit('party:update', snapshot());
      if (msg && api.config.get('notify')) api.notify({ category: 'party', message: msg });
    }

    function snapshot() {
      return { inParty: party.inParty, leader: party.leader, moderators: [...party.moderators], members: [...party.members], size: party.members.size, updatedAt: party.updatedAt };
    }

    async function showStats(name) {
      if (!api.hasPermission('hypixel.api') || api.hypixel.status() !== 'ok') return;
      try {
        const r = await api.hypixel.lookup(name);
        if (r.stats && api.toast({ icon: 'info', title: `Party · ${r.name}`, text: `${api.bedwars.formatStar(r.stats.star)} ${r.stats.rank}${r.name} §7FKDR §f${api.bedwars.fmtRatio(r.stats.fkdr)} §7WLR §f${api.bedwars.fmtRatio(r.stats.wlr)}` })) return;
        if (r.stats) api.chat(`${api.text.PREFIX}§b☺ ${api.bedwars.formatStar(r.stats.star)} ${r.stats.rank}${r.name} §7FKDR ${api.bedwars.ratioColor(r.stats.fkdr)}${api.bedwars.fmtRatio(r.stats.fkdr)} §7WLR §f${api.bedwars.fmtRatio(r.stats.wlr)}`);
      } catch { /* stats are optional */ }
    }

    // Hide the /party list reply when Snully asked for it.
    api.intercept('chat', (p) => {
      if (Date.now() > hideUntil) return;
      const text = api.text.strip(api.text.componentToLegacy(safeParse(p.data.message))).trim();
      if (/^-{10,}$/.test(text) || /Party Members \(|^Party (Leader|Moderators|Members):|^You are not currently in a party\.$/m.test(text) || text === '') {
        p.cancel();
      }
    });

    api.on('chat', (e) => {
      if (e.position === 2) return;
      // A single chat packet may hold several lines (Hypixel sends /party list as one block).
      for (const raw of e.text.split('\n')) {
        const line = raw.trim();
        if (!line || /^-{10,}$/.test(line)) { if (listing && /^-{10,}$/.test(line) && listing.lines > 0) finishList(); continue; }
        handleLine(line);
      }
    });

    function handleLine(line) {
      let m;
      if ((m = RE.listCount.exec(line))) {
        listing = { count: Number(m[1]), leader: null, moderators: new Set(), members: new Set(), lines: 1 };
        return;
      }
      if (listing && (m = RE.listRole.exec(line))) {
        listing.lines++;
        const names = m[2].split('●').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/^\[[^\]]+\] /, '').trim()).filter((n) => /^[A-Za-z0-9_]{1,16}$/.test(n));
        if (m[1] === 'Leader') listing.leader = names[0] || null;
        if (m[1] === 'Moderators') names.forEach((n) => listing.moderators.add(n));
        names.forEach((n) => listing.members.add(n));
        if (listing.members.size >= listing.count) finishList();
        return;
      }
      if (line === 'You are not currently in a party.') { reset(false); changed(null, 'list'); if (requestedAt) hideUntil = Date.now() + 300; requestedAt = 0; return; }
      if ((m = RE.joinedOther.exec(line))) {
        reset(true); party.leader = m[1]; add(m[1]); add(me());
        changed(`§7You joined §f${m[1]}§7's party.`);
        requestRefresh(true);
        return;
      }
      if ((m = RE.memberJoined.exec(line))) {
        if (!party.inParty) { reset(true); party.leader = me(); add(me()); }
        add(m[1]);
        changed(`§f${m[1]} §7joined the party §8(${party.members.size})`);
        if (api.config.get('statsOnJoin')) showStats(m[1]);
        return;
      }
      if ((m = RE.memberLeft.exec(line)) || (m = RE.memberRemoved.exec(line))) {
        removeMember(m[1]);
        changed(`§f${m[1]} §7left the party §8(${party.members.size})`);
        return;
      }
      if (line === 'You left the party.' || RE.kicked.test(line) || RE.disbandedBy.test(line) || line.startsWith('The party was disbanded')) {
        reset(false);
        changed('§7You are no longer in a party.');
        return;
      }
      if ((m = RE.transferred.exec(line))) {
        party.leader = m[1];
        add(m[1]);
        changed(`§7Party leader is now §f${m[1]}`);
        return;
      }
      if ((m = RE.promoted.exec(line))) {
        if (m[3] === 'Leader') party.leader = m[2]; else party.moderators.add(m[2]);
        changed(null);
        return;
      }
      if ((m = RE.invited.exec(line))) {
        if (m[1] === me() && !party.inParty) { reset(true); party.leader = me(); add(me()); changed(null); }
      }
    }

    function finishList() {
      if (!listing) return;
      reset(listing.members.size > 0);
      party.leader = listing.leader;
      listing.moderators.forEach((n) => party.moderators.add(n));
      listing.members.forEach((n) => party.members.add(n));
      listing = null;
      if (requestedAt) hideUntil = Date.now() + 300; // also hide the closing separator
      requestedAt = 0;
      changed(null, 'list');
    }

    function requestRefresh(silent = true) {
      if (!api.session.isPlaying()) return false;
      if (silent) { requestedAt = Date.now(); hideUntil = requestedAt + 4000; }
      return api.sendCommand('/party list');
    }

    api.on('locraw', () => {
      if (api.config.get('autoRefresh') && !refreshedThisSession) { refreshedThisSession = true; requestRefresh(true); }
    });
    api.on('session:leave', () => { refreshedThisSession = false; });

    // ── commands ──
    function show(ctx) {
      if (!party.inParty) return ctx.reply(`${THEME.muted}You are not in a party${party.updatedAt ? '' : ' (as far as Snully has seen)'}.`);
      const chat = new ChatBuilder().text(heading(`Party ${THEME.dim}(${party.members.size})`)).newline();
      for (const n of [...party.members].sort((a, b) => (b === party.leader) - (a === party.leader) || party.moderators.has(b) - party.moderators.has(a))) {
        const role = n === party.leader ? '§6★ leader' : party.moderators.has(n) ? '§e◆ mod' : '§7member';
        const here = api.players.get(n) ? ' §a●' : '';
        chat.text(`  ${THEME.text}${n}${here} ${THEME.dim}· ${role}`, { run: `/snully stats ${n}`, hover: '§7Click for stats' }).newline();
      }
      chat.text('  ').button('refresh', '/snully party refresh', '§7Read /party list again').space()
        .button('stats', '/snully party stats', '§7Stats for everyone').newline();
      ctx.chat(chat.text(LINE).toJSON());
    }

    api.commands.register({ name: 'info', default: true, description: 'Your party: leader, moderators, members', handler: show });
    api.commands.register({
      name: 'refresh', description: 'Read /party list again (output hidden)',
      handler(ctx) {
        if (!requestRefresh(true)) return ctx.error('Could not send /party list right now.');
        api.timers.setTimeout(() => show(ctx), 1500);
      },
    });
    api.commands.register({
      name: 'stats', description: 'BedWars stats for everyone in your party',
      async handler(ctx) {
        if (!party.inParty) return ctx.error('You are not in a party.');
        if (api.hypixel.status() === 'missing') return ctx.error('Set a Hypixel API key first: /snully apikey <key>');
        const rows = await Promise.all([...party.members].map(async (n) => {
          try { return { n, r: await api.hypixel.lookup(n) }; } catch (e) { return { n, err: e.userMessage || e.message }; }
        }));
        const chat = new ChatBuilder().text(heading('Party stats')).newline();
        for (const { n, r, err } of rows) {
          if (err || !r.stats) { chat.text(`  ${THEME.text}${n} ${THEME.dim}${err || 'no stats'}`).newline(); continue; }
          const s = r.stats;
          chat.text(`  ${api.bedwars.formatStar(s.star)} ${s.rank}${r.name} ${THEME.dim}FKDR ${api.bedwars.ratioColor(s.fkdr)}${api.bedwars.fmtRatio(s.fkdr)} ${THEME.dim}WLR ${THEME.text}${api.bedwars.fmtRatio(s.wlr)} ${THEME.dim}wins ${THEME.text}${s.wins}`).newline();
        }
        ctx.chat(chat.text(LINE).toJSON());
      },
    });

    api.ui.status(() => [
      { label: 'In a party', value: party.inParty ? `yes (${party.members.size})` : 'no' },
      { label: 'Leader', value: party.leader || '—' },
      { label: 'Members', value: [...party.members].join(', ') || '—' },
    ]);

    /** True when warnings about this player should be skipped: they're in your party (or are you). */
    function ignores(name) {
      if (!name || !api.config.get('ignoreWarnings')) return false;
      const n = String(name).toLowerCase();
      if (n === String(me() || '').toLowerCase()) return true;
      return party.inParty && [...party.members].some((m) => m.toLowerCase() === n);
    }

    return { get: snapshot, refresh: () => requestRefresh(true), ignores };
  },
};

function safeParse(s) {
  try { return JSON.parse(s); } catch { return s; }
}
