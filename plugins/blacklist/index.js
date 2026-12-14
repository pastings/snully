'use strict';
// Blacklist — your own player tags and notes, with lobby alerts and shareable lists.
const fs = require('fs');
const path = require('path');
const os = require('os');

const BUILTIN_TAGS = {
  suspicious: { label: 'Suspicious', color: '§e', alert: true },
  cheater: { label: 'Known Cheater', color: '§c', alert: true },
  teammate: { label: 'Previous Teammate', color: '§a', alert: false },
  avoid: { label: 'Avoid', color: '§6', alert: true },
};

module.exports = {
  meta: {
    name: 'blacklist',
    displayName: 'Blacklist',
    version: '1.0.0',
    author: 'Snully',
    description: 'Tag players, keep notes and get alerted when they join your lobby. Tags are your own judgement, never verified facts.',
    snully: '>=1.0.0',
    permissions: ['players.decorate'],
  },

  config: [
    {
      title: 'Display',
      settings: [
        { key: 'tab', type: 'toggle', label: 'Show tags in the tab list', default: true },
        { key: 'hover', type: 'toggle', label: 'Show tags and notes when hovering names in chat', default: true },
      ],
    },
    {
      title: 'Alerts',
      settings: [
        { key: 'alerts', type: 'toggle', label: 'Alert when a tagged player joins your lobby', default: true },
        { key: 'alertCommunity', type: 'toggle', label: 'Also alert for imported (community) entries', default: true },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading } = api.text;
    const store = api.storage;
    if (!store.get('players')) store.set('players', {});
    if (!store.get('tags')) store.set('tags', {});
    const alerted = new Set();

    const tags = () => ({ ...BUILTIN_TAGS, ...store.get('tags', {}) });
    const players = () => store.get('players', {});

    function find(nameOrUuid, uuid) {
      const all = players();
      const u = uuid ? uuid.replace(/-/g, '').toLowerCase() : null;
      if (u) for (const [k, e] of Object.entries(all)) if (e.uuid && e.uuid.replace(/-/g, '').toLowerCase() === u) return [k, e];
      const n = String(nameOrUuid).toLowerCase();
      for (const [k, e] of Object.entries(all)) if (e.name.toLowerCase() === n) return [k, e];
      return null;
    }

    function tagBadge(id) {
      const t = tags()[id];
      return t ? `${t.color}${t.label}` : `§7${id}`;
    }

    function describe(e) {
      const lines = [`§8⚑ ${e.tags.map(tagBadge).join('§8, ')}`];
      if (e.note) lines.push(`§7“§f${e.note}§7”`);
      lines.push(e.source === 'community'
        ? `§8Imported from ${e.sourceName || 'a shared list'} — unverified`
        : `§8Your tag · ${new Date(e.updatedAt).toLocaleDateString()}`);
      return lines.join('\n');
    }

    async function add(name, tagId, note, ctx) {
      const all = players();
      const tab = api.players.get(name);
      let uuid = tab && tab.uuid.charAt(14) === '4' ? tab.uuid : null;
      let realName = tab ? tab.name : name;
      if (!uuid && !tab) {
        try {
          const prof = await api.mojang.lookup(name);
          if (prof) { uuid = prof.uuid; realName = prof.name; }
        } catch { /* keep the name only */ }
      }
      const found = find(realName, uuid);
      const key = found ? found[0] : (uuid || realName.toLowerCase());
      const now = Date.now();
      const e = found ? found[1] : { name: realName, uuid, tags: [], note: '', addedAt: now, source: 'personal' };
      e.name = realName;
      if (uuid) e.uuid = uuid;
      if (tagId && !e.tags.includes(tagId)) e.tags.push(tagId);
      if (note !== undefined && note !== null) e.note = String(note).slice(0, 200);
      if (!e.tags.length) e.tags.push('avoid');
      e.source = 'personal'; // editing an imported entry makes it yours
      e.updatedAt = now;
      all[key] = e;
      store.set('players', all);
      refresh(realName);
      if (ctx) ctx.success(`${realName} → ${e.tags.map(tagBadge).join('§a, ')}${e.note ? ` §7(${e.note})` : ''}`);
      return e;
    }

    function remove(name) {
      const found = find(name);
      if (!found) return false;
      const all = players();
      delete all[found[0]];
      store.set('players', all);
      refresh(found[1].name, found[1].uuid);
      return found[1];
    }

    function refresh(name, uuid) {
      const p = api.players.get(name) || (uuid && api.players.get(uuid));
      if (p) decorate(p);
    }

    function entryFor(p) {
      const f = find(p.name, p.uuid.charAt(14) === '4' ? p.uuid : null);
      return f ? f[1] : null;
    }

    function decorate(p) {
      const e = entryFor(p);
      if (!e || !api.config.get('tab')) { api.displayNames.clear(p.uuid); return; }
      const t = tags()[e.tags[0]];
      const color = t ? t.color : '§7';
      const mark = e.source === 'community' ? '?' : '';
      const g = api.icons && api.icons.glyph('blacklist');
      api.displayNames.set(p.uuid, { suffix: g ? ` §f${g}${mark ? '§8?' : ''}` : ` ${color}⚑${mark}§8[${color}${t ? t.label : e.tags[0]}§8]`, priority: 30 });
    }

    /** Your own party isn't a threat: no warnings about its members (Party module setting). */
    const inMyParty = (name) => { const pt = api.plugins.get('party'); return !!(pt && pt.ignores && pt.ignores(name)); };

    function maybeAlert(p) {
      const e = entryFor(p);
      if (!e || !api.config.get('alerts') || inMyParty(p.name)) return;
      // The Cheater Tags recap already lists your own tags together with Urchin/Seraph ones.
      const recap = api.plugins.get('cheater-tags');
      if (recap && recap.recapsLocal()) return;
      if (e.source === 'community' && !api.config.get('alertCommunity')) return;
      if (!e.tags.some((id) => (tags()[id] || { alert: true }).alert)) return;
      if (alerted.has(p.uuid)) return;
      alerted.add(p.uuid);
      const source = e.source === 'community' ? ' §8(community, unverified)' : '';
      api.notify({
        category: 'blacklist',
        title: `${tagBadge(e.tags[0])}`,
        message: `${api.players.formattedName(p.name)}§r §7is in your lobby: ${e.tags.map(tagBadge).join('§7, ')}${e.note ? ` §7— ${e.note}` : ''}${source}`,
        component: new ChatBuilder()
          .button('note', `/snully note ${p.name} `, '§7Edit the note').space()
          .button('remove', `/snully unblacklist ${p.name}`, '§7Remove from blacklist', '§c').toJSON(),
      });
    }

    api.on('player:join', (p) => { decorate(p); maybeAlert(p); });
    api.on('world:change', () => alerted.clear());
    // Internal mode switched on/off: tab badges become icons (or text again).
    api.on('tags:changed', () => { for (const p of api.players.list()) decorate(p); });
    api.config.onChange(() => { for (const p of api.players.list()) decorate(p); });

    api.chatHover.provide((name) => {
      if (!api.config.get('hover')) return null;
      const p = api.players.get(name);
      const e = p ? entryFor(p) : (find(name) || [])[1];
      return e ? { hover: describe(e) } : null;
    });

    const tagIds = () => Object.keys(tags());

    // ── commands ──
    api.commands.register({
      name: 'blacklist', root: true, aliases: ['bl'], usage: '[player] [tag] [note...]',
      description: 'Tag a player (no args: list your blacklist)',
      complete: (i) => (i === 0 ? api.players.list().map((p) => p.name) : i === 1 ? tagIds() : []),
      async handler(ctx) {
        if (!ctx.argv.length) return list(ctx);
        const [name, maybeTag, ...rest] = ctx.argv;
        if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return ctx.error('That is not a valid Minecraft name.');
        let tagId = 'avoid';
        let note = rest.join(' ');
        if (maybeTag) {
          if (tags()[maybeTag.toLowerCase()]) tagId = maybeTag.toLowerCase();
          else note = [maybeTag, ...rest].join(' ');
        }
        await add(name, tagId, note || undefined, ctx);
      },
    });

    api.commands.register({
      name: 'unblacklist', root: true, aliases: ['unbl'], usage: '<player>', description: 'Remove a player from your blacklist',
      complete: () => Object.values(players()).map((e) => e.name),
      handler(ctx) {
        const e = remove(ctx.argv[0]);
        if (!e) return ctx.error(`${ctx.argv[0]} is not on your blacklist.`);
        ctx.success(`Removed ${e.name}.`);
      },
    });

    api.commands.register({
      name: 'tag', root: true, usage: '<player> <tag>', description: 'Add a tag to a player',
      complete: (i) => (i === 0 ? api.players.list().map((p) => p.name) : tagIds()),
      async handler(ctx) {
        const [name, tagId] = ctx.argv;
        if (!tags()[tagId.toLowerCase()]) return ctx.error(`Unknown tag. Tags: ${tagIds().join(', ')} (create one with /snully tags create)`);
        await add(name, tagId.toLowerCase(), undefined, ctx);
      },
    });

    api.commands.register({
      name: 'untag', root: true, usage: '<player> <tag>', description: 'Remove one tag from a player',
      complete: (i, p, args) => (i === 0 ? Object.values(players()).map((e) => e.name) : ((find(args[0]) || [])[1]?.tags || [])),
      handler(ctx) {
        const found = find(ctx.argv[0]);
        if (!found) return ctx.error(`${ctx.argv[0]} is not on your blacklist.`);
        const e = found[1];
        e.tags = e.tags.filter((t) => t !== ctx.argv[1].toLowerCase());
        if (!e.tags.length) { remove(e.name); return ctx.success(`Removed ${e.name} (no tags left).`); }
        store.save();
        refresh(e.name, e.uuid);
        ctx.success(`${e.name}: ${e.tags.map(tagBadge).join('§a, ')}`);
      },
    });

    api.commands.register({
      name: 'note', root: true, usage: '<player> [note...]', description: 'Set or clear your note on a player',
      complete: () => api.players.list().map((p) => p.name),
      async handler(ctx) {
        const [name, ...rest] = ctx.argv;
        const found = find(name);
        if (!found && !rest.length) return ctx.error(`${name} has no note.`);
        if (found) {
          found[1].note = rest.join(' ').slice(0, 200);
          found[1].updatedAt = Date.now();
          found[1].source = 'personal';
          store.save();
          refresh(found[1].name, found[1].uuid);
          return ctx.success(rest.length ? `Note saved for ${found[1].name}.` : `Note cleared for ${found[1].name}.`);
        }
        await add(name, null, rest.join(' '), ctx);
      },
    });

    api.commands.register({
      name: 'tags', root: true, usage: '[create|delete] [id] [color] [label...]', description: 'List or manage tag categories',
      complete: (i) => (i === 0 ? ['create', 'delete'] : i === 2 ? ['red', 'gold', 'yellow', 'green', 'aqua', 'blue', 'purple', 'gray'] : []),
      handler(ctx) {
        const [action, id, color, ...label] = ctx.argv;
        if (!action) {
          const chat = new ChatBuilder().text(heading(`Tags`)).newline();
          for (const [tid, t] of Object.entries(tags())) {
            const n = Object.values(players()).filter((e) => e.tags.includes(tid)).length;
            chat.text(`  ${t.color}■ ${THEME.text}${t.label} ${THEME.dim}${tid} · ${n} players${BUILTIN_TAGS[tid] ? '' : ' · custom'}${t.alert ? '' : ' · no alert'}`).newline();
          }
          return ctx.chat(chat.text(LINE).toJSON());
        }
        const custom = store.get('tags', {});
        if (action === 'create') {
          if (!id || !/^[a-z0-9-]{2,16}$/.test(id)) return ctx.error('Tag ids use 2-16 lowercase letters, digits or dashes.');
          if (BUILTIN_TAGS[id]) return ctx.error('That is a built-in tag.');
          const code = COLORS[(color || '').toLowerCase()];
          if (!code) return ctx.error(`Colour must be one of: ${Object.keys(COLORS).join(', ')}`);
          custom[id] = { label: label.join(' ') || id, color: code, alert: true };
          store.set('tags', custom);
          return ctx.success(`Created tag ${code}${custom[id].label}§a (${id}).`);
        }
        if (action === 'delete') {
          if (!custom[id]) return ctx.error('No custom tag with that id.');
          delete custom[id];
          store.set('tags', custom);
          return ctx.success(`Deleted tag ${id}. Players keep the id until re-tagged.`);
        }
        ctx.error('Use /snully tags, /snully tags create <id> <colour> <label>, or /snully tags delete <id>.');
      },
    });

    function list(ctx) {
      const all = Object.values(players()).sort((a, b) => b.updatedAt - a.updatedAt);
      if (!all.length) return ctx.reply(`${THEME.muted}Your blacklist is empty. Add someone with ${THEME.accent}/snully blacklist <player> [tag] [note]`);
      const chat = new ChatBuilder().text(heading(`Blacklist ${THEME.dim}(${all.length})`)).newline();
      for (const e of all.slice(0, 15)) {
        const here = api.players.get(e.name) ? ' §a●' : '';
        chat.text(`  ${THEME.text}${e.name}${here} ${e.tags.map(tagBadge).join('§8, ')}${e.note ? ` ${THEME.dim}— ${THEME.muted}${e.note.slice(0, 40)}` : ''}`, { hover: describe(e), suggest: `/snully note ${e.name} ` }).newline();
      }
      if (all.length > 15) chat.text(`  ${THEME.dim}…and ${all.length - 15} more (see the Snully app)`).newline();
      ctx.chat(chat.text(LINE).toJSON());
    }

    // ── sharing ──
    function exportList() {
      const dir = path.join(os.homedir(), 'Documents');
      const target = fs.existsSync(dir) ? dir : os.homedir();
      const file = path.join(target, `snully-blacklist-${new Date().toISOString().slice(0, 10)}.json`);
      const entries = Object.values(players()).filter((e) => e.source === 'personal')
        .map(({ name, uuid, tags: t, note }) => ({ name, uuid, tags: t, note }));
      fs.writeFileSync(file, JSON.stringify({ format: 'snully-blacklist', version: 1, exportedAt: new Date().toISOString(), tags: store.get('tags', {}), entries }, null, 2));
      return { file, count: entries.length };
    }

    function importList(file, sourceName) {
      const body = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (body.format !== 'snully-blacklist' || !Array.isArray(body.entries)) throw new Error('Not a Snully blacklist file');
      const all = players();
      const custom = store.get('tags', {});
      for (const [id, t] of Object.entries(body.tags || {})) {
        if (!BUILTIN_TAGS[id] && !custom[id] && /^[a-z0-9-]{2,16}$/.test(id) && /^§[0-9a-f]$/.test(t.color)) custom[id] = { label: String(t.label).slice(0, 32), color: t.color, alert: !!t.alert };
      }
      let added = 0;
      for (const e of body.entries) {
        if (!e || !/^[A-Za-z0-9_]{1,16}$/.test(e.name)) continue;
        if (find(e.name, e.uuid)) continue; // never overwrite your own entries
        const key = e.uuid || e.name.toLowerCase();
        all[key] = {
          name: e.name, uuid: e.uuid || null, tags: (e.tags || ['avoid']).filter((t) => typeof t === 'string').slice(0, 5),
          note: String(e.note || '').slice(0, 200), addedAt: Date.now(), updatedAt: Date.now(),
          source: 'community', sourceName: String(sourceName || path.basename(file)).slice(0, 40),
        };
        added++;
      }
      store.set('tags', custom);
      store.set('players', all);
      for (const p of api.players.list()) decorate(p);
      return added;
    }

    // ── Snully app panels ──
    api.ui.panel({
      id: 'players',
      title: 'Blacklisted players',
      description: 'Your tags are your own judgement. Imported entries are marked community and unverified.',
      columns: ['Player', 'Tags', 'Note', 'Source', 'Updated'],
      rows: () => Object.entries(players()).sort((a, b) => b[1].updatedAt - a[1].updatedAt).map(([key, e]) => ({
        id: key,
        cells: [e.name, e.tags.map((t) => (tags()[t] ? tags()[t].label : t)).join(', '), e.note || '',
          e.source === 'community' ? `community (${e.sourceName || 'import'})` : 'you', new Date(e.updatedAt).toLocaleDateString()],
      })),
      rowActions: [{ id: 'remove', label: 'Remove', danger: true }],
      get form() {
        return {
          submitLabel: 'Add / update',
          fields: [
            { key: 'name', label: 'Player', placeholder: 'Username' },
            { key: 'tag', label: 'Tag', type: 'select', options: tagIds() },
            { key: 'note', label: 'Note', placeholder: 'Optional' },
          ],
        };
      },
      async onAction(action, rowId, values) {
        if (action === 'remove') {
          const all = players();
          const e = all[rowId];
          delete all[rowId];
          store.set('players', all);
          if (e) refresh(e.name, e.uuid);
          return 'Removed';
        }
        if (action === 'submit') {
          if (!/^[A-Za-z0-9_]{1,16}$/.test(values.name || '')) throw new Error('Enter a valid Minecraft name');
          if (values.tag && !tags()[values.tag]) throw new Error('Unknown tag');
          await add(values.name, values.tag || 'avoid', values.note || undefined);
          return 'Saved';
        }
        throw new Error('Unknown action');
      },
    });

    api.ui.panel({
      id: 'sharing',
      title: 'Share lists',
      description: 'Export your own entries to a file, or import a friend\'s list. Imported players are labelled "community" and never override your own tags.',
      columns: ['Source', 'Players'],
      rows: () => {
        const counts = {};
        for (const e of Object.values(players())) {
          const k = e.source === 'community' ? e.sourceName || 'import' : 'You';
          counts[k] = (counts[k] || 0) + 1;
        }
        return Object.entries(counts).map(([k, n]) => ({ id: k, cells: [k, String(n)] }));
      },
      rowActions: [{ id: 'drop', label: 'Remove these', danger: true }],
      form: {
        submitLabel: 'Import file',
        fields: [{ key: 'file', label: 'File path', placeholder: 'C:\\Users\\you\\Downloads\\list.json' }, { key: 'source', label: 'Name this list', placeholder: 'e.g. Friends' }],
        extraActions: [{ id: 'export', label: 'Export my list' }],
      },
      onAction(action, rowId, values) {
        if (action === 'export') { const r = exportList(); return `Exported ${r.count} players to ${r.file}`; }
        if (action === 'submit') {
          if (!values.file) throw new Error('Enter the path of a .json file');
          return `Imported ${importList(values.file.trim().replace(/^"|"$/g, ''), values.source)} players`;
        }
        if (action === 'drop') {
          if (rowId === 'You') throw new Error('Remove your own entries one by one');
          const all = players();
          for (const [k, e] of Object.entries(all)) if (e.source === 'community' && (e.sourceName || 'import') === rowId) delete all[k];
          store.set('players', all);
          for (const p of api.players.list()) decorate(p);
          return 'Removed';
        }
        throw new Error('Unknown action');
      },
    });

    api.ui.status(() => {
      const all = Object.values(players());
      return [
        { label: 'Players', value: all.length },
        { label: 'Imported', value: all.filter((e) => e.source === 'community').length },
        { label: 'In this lobby', value: api.players.list().filter((p) => entryFor(p)).length },
      ];
    });

    for (const p of api.players.list()) decorate(p);
    return {
      /** Blacklist entry for a player name/uuid, or null. */
      get: (q) => { const p = api.players.get(q); return p ? entryFor(p) : (find(q) || [])[1] || null; },
      /** Label and colour of a tag id. */
      tagInfo: (id) => tags()[id] || null,
      add: (name, tag, note) => add(name, tag, note),
      remove,
      exportList,
      importList,
      onDisable() { api.displayNames.clearAll(); },
    };
  },
};

const COLORS = { red: '§c', gold: '§6', yellow: '§e', green: '§a', aqua: '§b', blue: '§9', purple: '§d', gray: '§7', white: '§f', darkred: '§4' };
