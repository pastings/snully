'use strict';
const { THEME, PREFIX, LINE, heading, ChatBuilder, formatDuration, formatNumber } = require('../core/text');
const { SOURCES, checkLink, linkHost } = require('../services/cheater-tags');

/** /snully commands provided by the core (plugins add more, e.g. stats, blacklist, ping). */
function registerCoreCommands(app) {
  const reg = (def) => app.commands.register({ owner: 'core', ...def });

  reg({
    name: 'help', description: 'Show commands (help all = every command)', aliases: ['?'], usage: '[all]',
    handler: (ctx) => app.commands.sendHelp(ctx.session, null, /^(all|full|-a)$/i.test(ctx.argv[0] || '')),
  });

  reg({
    name: 'info', description: 'Version, connection and API status',
    handler: (ctx) => {
      const s = ctx.session;
      const loc = app.locraw.current;
      const api = app.hypixel.status();
      const apiText = { ok: '§aready', missing: '§cno key set', invalid: '§ckey rejected', 'rate-limited': '§erate limited' }[api];
      const chat = new ChatBuilder().text(heading(`Snully ${THEME.accent}v${app.version}`)).newline()
        .text(`  ${THEME.muted}Server ${THEME.text}${app.targetLabel()} ${THEME.dim}(${s.state})`).newline();
      if (loc) chat.text(`  ${THEME.muted}Location ${THEME.text}${loc.server}${loc.mode ? ` ${THEME.dim}· ${THEME.text}${loc.mode}` : ''}${loc.map ? ` ${THEME.dim}· ${THEME.text}${loc.map}` : ''}`).newline();
      chat.text(`  ${THEME.muted}Session ${THEME.text}${formatDuration(Date.now() - s.stats.startedAt)} ${THEME.dim}· ${THEME.muted}reconnects ${THEME.text}${s.stats.reconnects}`).newline()
        .text(`  ${THEME.muted}Packets ${THEME.text}${formatNumber(s.stats.packetsIn)}↓ ${formatNumber(s.stats.packetsOut)}↑ ${THEME.dim}· ${THEME.muted}rewritten ${THEME.text}${formatNumber(s.stats.modified)}`).newline()
        .text(`  ${THEME.muted}Hypixel API ${apiText} ${THEME.dim}· ${THEME.muted}requests ${THEME.text}${app.hypixel.metrics.requests} ${THEME.dim}· ${THEME.muted}cached ${THEME.text}${app.hypixel.cache.size}`).newline()
        .text(`  ${THEME.muted}Memory ${THEME.text}${Math.round(process.memoryUsage().rss / 1048576)} MB`).newline()
        .text(LINE);
      ctx.chat(chat.toJSON());
    },
  });

  reg({
    name: 'web', hidden: true, description: 'Link to the Snully app for any browser',
    handler: async (ctx) => {
      await app.ensureUi();
      ctx.chat(new ChatBuilder().text(PREFIX).text(`${THEME.text}Browser settings page: `)
        .text(`${THEME.accent}§n${app.ui.publicUrl()}`, { url: app.ui.publicUrl(), hover: `${THEME.muted}Opens in your browser` }).toJSON());
    },
  });

  reg({
    name: 'reload', description: 'Reload all plugins from disk',
    handler: (ctx) => {
      app.plugins.reload();
      const n = app.plugins.list().filter((p) => p.enabled).length;
      app.refreshMotd();
      ctx.success(`Reloaded plugins (${n} enabled).`);
    },
  });

  reg({
    name: 'plugins', description: 'List plugins (click to toggle)',
    handler: (ctx) => {
      const chat = new ChatBuilder().text(heading(`Plugins`)).newline();
      for (const p of app.plugins.list()) {
        const state = p.enabled ? `${THEME.good}●` : p.error ? `${THEME.bad}●` : `${THEME.dim}●`;
        const hover = `${THEME.text}${p.displayName} ${THEME.dim}v${p.version}\n${THEME.muted}${p.description || ''}${p.error ? `\n${THEME.bad}${p.error}` : ''}\n\n${THEME.dim}Click to ${p.enabled ? 'disable' : 'enable'}`;
        chat.text(`  ${state} `).text(`${THEME.text}${p.displayName}`, { run: `/snully plugin ${p.enabled ? 'disable' : 'enable'} ${p.name}`, hover })
          .text(` ${THEME.dim}v${p.version}${p.builtin ? '' : ' · user'}`).newline();
      }
      chat.text(LINE);
      ctx.chat(chat.toJSON());
    },
  });

  reg({
    name: 'plugin', description: 'Enable or disable a plugin', usage: '<enable|disable> <name>',
    complete: (i) => (i === 0 ? ['enable', 'disable'] : app.plugins.list().map((p) => p.name)),
    handler: (ctx) => {
      const [action, name] = ctx.argv;
      try {
        if (action === 'enable') { app.plugins.enable(name); ctx.success(`Enabled ${app.plugins.displayName(name)}.`); }
        else if (action === 'disable') { app.plugins.disable(name); ctx.success(`Disabled ${app.plugins.displayName(name)}.`); }
        else ctx.error('Use enable or disable.');
      } catch (err) { ctx.error(err.message); }
      app.refreshMotd();
    },
  });

  reg({
    name: 'server', description: 'List servers or switch to one', usage: '[name|host:port]', aliases: ['connect'],
    complete: () => Object.keys(app.config.get('servers') || {}),
    handler: (ctx) => {
      const servers = app.config.get('servers') || {};
      const target = ctx.argv[0];
      if (!target) {
        const chat = new ChatBuilder().text(heading(`Servers ${THEME.dim}(current: ${THEME.accent}${app.targetLabel()}${THEME.dim})`)).newline();
        for (const [name, s] of Object.entries(servers)) {
          chat.text('  ').button(name, `/snully server ${name}`, `${THEME.muted}Switch to ${s.host}:${s.port}`).text(` ${THEME.dim}${s.host}${s.port !== 25565 ? `:${s.port}` : ''}`).newline();
        }
        chat.text(`  ${THEME.muted}Add one: `).text(`${THEME.accent}/snully addserver <name> <host[:port]>`, { suggest: '/snully addserver ' }).newline().text(LINE);
        return ctx.chat(chat.toJSON());
      }
      const parsed = servers[target] || parseHostPort(target);
      if (!parsed) return ctx.error('Use a saved server name or host[:port].');
      if (isSelf(app, parsed)) return ctx.error('That is Snully itself.');
      app.config.set('target', parsed);
      app.refreshMotd();
      ctx.reply(`${THEME.muted}Switching to ${THEME.accent}${parsed.host}${parsed.port !== 25565 ? `:${parsed.port}` : ''}${THEME.muted}…`);
      ctx.session.switchTarget(parsed);
    },
  });

  reg({
    name: 'addserver', description: 'Save a server', usage: '<name> <host[:port]>',
    handler: (ctx) => {
      const [name, hp] = ctx.argv;
      if (!/^[A-Za-z0-9_-]{1,24}$/.test(name)) return ctx.error('Server names use letters, digits, - and _.');
      const parsed = parseHostPort(hp);
      if (!parsed) return ctx.error('Invalid address. Use host or host:port.');
      if (isSelf(app, parsed)) return ctx.error('That is Snully itself.');
      app.config.set(`servers.${name}`, parsed);
      ctx.success(`Saved ${name} (${parsed.host}:${parsed.port}).`);
    },
  });

  reg({
    name: 'delserver', description: 'Remove a saved server', usage: '<name>', aliases: ['removeserver'],
    complete: () => Object.keys(app.config.get('servers') || {}),
    handler: (ctx) => {
      const servers = { ...(app.config.get('servers') || {}) };
      if (!servers[ctx.argv[0]]) return ctx.error(`No saved server named ${ctx.argv[0]}.`);
      delete servers[ctx.argv[0]];
      app.config.set('servers', servers);
      ctx.success(`Removed ${ctx.argv[0]}.`);
    },
  });

  reg({
    name: 'reconnect', description: 'Reconnect to the current server', aliases: ['rc'],
    handler: (ctx) => ctx.session.connect({ reason: 'manual' }),
  });

  reg({
    name: 'reauth', description: 'Forget your Microsoft sign-in and sign in again',
    handler: (ctx) => {
      app.auth.clear(ctx.session.username);
      ctx.reply(`${THEME.muted}Sign-in cleared. Starting a new Microsoft sign-in…`);
      ctx.session.connect({ reason: 'reauth' });
    },
  });
  app.commands.registerQuick('resetauth', { name: 'reauth' }, 'core');

  reg({
    name: 'apikey', description: 'Set your Hypixel API key', usage: '<key>',
    handler: async (ctx) => {
      const key = ctx.argv[0].trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
        return ctx.error('That does not look like a Hypixel API key (format xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).');
      }
      app.config.set('hypixel.apiKey', key);
      ctx.reply(`${THEME.muted}Key saved. Checking it…`);
      try {
        await app.hypixel.player(ctx.session.uuid, { force: true });
        ctx.success('Your Hypixel API key works.');
        app.bus.emit('hypixel:key-changed', {});
      } catch (err) {
        ctx.error(err.userMessage || err.message);
      }
    },
  });

  const keyCommand = (name, label, configKey, test, enableKey) => reg({
    name, description: `Set your ${label} API key (no key = remove it)`, usage: '[key]',
    handler: async (ctx) => {
      const key = (ctx.argv[0] || '').trim();
      if (key && !/^[A-Za-z0-9_-]{8,128}$/.test(key)) return ctx.error(`That does not look like a ${label} key.`);
      app.config.set(configKey, key);
      if (enableKey) app.config.set(enableKey, !!key); // setting a key turns the list on, removing it turns it off
      app.cheaterTags.clearCache();
      if (!key) return ctx.success(`${label} key removed.`);
      ctx.reply(`${THEME.muted}Key saved. Checking it…`);
      try {
        await test();
        ctx.success(`Your ${label} key works.`);
        app.bus.emit('tags:changed', {});
      } catch (err) {
        ctx.error(err.userMessage || err.message);
      }
    },
  });
  keyCommand('urchinkey', 'Urchin', 'tags.urchin.apiKey', () => app.cheaterTags.urchin.lookup(app.session.uuid));
  keyCommand('seraphkey', 'Seraph', 'tags.seraph.apiKey', () => app.cheaterTags.seraph.lookup(app.session.uuid));
  keyCommand('xadiakey', 'Xadia', 'tags.xadia.apiKey', () => app.cheaterTags.xadia.lookup(app.session.uuid), 'tags.xadia.enabled');

  // Cubelify-format lists: /snully taglink <list> <link>. The link holds your key, so it is never echoed.
  const linkSources = SOURCES.filter((x) => x.auth === 'link');
  reg({
    name: 'taglink', description: `Set the Cubelify link of a cheater list (${linkSources.map((x) => x.name).join(', ')}); no link = remove it`, usage: '<list> [link]',
    handler: async (ctx) => {
      const src = linkSources.find((x) => x.id === String(ctx.argv[0] || '').toLowerCase());
      if (!src) return ctx.error(`Which list? One of: ${linkSources.map((x) => x.id).join(', ')}`);
      let link;
      try { link = checkLink(ctx.argv.slice(1).join('')); } catch (err) { return ctx.error(err.message); }
      app.config.set(`tags.${src.id}.url`, link);
      app.cheaterTags.clearCache();
      if (!link) { app.config.set(`tags.${src.id}.enabled`, false); return ctx.success(`${src.name} link removed.`); }
      app.config.set(`tags.${src.id}.enabled`, true);
      if (!app.session.uuid) return ctx.success(`${src.name} link saved (${linkHost(link)}). It is checked when you join.`);
      ctx.reply(`${THEME.muted}Link saved (${linkHost(link)}). Checking it…`);
      try {
        await app.cheaterTags[src.id].lookup(app.session.uuid, app.session.username);
        ctx.success(`${src.name} works. Its tags now show in tab and the recap.`);
        app.bus.emit('tags:changed', {});
      } catch (err) {
        ctx.error(err.userMessage || err.message);
      }
    },
  });

  reg({
    name: 'alias', description: 'Create a shortcut command', usage: '<shortcut> [command...]',
    handler: (ctx) => {
      const [short, ...rest] = ctx.argv;
      const key = short.startsWith('/') ? short.toLowerCase() : `/${short.toLowerCase()}`;
      const aliases = { ...(app.config.get('aliases') || {}) };
      if (!rest.length) {
        if (!aliases[key]) return ctx.error(`No shortcut ${key}.`);
        delete aliases[key];
        app.config.set('aliases', aliases);
        return ctx.success(`Removed shortcut ${key}.`);
      }
      if (key === '/snully' || key === '/sn') return ctx.error('That name is taken by Snully.');
      const target = rest.join(' ');
      aliases[key] = target.startsWith('/') ? target : `/${target}`;
      app.config.set('aliases', aliases);
      ctx.success(`${key} now runs ${aliases[key]}`);
    },
  });

  // One short line in lobbies, so you know Snully is working and what (if anything) needs doing.
  // Once per connection, never in a game: on Hypixel it waits for /locraw to say you're in a lobby
  // (main or game lobby). Elsewhere (no /locraw) it shows a moment after you join.
  const welcomed = new WeakSet();
  function welcome(session) {
    if (app.config.get('welcome') === false || app.session !== session || !session.isPlaying || welcomed.has(session)) return;
    welcomed.add(session);
    const chat = new ChatBuilder().text(`${PREFIX}${THEME.text}Snully is on ${THEME.dim}· `)
      .text(`${THEME.accent}/snully`, { run: '/snully', hover: `${THEME.muted}Show commands` }).text(` ${THEME.dim}· `)
      .text(`${THEME.accent}settings`, { run: '/snully app', hover: `${THEME.muted}Open the Snully window` });
    const key = app.hypixel.status();
    if (key === 'missing' || key === 'invalid') {
      chat.newline().text(`${THEME.warn}⚠ ${key === 'missing' ? 'No' : 'Your'} Hypixel API key${key === 'missing' ? ', so no stats yet.' : ' expired or was rejected.'} `)
        .text(`${THEME.dim}[${THEME.accent}Fix${THEME.dim}]`, {
          suggest: '/snully apikey ',
          hover: `${THEME.text}${key === 'missing' ? 'Stats need a Hypixel API key.' : 'Development keys expire after 3 days.'}\n${THEME.muted}Get ${key === 'missing' ? 'one' : 'a new one'} at developer.hypixel.net (sign in, then create or regenerate a key) and paste it after /snully apikey.\n${THEME.dim}Click to type the command`,
        });
    }
    session.chat(chat.toJSON());
  }
  const isLobby = (loc) => !!loc && loc.server !== 'limbo' && (!loc.mode || loc.mode === 'lobby' || !!loc.lobbyname);
  app.bus.on('locraw', (loc) => { if (isLobby(loc) && app.session) welcome(app.session); });
  app.bus.on('session:join', ({ session }) => {
    setTimeout(() => {
      if (app.config.get('hypixel.autoLocraw') && app.locraw.isHypixel()) return; // /locraw decides
      welcome(session);
    }, 1500).unref?.();
  });
}

function parseHostPort(s) {
  if (!s) return null;
  const m = /^([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/.exec(s.trim());
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : 25565;
  if (port < 1 || port > 65535) return null;
  return { host: m[1].replace(/^\[|\]$/g, ''), port };
}

function isSelf(app, t) {
  const p = app.config.get('proxy');
  return ['localhost', '127.0.0.1', '::1', p.host].includes(t.host) && (t.port === p.port || t.port === app.proxyPort);
}

module.exports = { registerCoreCommands, parseHostPort };
