'use strict';
// In-game settings: every Snully and plugin setting as clickable chat menus.
//   /snully config [page]          the Snully window (or, in Internal mode, the in-game menu)
//   /snully gui [page]             the in-game menu (Internal mode)
//   /snully menu [page]            the same settings as clickable chat messages
//                                  pages: general · notifications · keys · <plugin name>
//   /snully set <page> <key> <v>   change a value (chat buttons and GUI text fields use this)
const { THEME, PREFIX, LINE, heading, ChatBuilder } = require('../core/text');
const { SOURCES } = require('../services/cheater-tags');
const { coerce } = require('../plugins/manager');

/** Core settings that can be changed in game, as a schema like a plugin's `config`. */
const CORE_SCHEMA = [
  {
    title: 'Cheater lists',
    description: 'Urchin works with your Minecraft sign-in. Xadia needs a key; Antisniper, Caramel, Winstreak, Celestia and Zumo need the Cubelify link they give you (see /snully config keys). Seraph announced in 2026 that it has shut down.',
    settings: [
      { key: 'tags.urchin.enabled', type: 'toggle', label: 'Urchin tags' },
      { key: 'tags.xadia.enabled', type: 'toggle', label: 'Xadia tags' },
      { key: 'tags.xadia.verifiedOnly', type: 'toggle', label: 'Xadia: verified tags only' },
      { key: 'tags.antisniper.enabled', type: 'toggle', label: 'Antisniper tags' },
      { key: 'tags.caramel.enabled', type: 'toggle', label: 'Caramel tags' },
      { key: 'tags.winstreak.enabled', type: 'toggle', label: 'Winstreak tags' },
      { key: 'tags.celestia.enabled', type: 'toggle', label: 'Celestia tags' },
      { key: 'tags.zumo.enabled', type: 'toggle', label: 'Zumo tags' },
      { key: 'tags.seraph.enabled', type: 'toggle', label: 'Seraph tags (shut down)' },
    ],
  },
  {
    title: 'Game detection',
    settings: [
      { key: 'hypixel.autoLocraw', type: 'toggle', label: 'Detect game and map (/locraw)' },
      { key: 'hypixel.cacheMinutes', type: 'number', label: 'Keep stats for (minutes)', min: 1, max: 240, step: 5 },
    ],
  },
  {
    title: 'Performance',
    settings: [
      { key: 'performance.tabRefreshMs', type: 'number', label: 'Tab update delay (ms)', min: 50, max: 2000, step: 50 },
    ],
  },
  {
    title: 'Advanced',
    settings: [
      { key: 'logging.level', type: 'select', label: 'Console log level', options: ['debug', 'info', 'warn', 'error'] },
      { key: 'window.openOnStart', type: 'toggle', label: 'Open the Snully window on start', description: 'Shows the Snully desktop window when you start Snully.exe. /snully config opens it any time.' },
    ],
  },
];

const CHANNELS = [['chat', 'Chat'], ['sound', 'Sound'], ['title', 'Title'], ['actionbar', 'Bar']];

function findSetting(schema, key) {
  for (const section of schema) for (const s of section.settings || []) if (s.key === key) return s;
  return null;
}

function optionValue(o) { return typeof o === 'object' ? o.value : o; }
function optionLabel(o) { return typeof o === 'object' ? (o.label || o.value) : o; }

function short(v, n = 18) {
  const s = String(v ?? '');
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Where a settings page's values live and how to change them ('general' or a plugin name). */
function settingsPage(app, name) {
  if (name === 'general') {
    return {
      title: 'General', schema: CORE_SCHEMA,
      get: (k) => app.config.get(k),
      set: (k, v) => {
        const s = findSetting(CORE_SCHEMA, k);
        if (!s) throw new Error(`Unknown setting "${k}"`);
        const value = coerce(s, v);
        app.config.set(k, value);
        if (k === 'logging.level') app.log.setLevel(value);
        if (k === 'hypixel.cacheMinutes') app.hypixel.cache.ttlMs = value * 60000;
      },
    };
  }
  const rec = app.plugins.record(name);
  if (!rec) return null;
  return {
    title: rec.meta.displayName, schema: rec.schema, plugin: rec,
    get: (k) => (rec.api ? rec.api.config.get(k) : undefined),
    set: (k, v) => app.plugins.setConfig(name, k, v),
  };
}

function registerSettingsMenu(app) {
  const reg = (def) => app.commands.register({ owner: 'core', ...def });

  const page = (name) => settingsPage(app, name);

  function header(chat, title, back = true) {
    chat.text(heading(`${title}`));
    if (back) chat.newline().text('  ').button('← Menu', '/snully menu', `${THEME.muted}Back to all settings`, THEME.muted);
    return chat.newline();
  }

  function settingLine(chat, ns, s, value) {
    const base = `/snully set ${ns} ${s.key}`;
    const hover = `${THEME.text}${s.label || s.key}${s.description ? `\n${THEME.muted}${s.description}` : ''}`;
    chat.text(`  ${THEME.muted}${s.label || s.key}${THEME.dim}: `, { hover });
    switch (s.type) {
      case 'toggle':
        chat.text(value ? `${THEME.good}§l✔ On` : `${THEME.bad}§l✖ Off`, { run: `${base} ${value ? 'false' : 'true'}`, hover: `${THEME.muted}Click to turn ${value ? 'off' : 'on'}` });
        break;
      case 'select':
        for (const o of s.options || []) {
          const v = optionValue(o);
          const on = String(v) === String(value);
          chat.text(on ? `${THEME.dim}[${THEME.accent}§l${optionLabel(o)}${THEME.dim}]` : `${THEME.dim}[${THEME.muted}${optionLabel(o)}${THEME.dim}]`, { run: `${base} ${v}`, hover: `${THEME.muted}Use ${optionLabel(o)}` }).space();
        }
        break;
      case 'multiselect': {
        const list = Array.isArray(value) ? value : [];
        for (const o of s.options || []) {
          const v = optionValue(o);
          const on = list.includes(v);
          chat.text(`${on ? THEME.good : THEME.dim}${on ? '■' : '□'} ${on ? THEME.text : THEME.muted}${optionLabel(o)}`, { run: `${base} ${on ? '-' : '+'}${v}`, hover: `${THEME.muted}Click to ${on ? 'remove' : 'add'}` }).space();
        }
        break;
      }
      case 'number': {
        const step = s.step || 1;
        const n = Number(value);
        chat.button('-', `${base} ${Math.max(s.min ?? -Infinity, n - step)}`, `${THEME.muted}-${step}`, THEME.muted)
          .text(` ${THEME.accent}${value} `, { suggest: `${base} `, hover: `${THEME.muted}Click to type a value${s.min !== undefined ? ` (${s.min}–${s.max})` : ''}` })
          .button('+', `${base} ${Math.min(s.max ?? Infinity, n + step)}`, `${THEME.muted}+${step}`, THEME.muted);
        break;
      }
      default: // text
        chat.text(`${THEME.accent}${value === '' || value == null ? `${THEME.dim}(empty)` : short(value)}`, { suggest: `${base} `, hover: `${THEME.muted}Click to type a new value\n${THEME.dim}Use & for colour codes, e.g. &c` });
    }
    return chat.newline();
  }

  function showMain(ctx) {
    const chat = header(new ChatBuilder(), 'Settings', false);
    chat.text('  ')
      .button('General', '/snully menu general', `${THEME.muted}Cheater lists, game detection, performance`).space()
      .button('Notifications', '/snully menu notifications', `${THEME.muted}Where each kind of alert is shown`).space()
      .button('API keys', '/snully menu keys', `${THEME.muted}Hypixel and the cheater lists`)
      .newline().text(`  ${THEME.text}Plugins ${THEME.dim}(dot = on/off, name = settings)`).newline();
    for (const p of app.plugins.list()) {
      const dot = p.enabled ? `${THEME.good}●` : p.error ? `${THEME.bad}●` : `${THEME.dim}●`;
      chat.text(`  ${dot}`, { run: `/snully plugin ${p.enabled ? 'disable' : 'enable'} ${p.name}`, hover: `${THEME.muted}Click to turn ${p.enabled ? 'off' : 'on'}${p.error ? `\n${THEME.bad}${p.error}` : ''}` })
        .text(` ${p.enabled ? THEME.text : THEME.muted}${p.displayName}`, { run: `/snully menu ${p.name}`, hover: `${THEME.muted}${p.description || ''}\n${THEME.dim}Click for settings` })
        .newline();
    }
    ctx.chat(chat.text(LINE).toJSON());
  }

  function showPage(ctx, name) {
    if (name === 'notifications') return showNotifications(ctx);
    if (name === 'keys') return showKeys(ctx);
    const p = page(name);
    if (!p) return ctx.error(`No settings page "${name}". Try /snully menu`);
    const chat = header(new ChatBuilder(), p.title);
    if (p.plugin) {
      const rec = p.plugin;
      chat.text(`  ${THEME.muted}${rec.meta.description || ''}`).newline();
      if (!rec.enabled) {
        chat.text(`  ${THEME.warn}This plugin is off. `).button('Turn on', `/snully plugin enable ${rec.name}`, `${THEME.muted}Enable ${rec.meta.displayName}`, THEME.good).newline();
        return ctx.chat(chat.text(LINE).toJSON());
      }
      if (rec.statusProvider) {
        try {
          const lines = rec.statusProvider() || [];
          if (lines.length) chat.text(`  ${THEME.dim}${lines.map((l) => `${l.label}: ${THEME.muted}${short(l.value, 24)}${THEME.dim}`).join(' · ')}`).newline();
        } catch { /* a broken status card must not break the menu */ }
      }
    }
    if (!p.schema.length) chat.text(`  ${THEME.muted}No settings.`).newline();
    for (const section of p.schema) {
      chat.text(` ${THEME.accent}${section.title}`, section.description ? { hover: `${THEME.muted}${section.description}` } : {}).newline();
      for (const s of section.settings || []) settingLine(chat, name, s, p.get(s.key));
    }
    ctx.chat(chat.text(LINE).toJSON());
  }

  function showNotifications(ctx) {
    const cats = app.config.get('notifications.categories') || {};
    const chat = header(new ChatBuilder(), 'Notifications');
    chat.text(`  ${THEME.muted}Click to switch where each kind of alert appears.`).newline();
    for (const [cat, c] of Object.entries(cats)) {
      chat.text(`  ${THEME.text}${cat.padEnd(10)} `);
      for (const [ch, label] of CHANNELS) {
        const on = !!c[ch];
        chat.text(`${on ? THEME.good : THEME.dim}${on ? '■' : '□'} ${on ? THEME.text : THEME.muted}${label}`, { run: `/snully set notifications ${cat}.${ch} ${!on}`, hover: `${THEME.muted}${on ? 'Hide' : 'Show'} ${cat} alerts in ${label.toLowerCase()}` }).space();
      }
      chat.newline();
    }
    ctx.chat(chat.text(LINE).toJSON());
  }

  function showKeys(ctx) {
    const h = app.hypixel.status();
    const t = app.cheaterTags.status();
    const state = (s) => ({ ok: `${THEME.good}ready`, missing: `${THEME.bad}not set`, 'no-auth': `${THEME.dim}not set`, invalid: `${THEME.bad}rejected`, 'rate-limited': `${THEME.warn}rate limited` }[s] || s);
    const chat = header(new ChatBuilder(), 'API keys');
    chat.text(`  ${THEME.muted}Hypixel ${state(h)} `).button('Set', '/snully apikey ', `${THEME.muted}Needed for player stats. Get one at developer.hypixel.net`).newline();
    chat.text(`  ${THEME.muted}Urchin ${t.urchinAuth === 'minecraft' ? `${THEME.good}using your Minecraft sign-in` : state(t.urchin)} `)
      .text(`${THEME.dim}[${THEME.accent}Set key${THEME.dim}]`, { suggest: '/snully urchinkey ', hover: `${THEME.muted}Optional. Without a key Snully signs in to Urchin with your account.` }).newline();
    chat.text(`  ${THEME.muted}Xadia ${state(t.xadia)} `)
      .text(`${THEME.dim}[${THEME.accent}Set key${THEME.dim}]`, { suggest: '/snully xadiakey ', hover: `${THEME.muted}Get a key with /key generate from the Xadia bot in its Discord.` }).newline();
    for (const src of SOURCES.filter((x) => x.auth === 'link')) {
      chat.text(`  ${THEME.muted}${src.name} ${state(t[src.id])} `)
        .text(`${THEME.dim}[${THEME.accent}Set link${THEME.dim}]`, { suggest: `/snully taglink ${src.id} `, hover: `${THEME.muted}${src.how}` }).newline();
    }
    chat.text(`  ${THEME.muted}Seraph ${state(t.seraph)} `)
      .text(`${THEME.dim}[${THEME.accent}Set key${THEME.dim}]`, { suggest: '/snully seraphkey ', hover: `${THEME.muted}Seraph announced in 2026 that it has shut down.` }).newline();
    chat.text(`  ${THEME.dim}Keys and links are stored only in your Snully folder and never shown in chat. Turn lists on in /snully config general.`).newline();
    ctx.chat(chat.text(LINE).toJSON());
  }

  const pageNames = () => ['general', 'notifications', 'keys', ...app.plugins.list().map((p) => p.name)];

  // Maps a page name to the matching route of the in-game menu (the same routes as the window).
  const menuRoute = (name) => {
    if (!name || name === 'main') return 'home';
    if (name === 'keys') return 'settings/tags';
    if (['general', 'notifications', 'tags', 'performance', 'about', 'plugins', 'logs', 'shortcuts'].includes(name)) return `settings/${name}`;
    if (['home', 'players', 'settings'].includes(name)) return name;
    return app.plugins.record(name) ? `settings/plugin/${name}` : null;
  };
  /** The in-game menu, drawn by Snully inside Minecraft (Internal mode). False when the game has no Snully in it. */
  const openGui = (ctx) => {
    const name = (ctx.argv[0] || '').toLowerCase();
    const route = menuRoute(name);
    if (!route) { ctx.error(`No settings page "${name}".`); return true; }
    if (!app.inject || !app.inject.inGame()) return false;
    app.inject.openMenu(route);
    return true;
  };
  // Maps a click-GUI page name to the matching route in the Snully window.
  const windowRoute = (name) => {
    if (!name || name === 'main') return null;
    if (name === 'general') return 'general';
    if (name === 'notifications') return 'notifications';
    if (name === 'keys') return 'tags';
    return app.plugins.record(name) ? `plugin/${name}` : null;
  };
  const openWindow = async (ctx) => {
    const name = (ctx.argv[0] || '').toLowerCase();
    let result;
    try {
      result = await app.appWindow.open(windowRoute(name));
    } catch (err) {
      app.log.warn(`Snully window failed: ${err.message}`);
      result = 'unavailable';
    }
    if (result === 'opened') return ctx.success('Opened the Snully window on your desktop. Press Alt+Tab to switch to it.');
    if (result === 'already-open') return ctx.reply(`${THEME.muted}The Snully window is already open; it is in your taskbar. ${THEME.dim}(In Internal mode, Right Shift opens it in game)`);
    return ctx.error('No Edge or Chrome was found to show the Snully window. In Internal mode, Right Shift opens the menu in game.');
  };

  reg({
    name: 'config', aliases: ['settings'], usage: '[page]', description: 'Open the Snully settings window',
    complete: (i) => (i === 0 ? pageNames() : []),
    handler: (ctx) => (openGui(ctx) ? undefined : openWindow(ctx)),
  });

  reg({
    name: 'app', aliases: ['window'], usage: '[page]', description: 'Open the Snully window on your desktop',
    complete: (i) => (i === 0 ? pageNames() : []),
    handler: (ctx) => openWindow(ctx),
  });

  reg({
    name: 'overlay', description: 'A small always-on-top player table to keep beside the game',
    handler: async (ctx) => {
      const r = await app.appWindow.openOverlay();
      if (r === 'unavailable') return ctx.error('No Edge or Chrome found to show the overlay. The players list is also at /snully app.');
      ctx.success(r === 'already-open' ? 'The overlay is already open.' : 'Overlay opened. It stays on top of other windows.');
    },
  });
  app.commands.registerQuick('overlay', { name: 'overlay' }, 'core');

  reg({
    name: 'gui', aliases: ['clickgui'], usage: '[page]', description: 'Open the in-game menu (Internal mode; otherwise the Snully window)',
    complete: (i) => (i === 0 ? pageNames() : []),
    handler: (ctx) => (openGui(ctx) ? undefined : openWindow(ctx)),
  });

  reg({
    name: 'menu', usage: '[page]', description: 'Settings as clickable chat messages',
    complete: (i) => (i === 0 ? pageNames() : []),
    handler: (ctx) => (ctx.argv[0] ? showPage(ctx, ctx.argv[0].toLowerCase()) : showMain(ctx)),
  });

  reg({
    name: 'set', hidden: true, usage: '<page> <key> <value...>', description: 'Change a setting',
    complete: (i, partial, argv) => {
      if (i === 0) return pageNames();
      if (i === 1) {
        const p = page(argv[0]);
        return p ? p.schema.flatMap((s) => (s.settings || []).map((x) => x.key)) : [];
      }
      return [];
    },
    handler: (ctx) => {
      const [ns, key, ...rest] = ctx.argv;
      const raw = rest.join(' ');
      if (ns === 'notifications') {
        const [cat, ch] = key.split('.');
        const cats = app.config.get('notifications.categories') || {};
        if (!cats[cat] || !CHANNELS.some(([c]) => c === ch)) return ctx.error('Unknown notification setting.');
        app.config.set(`notifications.categories.${cat}.${ch}`, raw === 'true');
        return showNotifications(ctx);
      }
      const p = page(ns);
      if (!p) return ctx.error(`No settings page "${ns}".`);
      const s = findSetting(p.schema, key);
      if (!s) return ctx.error(`Unknown setting "${key}".`);
      let value = raw;
      if (s.type === 'multiselect' && /^[+-]/.test(raw)) {
        const cur = new Set(p.get(key) || []);
        if (raw[0] === '+') cur.add(raw.slice(1)); else cur.delete(raw.slice(1));
        value = [...cur];
      } else if (s.type === 'text') {
        value = raw.replace(/&([0-9a-fk-or])/gi, '§$1');
      }
      try { p.set(key, value); } catch (err) { return ctx.error(err.message); }
      showPage(ctx, ns);
    },
  });

  // Share settings in chat (External mode; the in-game menu and the window have it too).
  const share = require('../services/settings-share');
  reg({
    name: 'share', usage: '[file]', description: 'Copy a code of your settings to share (no keys or servers), or save it as a file',
    complete: (i) => (i === 0 ? ['file'] : []),
    handler: (ctx) => {
      try {
        if ((ctx.argv[0] || '').toLowerCase() === 'file') return ctx.success(`Saved your settings to ${share.saveFile(app)}`);
        share.copyToClipboard(share.encode(share.collect(app)));
        ctx.success('Share code copied to your clipboard. Paste it to a friend; they import it with /snully import.');
      } catch (err) { ctx.error(err.message); }
    },
  });
  reg({
    name: 'import', usage: '[confirm|cancel|undo]', description: 'Import settings from a share code on your clipboard',
    complete: (i) => (i === 0 ? ['confirm', 'cancel', 'undo'] : []),
    handler: (ctx) => {
      const arg = (ctx.argv[0] || '').toLowerCase();
      try {
        if (arg === 'undo') { share.undo(app); return ctx.success('Your previous settings are back.'); }
        if (arg === 'cancel') { app.pendingImport = null; return ctx.success('Import cancelled.'); }
        if (arg === 'confirm') {
          if (!app.pendingImport) return ctx.error('Copy a share code, then run /snully import first.');
          const r = share.apply(app, share.decode(app.pendingImport));
          app.pendingImport = null;
          return ctx.success(`Imported ${r.applied} change${r.applied === 1 ? '' : 's'}.${r.failed.length ? ` ${r.failed.length} could not be changed.` : ''} Undo with /snully import undo.`);
        }
        const input = share.readClipboard();
        const p = share.plan(app, share.decode(input));
        const chat = new ChatBuilder().text(heading(p.name ? `Import "${p.name}"` : 'Import settings')).newline();
        const parts = Object.values(p.parts).filter((x) => x.changes.length);
        if (!parts.length) return ctx.chat(chat.text(`  ${THEME.muted}These settings are the same as yours. Nothing to change.`).newline().text(LINE).toJSON());
        for (const part of parts) {
          const hover = part.changes.slice(0, 15).map((c) => `${THEME.text}${c.label}${THEME.dim}: ${THEME.muted}${c.from} → ${THEME.text}${c.to}`).join('\n') + (part.changes.length > 15 ? `\n${THEME.dim}…and ${part.changes.length - 15} more` : '');
          chat.text(`  ${THEME.text}${part.label}${THEME.dim}: ${THEME.muted}${part.changes.length} change${part.changes.length === 1 ? '' : 's'}`, { hover }).newline();
        }
        if (p.skipped.length) chat.text(`  ${THEME.dim}${p.skipped.length} left out`, { hover: p.skipped.slice(0, 15).join('\n') }).newline();
        app.pendingImport = input;
        chat.text('  ').button('Import all', '/snully import confirm', `${THEME.muted}Your current settings are saved first; /snully import undo puts them back`).space()
          .button('Cancel', '/snully import cancel', `${THEME.muted}Change nothing`, THEME.muted).newline();
        ctx.chat(chat.text(LINE).toJSON());
      } catch (err) { ctx.error(err.message); }
    },
  });
}

module.exports = { registerSettingsMenu, settingsPage, CORE_SCHEMA };
