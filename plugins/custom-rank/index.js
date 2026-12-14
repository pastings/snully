'use strict';
// Custom Rank — shows a rank of your choice instead of your Hypixel rank, in chat and tab.
// Only you see it: Snully changes what your game displays, never what Hypixel or other players see.
//
//   /lrank set <text>     e.g. /lrank set [GOD]
//   /lrank color <code>   e.g. /lrank color &d
//   /lrank toggle

const CODE = /^&?([0-9a-fk-or])$/i;

module.exports = {
  meta: {
    name: 'custom-rank',
    displayName: 'Custom Rank',
    version: '1.0.0',
    author: 'Snully',
    description: 'Your own rank text and colour in place of your Hypixel rank, in chat and tab. Only you see it.',
    snully: '>=1.0.0',
    permissions: ['packets.modify', 'players.decorate'],
  },

  config: [
    {
      title: 'Rank',
      description: 'Only shown on your screen. Other players still see your real Hypixel rank.',
      settings: [
        { key: 'enabled', type: 'toggle', label: 'Show my custom rank', default: false },
        { key: 'text', type: 'text', label: 'Rank text', default: '[SNULLY]', maxLength: 32 },
        { key: 'color', type: 'text', label: 'Colour code', description: 'A Minecraft colour code such as &d or &6&l.', default: '&d', maxLength: 8 },
      ],
    },
  ],

  setup(api) {
    const { THEME } = api.text;
    const cfg = (k) => api.config.get(k);

    function rank() {
      const color = String(cfg('color') || '').replace(/&([0-9a-fk-or])/gi, '§$1');
      const text = String(cfg('text') || '').replace(/&([0-9a-fk-or])/gi, '§$1').trim();
      return text ? `${color}${text}` : null;
    }

    const me = () => api.session.info().username;

    /** Rewrite the visible text of a chat component, part by part (click and hover events stay). */
    function walk(c, name, r) {
      if (typeof c === 'string') return api.text.replaceRank(c, name, r, { onlyChatLine: true }) ?? c;
      if (Array.isArray(c)) return c.map((x) => walk(x, name, r));
      if (!c || typeof c !== 'object') return c;
      const out = { ...c };
      if (typeof out.text === 'string') out.text = api.text.replaceRank(out.text, name, r, { onlyChatLine: true }) ?? out.text;
      if (Array.isArray(out.extra)) out.extra = out.extra.map((x) => walk(x, name, r));
      return out;
    }

    function rewriteChat(json) {
      const name = me(); const r = rank();
      if (!cfg('enabled') || !name || !r || typeof json !== 'string' || !json.includes(name)) return null;
      let parsed;
      try { parsed = JSON.parse(json); } catch { return null; }
      // Most Hypixel lines carry the whole "[MVP+] Name: message" in one text part; when the
      // rank and name are split over parts, flatten that line so the rank can still be swapped.
      let next = walk(parsed, name, r);
      if (JSON.stringify(next) === json) {
        const legacy = api.text.componentToLegacy(parsed);
        const swapped = api.text.replaceRank(legacy, name, r, { onlyChatLine: true });
        if (!swapped) return null;
        next = { text: swapped };
      }
      const out = JSON.stringify(next);
      return out === json ? null : out;
    }

    api.intercept('chat', (packet) => {
      if (packet.data.position === 2) return;
      const next = rewriteChat(packet.data.message);
      if (next) { packet.data.message = next; packet.markModified(); }
    }, { priority: -500 });

    function decorateSelf() {
      const info = api.session.info();
      if (!info.uuid) return;
      const r = rank();
      if (cfg('enabled') && r) api.displayNames.set(info.uuid, { rank: r, priority: 50 });
      else api.displayNames.clear(info.uuid);
    }

    api.on('player:join', (p) => { if (p && p.uuid === api.session.info().uuid) decorateSelf(); });
    api.on('world:change', () => api.timers.setTimeout(decorateSelf, 500));
    api.config.onChange(decorateSelf);

    const show = (ctx) => ctx.reply(`${THEME.muted}Custom rank ${cfg('enabled') ? `${THEME.good}on` : `${THEME.bad}off`}${THEME.muted}: ${rank() || '(none)'}§r\n  ${THEME.dim}/lrank set <text> · color <&code> · toggle`);

    api.commands.register({ name: 'show', default: true, description: 'Show your custom rank', handler: show });
    api.commands.register({
      name: 'set', usage: '<text>', description: 'Set the rank text (& colour codes work)',
      handler(ctx) {
        const text = ctx.argv.join(' ').trim();
        if (!text || text.length > 32) return ctx.error('Give a rank of up to 32 characters, e.g. /lrank set [GOD]');
        api.config.set('text', text);
        if (!cfg('enabled')) api.config.set('enabled', true);
        show(ctx);
      },
    });
    api.commands.register({
      name: 'color', aliases: ['colour'], usage: '<&code>', description: 'Set the rank colour, e.g. &d',
      handler(ctx) {
        const codes = ctx.argv.join('').split(/(?=&)/).filter(Boolean);
        if (!codes.length || !codes.every((c) => CODE.test(c))) return ctx.error('Use colour codes like &d, &6 or &c&l.');
        api.config.set('color', codes.map((c) => `&${CODE.exec(c)[1]}`).join(''));
        show(ctx);
      },
    });
    api.commands.register({
      name: 'toggle', description: 'Turn your custom rank on or off',
      handler(ctx) { api.config.set('enabled', !cfg('enabled')); show(ctx); },
    });
    api.commands.shortcut('lrank');

    decorateSelf();
    return { onDisable() { api.displayNames.clearAll(); } };
  },
};
