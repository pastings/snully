'use strict';
// Nick Detection — flags nicked players and, where the evidence allows, names who they probably are.
//
// Evidence used (all from packets Hypixel already sends):
//  1. Hypixel gives nicked players version-1 UUIDs (real accounts use version 4).
//  2. Every player's skin comes with a Mojang-signed texture blob that names the account
//     the skin belongs to (profileName/profileId) and when it was signed (timestamp).
//     A player who nicks but keeps their own skin therefore still carries their real name.
//     A player using one of Hypixel's random nick skins carries the name of whoever owned that skin,
//     which is NOT them. Snully cannot tell these apart with certainty, so it:
//       - learns skins that show up on several different nicks (a shared nick skin → rejected),
//       - weighs how recently the texture was signed,
//       - always shows a confidence level, and lets you confirm or reject a result.

const DAY = 86400000;

module.exports = {
  meta: {
    name: 'nicks',
    displayName: 'Nick Detection',
    version: '1.0.0',
    author: 'Snully',
    description: 'Detects nicked players and shows who they probably are, with a confidence level. Never guesses without evidence.',
    snully: '>=1.0.0',
    permissions: ['players.decorate'],
  },

  config: [
    {
      title: 'Alerts',
      settings: [
        { key: 'alerts', type: 'toggle', label: 'Alert when a nicked player joins', default: true },
        { key: 'alertUnresolved', type: 'toggle', label: 'Also alert when the real name is unknown', default: true },
      ],
    },
    {
      title: 'Display',
      settings: [
        { key: 'tab', type: 'toggle', label: 'Label nicked players in tab', default: true },
        { key: 'showPossible', type: 'toggle', label: 'Show low-confidence names (marked with ?)', default: true },
        { key: 'freshDays', type: 'number', label: 'Skin signed within (days) counts as fresh', default: 3, min: 1, max: 60 },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading } = api.text;
    const store = api.storage;
    /** nick name -> resolution for players currently/recently seen */
    const current = new Map();
    const alerted = new Set();

    // Persistent data
    //  skins:     skinHash -> { nicks: [nick names], owner }
    //  verdicts:  `${nick}|${skinHash}` -> 'confirmed' | 'rejected'
    //  history:   [{ nick, realName, realUuid, confidence, at }]
    if (!store.get('skins')) store.set('skins', {});
    if (!store.get('verdicts')) store.set('verdicts', {});
    if (!store.get('history')) store.set('history', []);

    function parseTextures(entry) {
      const prop = (entry.properties || []).find((p) => p.name === 'textures');
      if (!prop || !prop.value) return null;
      try {
        const t = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8'));
        const url = t.textures && t.textures.SKIN && t.textures.SKIN.url;
        return {
          profileName: t.profileName || null,
          profileId: t.profileId || null,
          timestamp: Number(t.timestamp) || null,
          skinHash: url ? url.split('/').pop() : null,
          signed: !!prop.signature,
        };
      } catch {
        return null;
      }
    }

    function dashed(id) {
      const u = String(id).replace(/-/g, '');
      return u.length === 32 ? `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20)}` : null;
    }

    /** Decide what the evidence supports. */
    function analyse(entry) {
      const tex = parseTextures(entry);
      const base = { nick: entry.name, uuid: entry.uuid, at: Date.now(), reasons: [] };
      if (!tex) return { ...base, confidence: 'unresolved', reasons: ['no skin data was sent'] };
      if (!tex.skinHash) return { ...base, confidence: 'unresolved', reasons: ['uses a default skin'] };

      const skins = store.get('skins');
      const s = skins[tex.skinHash] || { nicks: [], owner: tex.profileName };
      if (!s.nicks.includes(entry.name)) s.nicks = [...s.nicks, entry.name].slice(-10);
      skins[tex.skinHash] = s;
      store.set('skins', skins);

      const verdict = store.get('verdicts')[`${entry.name}|${tex.skinHash}`];
      const candidate = tex.profileName && tex.profileName.toLowerCase() !== entry.name.toLowerCase() ? tex.profileName : null;
      const out = { ...base, skinHash: tex.skinHash, realName: candidate, realUuid: candidate ? dashed(tex.profileId) : null, signedAt: tex.timestamp };
      if (!candidate) return { ...out, confidence: 'unresolved', reasons: ['the skin does not name another account'] };
      if (verdict === 'rejected') return { ...out, realName: null, realUuid: null, confidence: 'unresolved', reasons: ['you rejected this match'] };
      if (verdict === 'confirmed') return { ...out, confidence: 'likely', reasons: ['you confirmed this match'] };

      const shared = s.nicks.length > 1;
      if (shared) {
        return { ...out, realName: null, realUuid: null, confidence: 'unresolved', reasons: [`skin seen on ${s.nicks.length} different nicks — a shared nick skin owned by ${tex.profileName}`] };
      }
      const fresh = tex.timestamp && Date.now() - tex.timestamp < api.config.get('freshDays') * DAY;
      if (tex.signed && fresh) {
        out.confidence = 'likely';
        out.reasons.push(`skin belongs to ${candidate}`, 'texture signed recently (looks like their own skin)');
      } else {
        out.confidence = 'possible';
        out.reasons.push(`skin belongs to ${candidate}`, tex.signed ? 'texture is old — could be a random nick skin' : 'texture is unsigned');
      }
      return out;
    }

    function label(r) {
      if (r.confidence === 'likely') return ` §8(§6${r.realName}§8)`;
      if (r.confidence === 'possible' && api.config.get('showPossible')) return ` §8(§e${r.realName}?§8)`;
      return ' §c[NICK]';
    }

    function apply(r) {
      if (!api.config.get('tab')) { api.displayNames.clear(r.uuid); return; }
      api.displayNames.set(r.uuid, { suffix: label(r), priority: 20 });
    }

    function handle(entry) {
      if (entry.uuid.charAt(14) !== '1') return;
      const r = analyse(entry);
      current.set(entry.name.toLowerCase(), r);
      if (r.realName) api.chatHover.addName(entry.name);
      apply(r);
      if (r.realName) {
        const h = store.get('history');
        h.push({ nick: r.nick, realName: r.realName, realUuid: r.realUuid, confidence: r.confidence, at: r.at });
        store.set('history', h.slice(-300));
        api.emit('nicks:resolved', { name: r.nick, realName: r.realName, realUuid: r.realUuid, confidence: r.confidence });
      }
      alert(r);
    }

    function alert(r) {
      if (!api.config.get('alerts') || alerted.has(r.uuid)) return;
      if (r.confidence === 'unresolved' && !api.config.get('alertUnresolved')) return;
      if (r.confidence === 'possible' && !api.config.get('showPossible')) return;
      alerted.add(r.uuid);
      const who = api.players.formattedName(r.nick);
      const why = `§7${r.reasons.join('\n§7')}`;
      let msg;
      if (r.confidence === 'likely') msg = `${who}§r §7is nicked — probably §6${r.realName}`;
      else if (r.confidence === 'possible') msg = `${who}§r §7is nicked — possibly §e${r.realName} §8(low confidence)`;
      else msg = `${who}§r §7is nicked §8(real name unknown)`;
      const extra = new ChatBuilder().text('§8[§7why§8]', { hover: why });
      if (r.realName) {
        extra.space().button('stats', `/snully stats ${r.realName}`, `§7Stats of ${r.realName}`)
          .space().button('✔', `/snully nicks confirm ${r.nick}`, '§7Mark this match as correct', '§a')
          .space().button('✖', `/snully nicks reject ${r.nick}`, '§7Mark this match as wrong', '§c');
      }
      api.notify({ category: 'nicks', message: msg, component: extra.toJSON() });
    }

    api.on('player:join', handle);
    api.on('player:leave', (p) => { if (p.uuid.charAt(14) === '1') current.delete(p.name.toLowerCase()); });
    api.on('world:change', () => { current.clear(); alerted.clear(); });
    api.config.onChange(() => { for (const r of current.values()) apply(r); });

    api.chatHover.provide((name) => {
      const r = current.get(name.toLowerCase());
      if (!r) return null;
      const head = r.realName ? `§6✎ Nicked — ${r.confidence === 'likely' ? 'probably' : 'possibly'} §f${r.realName}` : '§6✎ Nicked §8(unknown)';
      return { hover: `${head}\n§8${r.reasons.join('\n')}` };
    });

    function verdict(ctx, kind) {
      const r = current.get(ctx.argv[0].toLowerCase());
      if (!r || !r.skinHash) return ctx.error(`${ctx.argv[0]} is not a nicked player in this lobby.`);
      const v = store.get('verdicts');
      v[`${r.nick}|${r.skinHash}`] = kind;
      store.set('verdicts', v);
      const entry = api.players.get(r.nick);
      if (entry) { alerted.add(entry.uuid); handle(entry); }
      ctx.success(kind === 'confirmed' ? `Confirmed ${r.nick} as ${r.realName}.` : `Rejected the match for ${r.nick}.`);
    }

    api.commands.register({
      name: 'list', default: true, description: 'Nicked players in this lobby',
      handler(ctx) {
        if (!current.size) return ctx.reply(`${THEME.muted}No nicked players in this lobby.`);
        const chat = new ChatBuilder().text(heading(`Nicked players`)).newline();
        for (const r of current.values()) {
          const conf = { likely: '§aprobably', possible: '§epossibly', unresolved: '§8unknown' }[r.confidence];
          chat.text(`  ${THEME.text}${r.nick} ${THEME.dim}→ ${r.realName ? `${THEME.accent}${r.realName} ` : ''}${conf}`, { hover: `§7${r.reasons.join('\n§7')}` }).newline();
        }
        ctx.chat(chat.text(LINE).toJSON());
      },
    });
    api.commands.register({ name: 'confirm', usage: '<nick>', description: 'Mark a nick match as correct', complete: () => [...current.values()].map((r) => r.nick), handler: (ctx) => verdict(ctx, 'confirmed') });
    api.commands.register({ name: 'reject', usage: '<nick>', description: 'Mark a nick match as wrong', complete: () => [...current.values()].map((r) => r.nick), handler: (ctx) => verdict(ctx, 'rejected') });
    api.commands.register({
      name: 'skin', usage: '<player>', description: 'Show the skin evidence for any player',
      handler(ctx) {
        const p = api.players.get(ctx.argv[0]);
        if (!p) return ctx.error(`${ctx.argv[0]} is not in the tab list.`);
        const t = parseTextures(p);
        if (!t) return ctx.error('No skin data for that player.');
        const s = t.skinHash ? store.get('skins')[t.skinHash] : null;
        ctx.reply(`${THEME.text}${p.name}${THEME.dim}: skin of ${THEME.accent}${t.profileName || '?'}${THEME.dim}, signed ${t.timestamp ? new Date(t.timestamp).toLocaleString() : 'never'}${s ? `, seen on ${s.nicks.length} nick(s)` : ''}, UUID v${p.uuid.charAt(14)}`);
      },
    });

    api.ui.panel({
      id: 'history',
      title: 'Recent nick detections',
      columns: ['Nick', 'Probably', 'Confidence', 'Seen'],
      rows: () => store.get('history').slice().reverse().map((h, i) => ({
        id: String(i), cells: [h.nick, h.realName || '—', h.confidence, new Date(h.at).toLocaleString()],
      })),
      rowActions: [],
      onAction() { throw new Error('No actions'); },
    });

    api.ui.status(() => [
      { label: 'Nicks here', value: current.size },
      { label: 'Known nick skins', value: Object.values(store.get('skins')).filter((s) => s.nicks.length > 1).length },
    ]);

    for (const p of api.players.list()) handle(p);

    return {
      /** Resolution for a nick name, or null. */
      resolve: (name) => current.get(String(name).toLowerCase()) || null,
      analyse,
      onDisable() { api.displayNames.clearAll(); },
    };
  },
};
