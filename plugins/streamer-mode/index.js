'use strict';
// Streamer Mode — hides your name (and optionally your party members' names) on your own
// screen: in chat, titles and the tab list. Handy for recording or streaming.
// Nametags above other players' heads cannot be renamed safely in 1.8, so they stay as they are.

module.exports = {
  meta: {
    name: 'streamer-mode',
    displayName: 'Streamer Mode',
    version: '1.0.0',
    author: 'Snully',
    description: 'Hide your own and your party members\' names in chat, titles and the tab list (only on your screen).',
    snully: '>=1.0.0',
    permissions: ['packets.modify', 'players.decorate'],
    optionalDependencies: { party: '>=1.0.0' },
  },

  config: [
    {
      title: 'Streamer mode',
      description: 'Off by default. Changes only what you see; other players see nothing different.',
      settings: [
        { key: 'enabled', type: 'toggle', label: 'Streamer mode', default: false },
        { key: 'self', type: 'text', label: 'Show your name as', default: 'You', maxLength: 16 },
        { key: 'party', type: 'toggle', label: 'Hide party members too', default: true },
        { key: 'partyName', type: 'text', label: 'Show party members as', default: 'Party Member', maxLength: 16 },
      ],
    },
  ],

  setup(api) {
    const cfg = (k) => api.config.get(k);
    let cachedKey = '';
    let cachedRe = null;
    let replaced = 0;

    /** name -> replacement */
    function names() {
      const out = new Map();
      if (!cfg('enabled')) return out;
      const me = api.session.info().username;
      if (me) out.set(me, cfg('self') || 'You');
      const party = cfg('party') && api.plugins.get('party');
      if (party) {
        const snap = party.get();
        for (const n of snap.members || []) if (n !== me) out.set(n, cfg('partyName') || 'Party Member');
      }
      return out;
    }

    function regex(map) {
      const key = [...map.keys()].sort().join('|');
      if (key !== cachedKey) {
        cachedKey = key;
        cachedRe = key ? new RegExp(`(?<!(?<!\\u00a7)[A-Za-z0-9_])(${[...map.keys()].sort((a, b) => b.length - a.length).join('|')})(?![A-Za-z0-9_])`, 'gi') : null;
      }
      return cachedRe;
    }

    function replaceIn(text, map, re) {
      if (typeof text !== 'string' || !re) return text;
      const lower = new Map([...map].map(([k, v]) => [k.toLowerCase(), v]));
      return text.replace(re, (m) => lower.get(m.toLowerCase()) ?? m);
    }

    /** Replace names in every visible text of a JSON chat component (not in click commands). */
    function walk(c, map, re) {
      if (typeof c === 'string') return replaceIn(c, map, re);
      if (Array.isArray(c)) return c.map((x) => walk(x, map, re));
      if (!c || typeof c !== 'object') return c;
      const out = { ...c };
      if (typeof out.text === 'string') out.text = replaceIn(out.text, map, re);
      if (Array.isArray(out.with)) out.with = out.with.map((x) => walk(x, map, re));
      if (Array.isArray(out.extra)) out.extra = out.extra.map((x) => walk(x, map, re));
      if (out.hoverEvent && out.hoverEvent.value !== undefined) out.hoverEvent = { ...out.hoverEvent, value: walk(out.hoverEvent.value, map, re) };
      return out;
    }

    function rewrite(json) {
      const map = names();
      const re = regex(map);
      if (!re) return null;
      let parsed;
      try { parsed = JSON.parse(json); } catch { return null; }
      const next = JSON.stringify(walk(parsed, map, re));
      return next === json ? null : next;
    }

    // Runs last, after Snully's own chat decorations.
    api.intercept('chat', (packet) => {
      const next = rewrite(packet.data.message);
      if (next) { packet.data.message = next; packet.markModified(); replaced++; }
    }, { priority: -1000 });

    api.intercept('title', (packet) => {
      if (typeof packet.data.text !== 'string') return;
      const next = rewrite(packet.data.text);
      if (next) { packet.data.text = next; packet.markModified(); }
    }, { priority: -1000 });

    function applyTab() {
      api.displayNames.clearAll();
      for (const [name, alias] of names()) {
        const p = api.players.get(name);
        if (p) api.displayNames.set(p.uuid, { name: alias, priority: 100 });
      }
    }

    api.on('player:join', (p) => { if (names().has(p.name)) applyTab(); });
    api.on('party:update', applyTab);
    api.config.onChange(applyTab);

    api.commands.register({
      name: 'toggle', default: true, description: 'Turn streamer mode on or off',
      handler(ctx) {
        api.config.set('enabled', !cfg('enabled'));
        ctx.success(`Streamer mode ${cfg('enabled') ? 'on' : 'off'}.`);
      },
    });
    api.commands.shortcut('streamer');

    api.ui.status(() => [{ label: 'Active', value: cfg('enabled') ? 'yes' : 'no' }, { label: 'Messages changed', value: replaced }]);
    applyTab();
    return { onDisable() { api.displayNames.clearAll(); } };
  },
};
