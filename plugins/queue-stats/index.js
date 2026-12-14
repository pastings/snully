'use strict';
// Queue Stats — a summary of the BedWars pre-game lobby (strongest players, tagged players),
// a dodge warning with [Requeue]/[Leave] buttons, and an optional autododge (off by default):
// it leaves a pre-game lobby that matches your rules and queues again, like Lilith's autododge.
// Commands: /autododge, /nododge <player> [time], /nrq (stay in the lobby), /rq (play again).

module.exports = {
  meta: {
    name: 'queue-stats',
    displayName: 'Queue Stats',
    version: '1.0.0',
    author: 'Snully',
    description: 'Who is in your BedWars queue, and a warning with a [Requeue] button when someone dangerous or tagged joins.',
    snully: '>=1.0.0',
    permissions: ['chat.server'],
    optionalDependencies: { 'player-stats': '>=1.0.0', 'cheater-tags': '>=1.0.0', bedwars: '>=1.0.0', nicks: '>=1.0.0', party: '>=1.0.0' },
  },

  config: [
    {
      title: 'Summary',
      settings: [
        { key: 'summary', type: 'toggle', label: 'Show a lobby summary', default: true },
        { key: 'top', type: 'number', label: 'Players listed', default: 3, min: 1, max: 8 },
      ],
    },
    {
      title: 'Dodge warning',
      description: 'Warns (with a [Requeue] button) when a player matches any of these. 0 turns a limit off.',
      settings: [
        { key: 'dodge.fkdr', type: 'number', label: 'FKDR at least', default: 6, min: 0, max: 100 },
        { key: 'dodge.star', type: 'number', label: 'Star at least', default: 800, min: 0, max: 5000, step: 50 },
        { key: 'dodge.tagged', type: 'toggle', label: 'Cheater or sniper tags', default: true },
        { key: 'dodge.nicks', type: 'toggle', label: 'Nicked players', default: false },
        { key: 'dodge.players', type: 'text', label: 'Players', description: 'Names, separated by commas.', default: '', maxLength: 300, private: true },
        { key: 'dodge.maps', type: 'text', label: 'Maps', description: 'Map names, separated by commas.', default: '', maxLength: 300 },
      ],
    },
    {
      title: 'Autododge',
      description: 'Leaves a pre-game lobby by itself when a player or the map matches your dodge rules. Off by default. /autododge turns it on or off; /nododge <player> [24h] exempts someone; /nrq cancels the requeue.',
      settings: [
        { key: 'autododge.enabled', type: 'toggle', label: 'Autododge', default: false },
        { key: 'autododge.requeue', type: 'toggle', label: 'Queue again after dodging', default: true },
        { key: 'autododge.requeueDelay', type: 'number', label: 'Requeue after (seconds)', default: 3, min: 1, max: 30 },
      ],
    },
  ],

  setup(api) {
    const { THEME, PREFIX, ChatBuilder } = api.text;
    const bw = api.bedwars;
    const cfg = (k) => api.config.get(k);
    let timer = null;
    let retries = 0;
    let summarized = false;
    const warned = new Set();
    let dodged = false;
    let requeueTimer = null;
    let lastMode = null; // e.g. "bedwars_eight_one", for /rq

    function inQueue() {
      const loc = api.session.locraw();
      if (!loc || loc.gametype !== 'BEDWARS' || !loc.mode) return false;
      const game = api.plugins.get('bedwars');
      return game ? game.state().phase === 'pregame' : true;
    }

    function selfName() { return api.session.info().username; }

    function tagsOf(name) {
      const ct = api.plugins.get('cheater-tags');
      return ct ? ct.tagsFor(name).filter((t) => t.severity === 'cheater' || t.severity === 'sniper') : [];
    }

    function rows() {
      const me = selfName();
      const nicks = api.plugins.get('nicks');
      return api.players.list()
        .filter((p) => p.name !== me && (p.uuid.charAt(14) === '4' || p.uuid.charAt(14) === '1'))
        .map((p) => {
          const nicked = p.uuid.charAt(14) === '1';
          let uuid = nicked ? null : p.uuid;
          let real = null;
          if (nicked && nicks) {
            const r = nicks.resolve(p.name);
            if (r && r.realUuid && r.confidence === 'likely') { uuid = r.realUuid; real = r.realName; }
          }
          const raw = uuid ? api.hypixel.cached(uuid) : null;
          return { p, nicked, real, s: raw === undefined ? undefined : raw, tags: tagsOf(p.name) };
        });
    }

    const list = (k) => String(cfg(k) || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

    /** Players exempt from dodging: name (lower case) -> until (ms). */
    function nododge() {
      const all = api.storage.get('nododge', {});
      const now = Date.now();
      let changed = false;
      for (const [n, until] of Object.entries(all)) if (until <= now) { delete all[n]; changed = true; }
      if (changed) api.storage.set('nododge', all);
      return all;
    }

    /** Your own party isn't a threat: no warnings about its members (Party module setting). */
    const inMyParty = (name) => { const pt = api.plugins.get('party'); return !!(pt && pt.ignores && pt.ignores(name)); };

    function reasons(r) {
      const out = [];
      if (list('dodge.players').includes(r.p.name.toLowerCase())) out.push('on your dodge list');
      const fk = cfg('dodge.fkdr'); const st = cfg('dodge.star');
      if (r.s && fk > 0 && r.s.fkdr >= fk) out.push(`FKDR ${bw.fmtRatio(r.s.fkdr)}`);
      if (r.s && st > 0 && r.s.star >= st) out.push(`${r.s.star}✫`);
      if (cfg('dodge.tagged') && r.tags.length) out.push(r.tags[0].label);
      const enc = api.plugins.get('encounters');
      const met = enc ? enc.recent(r.p.uuid) : 0;
      if (met >= (enc ? enc.threshold() : Infinity)) out.push(`in ${met} of your games`);
      if (cfg('dodge.nicks') && r.nicked && !r.real) out.push('nicked');
      return out;
    }

    function playId() {
      const loc = api.session.locraw();
      return loc && loc.mode && loc.mode !== 'lobby' ? loc.mode.toLowerCase() : lastMode;
    }

    function mapReason() {
      const loc = api.session.locraw();
      return loc && loc.map && list('dodge.maps').includes(loc.map.toLowerCase()) ? `map ${loc.map}` : null;
    }

    /** Leave this pre-game lobby, then (unless /nrq) queue the same mode again. */
    function autododge(why) {
      if (dodged) return;
      dodged = true;
      const mode = playId();
      api.notify({ category: 'queue', message: `§c⚑ Dodging §8(§7${why}§8)${mode && cfg('autododge.requeue') ? ` §8· §7requeue in ${cfg('autododge.requeueDelay')}s, /nrq to stay` : ''}` });
      api.sendCommand('/lobby bedwars');
      if (mode && cfg('autododge.requeue')) {
        requeueTimer = api.timers.setTimeout(() => { requeueTimer = null; api.sendCommand(`/play ${mode}`); }, cfg('autododge.requeueDelay') * 1000);
      }
    }

    /**
     * One compact block:
     *   S » Queue · 8 players · avg [600✫]  [Requeue] [Leave]
     *     [1050✪] P7  15.75 FKDR ⚠
     *     [900✫] P6  13.50 FKDR ⚠
     *   ⚠ Risky: P3, P5 +4 by stats          (hover: who and why)
     * Every line fits the 1.8 chat width, so nothing wraps.
     */
    function send(list, danger, { force = false } = {}) {
      const known = list.filter((r) => r.s);
      const avg = known.length ? Math.round(known.reduce((a, r) => a + r.s.star, 0) / known.length) : null;
      const risky = new Set(danger.map((d) => d.r.p.uuid));
      // Internal mode: a notification in the corner of the game instead of the chat block.
      const sortedForToast = [...list].sort((a, b) => bw.threatIndex(b.s) - bw.threatIndex(a.s)).slice(0, cfg('top'));
      const shown = api.toast({
        icon: danger.length ? 'caution' : 'info',
        title: `Queue · ${list.length + 1} players${avg !== null ? ` · avg ${bw.formatStar(avg)}` : ''}`,
        text: danger.length ? `§fRisky: ${danger.map((d) => d.r.p.name).slice(0, 4).join(', ')}${danger.length > 4 ? ` +${danger.length - 4}` : ''}` : '',
        lines: sortedForToast.map((r) => ({
          tag: r.tags && r.tags[0],
          icon: r.tags && r.tags[0] ? undefined : risky.has(r.p.uuid) ? 'caution' : undefined,
          text: r.s ? `${bw.formatStar(r.s.star)} §f${r.p.name} §7${bw.fmtRatio(r.s.fkdr)} FKDR${r.real ? ` §8(nick: ${r.real}?)` : ''}` : `§8${r.nicked ? '[NICK]' : '[?]'} §f${r.p.name}`,
        })),
      });
      if (shown) {
        if (danger.length && !force) api.sound('note.bass', { pitch: 0.8 });
        return;
      }
      const chat = new ChatBuilder().text(`${PREFIX}${THEME.text}Queue ${THEME.dim}· ${THEME.muted}${list.length + 1} players${avg !== null ? ` ${THEME.dim}· ${THEME.muted}avg ${bw.formatStar(avg)}` : ''}`);
      if (danger.length) {
        const id = playId();
        chat.text('  ');
        if (id) chat.button('Requeue', `/play ${id}`, `${THEME.muted}Runs /play ${id}`, THEME.good).space();
        chat.button('Leave', '/lobby bedwars', `${THEME.muted}Runs /lobby bedwars`, THEME.bad);
      }
      chat.newline();
      const sorted = [...list].sort((a, b) => bw.threatIndex(b.s) - bw.threatIndex(a.s));
      for (const r of sorted.slice(0, cfg('top'))) {
        const name = api.players.formattedName(r.p.name) || r.p.name;
        const flag = risky.has(r.p.uuid) ? ` ${THEME.warn}⚠` : '';
        if (r.s) {
          chat.text(`  ${bw.formatStar(r.s.star)} §r${name}  ${bw.ratioColor(r.s.fkdr)}${bw.fmtRatio(r.s.fkdr)} ${THEME.dim}FKDR${r.real ? ` ${THEME.warn}(nick: ${r.real}?)` : ''}${flag}`,
            { run: `/snully stats ${r.real || r.p.name}`, hover: `${THEME.muted}WLR ${THEME.text}${bw.fmtRatio(r.s.wlr)} ${THEME.dim}· ${THEME.muted}wins ${THEME.text}${r.s.wins}\n${THEME.dim}Click for full stats` }).newline();
        } else {
          chat.text(`  ${THEME.dim}${r.nicked ? '§c[NICK]' : '[?]'} §r${name}${flag}`).newline();
        }
      }
      if (danger.length) {
        // Tags and your dodge list by name; players who are only strong are counted.
        const named = danger.filter((d) => d.r.tags.length || d.why.includes('on your dodge list'));
        const byStats = danger.length - named.length;
        const SEV = { cheater: '§c', sniper: '§6' };
        const names = named.map((d) => `${d.r.tags.length ? SEV[d.r.tags[0].severity] || THEME.warn : THEME.text}${d.r.p.name}`);
        const line = (n) => {
          const extra = [named.length - n ? `+${named.length - n}` : null, byStats ? `${named.length ? '+' : ''}${byStats} by stats` : null].filter(Boolean).join(' ');
          return `${THEME.warn}⚠ Risky: ${names.slice(0, n).join(`${THEME.dim}, `)}${extra ? `${n ? ' ' : ''}${THEME.muted}${extra.replace(/^\+(\d+) \+/, '+$1, +')}` : ''}`;
        };
        let n = names.length;
        while (n > 0 && api.text.textWidth(line(n)) > api.text.CHAT_WIDTH) n--;
        chat.text(line(n), { hover: danger.map((d) => `${THEME.text}${d.r.p.name} ${THEME.dim}· ${THEME.warn}${d.why.join(', ')}`).join('\n') });
        if (!force) api.sound('note.bass', { pitch: 0.8 });
      }
      api.chat(chat.toJSON());
    }

    function evaluate({ force = false } = {}) {
      timer = null;
      if (!force && !inQueue()) return;
      const lobby = rows();
      if (!force && cfg('autododge.enabled') && mapReason()) { autododge(mapReason()); return; }
      if (!lobby.length) { if (force) api.notice(`${THEME.muted}Nobody else is in this queue yet.`); return; }
      const pending = lobby.filter((r) => r.s === undefined && !r.nicked).length;
      if (!force && pending > lobby.length * 0.3 && retries < 3) { retries++; schedule(2000); return; }
      retries = 0;
      const exempt = nododge();
      const danger = lobby.map((r) => ({ r, why: reasons(r) })).filter((d) => d.why.length && !exempt[d.r.p.name.toLowerCase()] && !inMyParty(d.r.p.name));
      const map = mapReason();
      if (!force && cfg('autododge.enabled') && inQueue() && (danger.length || map)) {
        autododge(map || `${danger[0].r.p.name}: ${danger[0].why.join(', ')}`);
        return;
      }
      const fresh = danger.filter((d) => !warned.has(d.r.p.uuid));
      if (force || (!summarized && cfg('summary') && lobby.length >= 1) || fresh.length) {
        summarized = true;
        for (const d of danger) warned.add(d.r.p.uuid);
        send(lobby, force ? danger : (fresh.length ? danger : []), { force });
      }
    }

    function schedule(ms = 3500) {
      if (timer) return;
      timer = api.timers.setTimeout(() => evaluate(), ms);
    }

    api.on('player:join', () => { if (inQueue()) schedule(); });
    api.on('locraw', () => { if (inQueue()) schedule(); });
    api.on('world:change', () => { summarized = false; warned.clear(); retries = 0; dodged = false; });
    api.on('locraw', (loc) => { if (loc && loc.gametype === 'BEDWARS' && loc.mode && loc.mode !== 'lobby') lastMode = loc.mode.toLowerCase(); });
    api.on('bedwars:game-start', () => { if (timer) { api.timers.clear(timer); timer = null; } });

    api.commands.register({
      name: 'queue', root: true, aliases: ['q'], description: 'Summary of your BedWars queue',
      handler: () => evaluate({ force: true }),
    });

    api.commands.register({
      name: 'autododge', root: true, usage: '[on|off]', description: 'Turn autododge on or off',
      handler(ctx) {
        const arg = (ctx.argv[0] || '').toLowerCase();
        const on = arg === 'on' ? true : arg === 'off' ? false : !cfg('autododge.enabled');
        api.config.set('autododge.enabled', on);
        ctx.success(`Autododge ${on ? 'on' : 'off'}.${on ? ' Rules: /snully config queue-stats' : ''}`);
      },
    });
    api.commands.quick('autododge', 'autododge', { root: true });

    api.commands.register({
      name: 'nododge', root: true, usage: '[player] [time]', description: 'Never dodge a player for a while (default 24h)',
      handler(ctx) {
        const all = nododge();
        if (!ctx.argv[0]) {
          const names = Object.entries(all);
          if (!names.length) return ctx.reply(`${THEME.muted}Nobody is on your no-dodge list.`);
          return ctx.reply(`${THEME.muted}No-dodge: ${names.map(([n, u]) => `${THEME.text}${n} ${THEME.dim}(${Math.ceil((u - Date.now()) / 3600000)}h)`).join(`${THEME.muted}, `)}`);
        }
        const name = ctx.argv[0].toLowerCase();
        if (all[name] && !ctx.argv[1]) { delete all[name]; api.storage.set('nododge', all); return ctx.success(`${ctx.argv[0]} can be dodged again.`); }
        const m = /^(\d+)([hms]?)$/i.exec(ctx.argv[1] || '24h');
        if (!m) return ctx.error('Time looks like 24h, 30m or 90s.');
        const ms = Number(m[1]) * ({ h: 3600000, m: 60000, s: 1000 }[(m[2] || 'h').toLowerCase()]);
        all[name] = Date.now() + ms;
        api.storage.set('nododge', all);
        ctx.success(`Won't dodge ${ctx.argv[0]} for ${ctx.argv[1] || '24h'}.`);
      },
    });
    api.commands.quick('nododge', 'nododge', { root: true });

    api.commands.register({
      name: 'nrq', root: true, description: 'Stay in the lobby instead of queueing again after a dodge',
      handler(ctx) {
        if (!requeueTimer) return ctx.reply(`${THEME.muted}No requeue is pending.`);
        api.timers.clear(requeueTimer);
        requeueTimer = null;
        ctx.success('Requeue cancelled.');
      },
    });
    api.commands.quick('nrq', 'nrq', { root: true });

    api.commands.register({
      name: 'rq', root: true, description: 'Queue the same BedWars mode again',
      handler(ctx) {
        const mode = playId();
        if (!mode) return ctx.error('Snully has not seen you in a BedWars game yet.');
        if (!api.sendCommand(`/play ${mode}`)) ctx.error('Wait a moment and try again.');
      },
    });
    api.commands.quick('rq', 'rq', { root: true });

    api.ui.status(() => [
      { label: 'In a queue', value: inQueue() ? 'yes' : 'no' },
      { label: 'Autododge', value: cfg('autododge.enabled') ? 'on' : 'off' },
    ]);
    return { evaluate: () => evaluate({ force: true }) };
  },
};
