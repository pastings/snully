'use strict';
// Cheater Tags — community tags from Urchin, Xadia, Antisniper, Caramel, Winstreak, Celestia, Zumo and
// Seraph (plus your own blacklist) in the tab list,
// on chat hover, and as a recap whenever tagged players are in your lobby:
//
//   [ ! ] Player(s) found with tags
//   -------------------------
//   [BC] Snury - Blatant Cheater: "scaffold, speed" (Urchin · 3d ago)
//   -------------------------
//
// Tagged players get a badge in front of their name in tab: [CCC] [MVP+] Snury │ 1.40 FKDR
// The badges and their colours are Urchin's own (as urchin.gg shows them).

const SEVERITY_COLOR = { cheater: '§c', sniper: '§6', caution: '§e', info: '§7' };
const SEVERITY_RANK = { cheater: 4, sniper: 3, caution: 2, info: 1 };
const SOURCE_NAME = {
  urchin: 'Urchin', xadia: 'Xadia', antisniper: 'Antisniper', caramel: 'Caramel', winstreak: 'Winstreak',
  celestia: 'Celestia', zumo: 'Zumo', seraph: 'Seraph', local: 'Your blacklist',
};
const DASHES = `§8${'-'.repeat(25)}`;

// Tag types (Urchin's, and Seraph's equivalents) → which Urchin badge they get.
const BADGE_OF = {
  confirmed_cheater: 'confirmed',
  blatant_cheater: 'blatant', cheating_blatant: 'blatant',
  closet_cheater: 'closet', cheating_closet: 'closet',
  sniper: 'sniper', sniping: 'sniper', sniping_legit: 'sniper', possible_sniper: 'sniper', sniping_potential: 'sniper',
  replays_needed: 'replays',
};
const BADGE_RANK = { confirmed: 5, blatant: 4, closet: 3, sniper: 2, replays: 1 };

module.exports = {
  meta: {
    name: 'cheater-tags',
    displayName: 'Cheater Tags',
    version: '1.0.0',
    author: 'Snully',
    description: 'Cheater tags from Urchin, Xadia, Antisniper, Caramel, Winstreak, Celestia, Zumo and Seraph in tab and chat, with a recap when tagged players are in your lobby. Tags are community reports, not proof.',
    snully: '>=1.0.0',
    permissions: ['tags.lookup', 'players.decorate', 'chat.server'],
    optionalDependencies: { blacklist: '>=1.0.0', nicks: '>=1.0.0', party: '>=1.0.0' },
  },

  config: [
    {
      title: 'Recap',
      description: 'A list of tagged players, sent when they are in your lobby.',
      settings: [
        { key: 'recap.enabled', type: 'toggle', label: 'Send a recap', default: true },
        { key: 'recap.local', type: 'toggle', label: 'Include your own blacklist', default: true },
        { key: 'recap.sound', type: 'toggle', label: 'Play a sound', default: true },
        {
          key: 'scope', type: 'select', label: 'Check players', default: 'games',
          options: [{ value: 'games', label: 'In games' }, { value: 'everywhere', label: 'Everywhere' }],
        },
      ],
    },
    {
      title: 'Callout',
      description: 'In a game, tells your party who is tagged: /pc [ ! ] Player(s) tagged for cheating | names. Outside a party you get the same line in your own chat.',
      settings: [
        { key: 'callout.enabled', type: 'toggle', label: 'Call out tagged players', default: true },
        {
          key: 'callout.include', type: 'select', label: 'Who to call out', default: 'cheaters',
          options: [{ value: 'cheaters', label: 'Cheaters' }, { value: 'all', label: 'Cheaters + snipers' }],
        },
        { key: 'callout.local', type: 'toggle', label: 'Include your own blacklist', description: 'Off by default: your blacklist is your own notes.', default: false },
      ],
    },
    {
      title: 'Display',
      settings: [
        { key: 'tab', type: 'toggle', label: 'Badge for tagged players in tab', default: true },
        {
          key: 'tabPosition', type: 'select', label: 'Badge position in tab', default: 'before',
          options: [{ value: 'before', label: 'Before the name' }, { value: 'after', label: 'After the name' }],
        },
        { key: 'hover', type: 'toggle', label: 'Tag details when hovering names in chat', default: true },
      ],
    },
    {
      title: 'Badges',
      description: "Urchin's tag badges, in Urchin's colours. Seraph's matching tags use the same badges. Any text works, with & colour codes.",
      settings: [
        { key: 'badge.confirmed', type: 'text', label: 'Confirmed Cheater', default: '§8[§5CCC§8]', maxLength: 24 },
        { key: 'badge.blatant', type: 'text', label: 'Blatant Cheater', default: '§8[§6BC§8]', maxLength: 24 },
        { key: 'badge.closet', type: 'text', label: 'Closet Cheater', default: '§8[§6CC§8]', maxLength: 24 },
        { key: 'badge.sniper', type: 'text', label: 'Sniper', default: '§8[§cS§8]', maxLength: 24 },
        { key: 'badge.replays', type: 'text', label: 'Replays Needed', default: '§8[§7RN§8]', maxLength: 24 },
      ],
    },
    {
      title: 'Other tags',
      description: "Icons for tags that have no Urchin badge, such as Seraph's bot and annoy-list tags.",
      settings: [
        { key: 'icon.cheater', type: 'text', label: 'Cheater', default: '§4☠', maxLength: 24 },
        { key: 'icon.sniper', type: 'text', label: 'Sniper', default: '§6⌖', maxLength: 24 },
        { key: 'icon.caution', type: 'text', label: 'Caution', default: '§e⚠', maxLength: 24 },
        { key: 'icon.info', type: 'text', label: 'Other', default: '§7✦', maxLength: 24 },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder } = api.text;
    const cfg = (k) => api.config.get(k);
    const checked = new Set(); // uuids looked up in this world
    const recapped = new Set(); // uuids already shown in a recap in this world
    const warned = new Set();
    const calledOut = new Set(); // uuids already called out in this world
    let timer = null;
    let tagged = 0;

    const blacklist = () => api.plugins.get('blacklist');

    function inScope() {
      if (cfg('scope') === 'everywhere') return true;
      const loc = api.session.locraw();
      return !!(loc && loc.mode && loc.mode !== 'lobby');
    }

    function icon(sev) { return cfg(`icon.${sev}`) || SEVERITY_COLOR[sev] || '§7'; }

    /** The badge shown for one tag: Urchin's for known types, else the severity icon. */
    function iconFor(t) {
      // Internal mode: the real icon, drawn by the game's font.
      const g = api.icons && api.icons.forTag(t);
      if (g) return `§f${g}`;
      const b = BADGE_OF[t.type];
      return (b && cfg(`badge.${b}`)) || icon(t.severity);
    }

    /** The tag whose badge represents a player: Confirmed > Blatant > Closet > Sniper > Replays. */
    function worst(tags) {
      const score = (t) => (BADGE_RANK[BADGE_OF[t.type]] || 0) * 10 + (SEVERITY_RANK[t.severity] || 0);
      return tags.reduce((a, b) => (score(b) > score(a) ? b : a));
    }

    function age(ms) {
      if (!ms) return '';
      const d = Date.now() - ms;
      if (d < 3600000) return `${Math.max(1, Math.round(d / 60000))}m ago`;
      if (d < 86400000) return `${Math.round(d / 3600000)}h ago`;
      if (d < 86400000 * 60) return `${Math.round(d / 86400000)}d ago`;
      return new Date(ms).toISOString().slice(0, 10);
    }

    /** Your own blacklist entry as tags in the same shape as Urchin/Seraph ones. */
    function localTags(p) {
      const bl = blacklist();
      if (!bl) return [];
      const e = bl.get(p.name);
      if (!e) return [];
      return e.tags.map((id) => {
        const info = bl.tagInfo(id) || { label: id, color: '§7' };
        return {
          source: 'local', type: id, label: info.label, color: info.color,
          severity: id === 'cheater' ? 'cheater' : id === 'teammate' ? 'info' : 'caution',
          reason: e.note || '', addedAt: e.updatedAt || e.addedAt || null, addedBy: e.source === 'community' ? (e.sourceName || 'shared list') : 'you',
          community: e.source === 'community',
        };
      });
    }

    /** UUID to look tags up for: the player's own, or the likely real account of a nick. */
    function lookupUuid(p) {
      const v = p.uuid.charAt(14);
      if (v === '4') return { uuid: p.uuid, nick: false };
      if (v !== '1') return null;
      const nicks = api.plugins.get('nicks');
      const r = nicks && nicks.resolve(p.name);
      return r && r.realUuid && r.confidence === 'likely' ? { uuid: r.realUuid, nick: true, realName: r.realName } : null;
    }

    function allTags(p) {
      const target = lookupUuid(p);
      const remote = target ? (api.cheaterTags.cached(target.uuid) || []) : [];
      const local = cfg('recap.local') ? localTags(p) : [];
      return [...remote, ...local].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    }

    // The tag's own colour (as its icon): your blacklist's custom colour first.
    function tagColor(t) { return t.color || (api.icons && api.icons.color ? api.icons.color(t).mc : null) || SEVERITY_COLOR[t.severity] || '§7'; }

    function describe(t) {
      const lines = [`${tagColor(t)}§l${t.label} ${THEME.dim}· ${THEME.muted}${SOURCE_NAME[t.source] || t.source}${t.community ? ' (shared, unverified)' : ''}${t.unverified ? ' (unverified)' : ''}${t.verified ? ` ${THEME.good}✔ confirmed` : ''}`];
      if (t.reason) lines.push(`${THEME.text}"${t.reason}"`);
      const meta = [];
      if (t.addedBy) meta.push(`by ${t.addedBy}`);
      if (t.addedAt) meta.push(age(t.addedAt));
      if (t.expiresAt) meta.push(`expires ${new Date(t.expiresAt).toISOString().slice(0, 10)}`);
      if (meta.length) lines.push(`${THEME.dim}${meta.join(' · ')}`);
      return lines.join('\n');
    }

    function hoverFor(p, tags) {
      const target = lookupUuid(p);
      const head = target && target.nick ? `${THEME.warn}Nicked · probably ${target.realName}\n` : '';
      return `${head}${tags.map(describe).join('\n\n')}\n\n${THEME.dim}Community tags are reports, not proof.\n${THEME.dim}Click for details`;
    }

    function decorate(p) {
      const tags = allTags(p);
      const remote = tags.filter((t) => t.source !== 'local');
      if (!cfg('tab') || !remote.length) { api.displayNames.clear(p.uuid); return; }
      // Your own blacklist already shows its tag in tab; add the badge for Urchin/Seraph tags.
      // As a prefix with the highest priority it comes first: [CCC] [MVP+] Snury │ 1.40 FKDR
      const badge = iconFor(worst(remote));
      if (cfg('tabPosition') === 'after') api.displayNames.set(p.uuid, { suffix: ` ${badge}`, priority: 26 });
      else api.displayNames.set(p.uuid, { prefix: `${badge} `, priority: 90 });
    }

    function recapLine(chat, p, tags) {
      const t = worst(tags);
      const name = api.players.formattedName(p.name) || p.name;
      const reason = t.reason ? `${THEME.muted}: "${t.reason.length > 36 ? `${t.reason.slice(0, 35)}…` : t.reason}"` : '';
      const when = [SOURCE_NAME[t.source] || t.source, age(t.addedAt)].filter(Boolean).join(' · ');
      const more = tags.length > 1 ? ` ${THEME.dim}+${tags.length - 1} more` : '';
      const opts = { hover: hoverFor(p, tags), run: `/snully check ${p.name}` };
      const icon = `${t.source === 'local' ? `${tagColor(t)}⚑` : iconFor(t)} `;
      // Keep each player on one chat line: drop the source, then the reason, if it would wrap.
      // Both are always on hover.
      const fits = (tail) => api.text.textWidth(`${icon}${name}${tail}`) <= api.text.CHAT_WIDTH;
      let tail = ` §8- ${tagColor(t)}${t.label}${reason} §8(${when})${more}`;
      if (!fits(tail)) tail = ` §8- ${tagColor(t)}${t.label}${reason}${more}`;
      if (!fits(tail)) tail = ` §8- ${tagColor(t)}${t.label}${more}`;
      chat.text(icon, opts)
        .text(`§r${name}`, opts)
        .text(tail, opts)
        .newline();
    }

    function sendRecap(players, { force = false } = {}) {
      const rows = players.map((p) => ({ p, tags: allTags(p) })).filter((r) => r.tags.length);
      if (!rows.length) return 0;
      rows.sort((a, b) => SEVERITY_RANK[b.tags[0].severity] - SEVERITY_RANK[a.tags[0].severity]);
      // Internal mode: one notification in the corner of the game instead of the chat block.
      const shown = api.toast({
        tag: worst(rows[0].tags),
        title: `${rows.length} player${rows.length === 1 ? '' : 's'} with tags`,
        lines: rows.map((r) => {
          const t = worst(r.tags);
          return { tag: t, text: `§f${r.p.name} ${tagColor(t)}${t.label}${t.reason ? ` §8· §7${t.reason.length > 30 ? `${t.reason.slice(0, 29)}…` : t.reason}` : ''}` };
        }),
      });
      if (shown) {
        if (!force && cfg('recap.sound')) api.sound('note.pling', { pitch: 0.7 });
        return rows.length;
      }
      const chat = new ChatBuilder().text('§c§l[ ! ] §fPlayer(s) found with tags').newline().text(DASHES).newline();
      for (const r of rows) recapLine(chat, r.p, r.tags);
      chat.text(DASHES);
      api.chat(chat.toJSON());
      if (!force && cfg('recap.sound')) api.sound('note.pling', { pitch: 0.7 });
      return rows.length;
    }

    function warnOnce(err) {
      const key = `${err.code}:${err.userMessage}`;
      if (warned.has(key)) return;
      warned.add(key);
      api.notify({ category: 'tags', message: `§7${err.userMessage}` });
    }

    async function checkLobby({ autoCallout = true } = {}) {
      timer = null;
      // Community lists are only asked in scope; your own blacklist is always checked.
      const fresh = inScope() ? api.players.list().filter((p) => !checked.has(p.uuid) && lookupUuid(p)) : [];
      await Promise.all(fresh.map(async (p) => {
        checked.add(p.uuid);
        const target = lookupUuid(p);
        const { errors } = await api.cheaterTags.lookup(target.uuid);
        for (const e of errors) warnOnce(e);
      }));
      const toRecap = [];
      for (const p of api.players.list()) {
        if (!checked.has(p.uuid) && !(cfg('recap.local') && localTags(p).length)) continue;
        decorate(p);
        if (!recapped.has(p.uuid) && allTags(p).length && !inMyParty(p.name)) { recapped.add(p.uuid); toRecap.push(p); }
      }
      tagged = api.players.list().filter((p) => allTags(p).length).length;
      if (toRecap.length && cfg('recap.enabled')) sendRecap(toRecap);
      if (autoCallout && cfg('callout.enabled') && inGame()) callout(api.players.list().filter((p) => !calledOut.has(p.uuid)));
    }

    function inGame() {
      const loc = api.session.locraw();
      return !!(loc && loc.mode && loc.mode !== 'lobby');
    }

    function inParty() {
      const party = api.plugins.get('party');
      return !!(party && party.get().inParty);
    }

    /** Players worth calling out, with the tag that put them on the list. */
    /** Your own party isn't a threat: no warnings about its members (Party module setting). */
    const inMyParty = (name) => { const pt = api.plugins.get('party'); return !!(pt && pt.ignores && pt.ignores(name)); };

    function calloutRows(players) {
      const me = api.session.info().username;
      const wanted = (t) => t.severity === 'cheater' || (cfg('callout.include') === 'all' && t.severity === 'sniper');
      return players
        .filter((p) => p.name !== me && !inMyParty(p.name))
        .map((p) => ({ p, tags: allTags(p).filter((t) => (t.source !== 'local' || cfg('callout.local')) && wanted(t)) }))
        .filter((r) => r.tags.length);
    }

    /** "[ ! ] Player(s) tagged for cheating | A, B", short enough for "/pc " + it to fit in 100 characters. */
    function calloutText(rows) {
      const snipersToo = rows.some((r) => !r.tags.some((t) => t.severity === 'cheater'));
      const head = `[ ! ] Player(s) tagged ${snipersToo ? '' : 'for cheating '}| `;
      const names = rows.map((r) => (snipersToo ? `${r.p.name} (${worst(r.tags).label})` : r.p.name));
      const shown = [];
      for (let i = 0; i < names.length; i++) {
        const left = names.length - i - 1;
        const next = head + [...shown, names[i]].join(', ') + (left ? ` +${left}` : '');
        if (next.length > 96) break; // "/pc " + text must fit in 100 characters
        shown.push(names[i]);
      }
      const rest = names.length - shown.length;
      return `${head}${shown.join(', ')}${rest ? ` +${rest}` : ''}`;
    }

    /** Party chat when you are in a party, otherwise a line only you see. */
    function callout(players, { force = false } = {}) {
      const rows = calloutRows(players);
      if (!rows.length) return 0;
      for (const r of rows) calledOut.add(r.p.uuid);
      const text = calloutText(rows);
      if (inParty()) {
        if (!api.sendCommand(`/pc ${text}`)) api.timers.setTimeout(() => api.sendCommand(`/pc ${text}`), 1200);
      } else if (force || !cfg('recap.enabled')) {
        if (api.toast({ tag: worst(rows[0].tags), title: 'Tagged for cheating', text: rows.map((r) => `§f${r.p.name}`).join('§8, ') })) return rows.length;
        api.chat(`§c§l[ ! ] §fPlayer(s) tagged${text.includes('for cheating') ? ' for cheating' : ''} §8| ${rows.map((r) => `§f${r.p.name}`).join('§8, ')}`);
      }
      return rows.length;
    }

    function schedule(delay = 1200) {
      if (timer) return;
      timer = api.timers.setTimeout(() => { checkLobby().catch((e) => api.log.warn('tag check failed', { error: e.message })); }, delay);
    }

    api.on('player:join', () => schedule());
    api.on('locraw', () => schedule(300));
    api.on('nicks:resolved', ({ name }) => { const p = api.players.get(name); if (p) { checked.delete(p.uuid); schedule(); } });
    api.on('world:change', () => { checked.clear(); recapped.clear(); calledOut.clear(); tagged = 0; });
    api.on('tags:changed', () => { checked.clear(); recapped.clear(); schedule(300); });
    api.config.onChange(() => { for (const p of api.players.list()) decorate(p); });

    api.chatHover.provide((name) => {
      if (!cfg('hover')) return null;
      const p = api.players.get(name);
      if (!p) return null;
      const tags = allTags(p).filter((t) => t.source !== 'local'); // the blacklist adds its own hover
      return tags.length ? { hover: tags.map(describe).join('\n') } : null;
    });

    api.commands.register({
      name: 'recap', root: true, description: 'List tagged players in your lobby',
      async handler(ctx) {
        await checkLobby();
        const n = sendRecap(api.players.list(), { force: true });
        if (!n) ctx.reply(`${THEME.muted}No tagged players in this lobby.${inScope() ? '' : ' (Snully only checks players in games; change this in /snully config cheater-tags)'}`);
      },
    });

    api.commands.register({
      name: 'callout', root: true, description: 'Tell your party who in this game is tagged',
      async handler(ctx) {
        await checkLobby({ autoCallout: false });
        const n = callout(api.players.list(), { force: true });
        if (!n) ctx.reply(`${THEME.muted}Nobody here is tagged${cfg('callout.include') === 'all' ? '' : ' for cheating'}.`);
        else if (inParty()) ctx.reply(`${THEME.muted}Called out ${n} player${n > 1 ? 's' : ''} in party chat.`);
      },
    });
    api.commands.quick('callout', 'callout', { root: true });

    api.commands.register({
      name: 'check', root: true, usage: '<player>', description: 'All cheater-list and personal tags of a player',
      async handler(ctx) {
        const q = ctx.argv[0];
        let p = api.players.get(q);
        let uuid = p && lookupUuid(p) ? lookupUuid(p).uuid : null;
        let name = p ? p.name : q;
        if (!uuid) {
          const prof = await api.mojang.lookup(q);
          if (!prof) return ctx.error(`No Minecraft account is named "${q}".`);
          uuid = prof.uuid; name = prof.name;
        }
        ctx.reply(`${THEME.muted}Checking ${THEME.text}${name}${THEME.muted}…`);
        const { tags, errors } = await api.cheaterTags.lookup(uuid, { force: true, name });
        const local = localTags(p || { name, uuid });
        const all = [...tags, ...local];
        const chat = new ChatBuilder().text(DASHES).newline();
        if (!all.length) chat.text(`${THEME.good}✔ ${THEME.text}${name} ${THEME.muted}has no tags.`).newline();
        else {
          chat.text(`§c§l[ ! ] §f${name} ${THEME.muted}has ${all.length} tag${all.length > 1 ? 's' : ''}`).newline();
          for (const t of all) chat.text(` ${t.source === 'local' ? `${tagColor(t)}⚑` : iconFor(t)} `).text(describe(t).replace(/\n/g, '\n   ')).newline();
        }
        for (const e of errors) chat.text(`${THEME.bad}${e.userMessage}`).newline();
        const st = api.cheaterTags.status();
        if (!st.enabled.some((s) => st[s] && st[s] !== 'no-auth')) chat.text(`${THEME.warn}No cheater list is connected. See /snully config keys`).newline();
        chat.text(DASHES);
        ctx.chat(chat.toJSON());
        if (p) decorate(p);
      },
    });

    api.ui.status(() => {
      const st = api.cheaterTags.status();
      const label = (s, auth) => (s === 'ok' ? (auth === 'minecraft' ? 'ready (Minecraft sign-in)' : 'ready') : { 'no-auth': 'not connected', invalid: 'key rejected', 'rate-limited': 'rate limited' }[s] || s);
      return [
        { label: 'Urchin', value: st.enabled.includes('urchin') ? label(st.urchin, st.urchinAuth) : 'off' },
        ...Object.keys(SOURCE_NAME).filter((s) => s !== 'urchin' && s !== 'local' && st.enabled.includes(s)).map((s) => ({ label: SOURCE_NAME[s], value: label(st[s]) })),
        { label: 'Tagged here', value: tagged },
      ];
    });

    schedule(500);
    return {
      /** All known tags of a tab player (remote + your own), worst first. */
      tagsFor: (q) => { const p = api.players.get(q); return p ? allTags(p) : []; },
      localTagsFor: (name) => localTags({ name }),
      /** The badge text (§ codes) for one tag, as shown in tab and the recap. */
      iconFor: (t) => (t.source === 'local' ? `${tagColor(t)}⚑` : iconFor(t)),
      recapsLocal: () => !!(cfg('recap.enabled') && cfg('recap.local')),
      formatAge: age,
      onDisable() { api.displayNames.clearAll(); },
    };
  },
};
