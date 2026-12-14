'use strict';
const http = require('http');
const agentMenu = require('../inject/menu');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('../core/paths');
const { strip } = require('../core/text');
const { normalizeUuid } = require('../services/http-api');
const { SOURCES: TAG_SOURCES, checkLink, linkHost } = require('../services/cheater-tags');
const { extractBedwars, threatIndex, formatStar, ratioColor, fmtRatio, threatColor } = require('../services/bedwars-stats');
const gameStats = require('../services/game-stats');
const settingsShare = require('../services/settings-share');
const shortcuts = require('../core/shortcuts');

/** BedWars stats for the app, with Minecraft colour codes the page renders like the game does. */
function statsView(bw) {
  if (!bw) return null;
  const threat = threatIndex(bw);
  return {
    star: bw.star, starText: formatStar(bw.star), rank: bw.rank || '',
    fkdr: bw.fkdr, fkdrText: ratioColor(bw.fkdr) + fmtRatio(bw.fkdr),
    wlr: bw.wlr, wlrText: ratioColor(bw.wlr, [0.5, 1, 2, 4, 6]) + fmtRatio(bw.wlr),
    kdr: bw.kdr, bblr: bw.bblr, fk: bw.fk, fd: bw.fd, wins: bw.wins, losses: bw.losses,
    kills: bw.kills, deaths: bw.deaths, bedsBroken: bw.bedsBroken, bedsLost: bw.bedsLost,
    games: bw.games, ws: bw.winstreak, threat, threatColor: threatColor(threat),
  };
}

/** One shape for the overlay, whatever the game: level, main ratio, winstreak. */
// Threat as a level the UI can draw: 0 low · 1 medium · 2 high · 3 very high · 4 extreme.
const BW_THREAT_STEPS = [300, 1000, 3000, 10000];
const levelFrom = (v, steps) => steps.filter((x) => v >= x).length;

function gameView(game, raw, bwStats) {
  if (!raw) return null;
  if (game === 'skywars' || game === 'duels') {
    const g = game === 'skywars' ? gameStats.extractSkywars(raw) : gameStats.extractDuels(raw);
    // Ratio steps are 5 long; the lowest one is "below average", so it doesn't count.
    return { level: g.level, rank: g.rank || '', ratioLabel: g.main.label, ratio: g.main.value, ratioText: ratioColor(g.main.value, g.main.steps) + fmtRatio(g.main.value), ws: g.winstreak,
      wlr: g.wlr, wlrText: ratioColor(g.wlr, [0.5, 1, 2, 4, 8]) + fmtRatio(g.wlr), threatLevel: levelFrom(g.main.value, g.main.steps.slice(1)) };
  }
  if (!bwStats) return null;
  const threat = threatIndex(bwStats);
  return { level: formatStar(bwStats.star), rank: bwStats.rank || '', ratioLabel: 'FKDR', ratio: bwStats.fkdr, ratioText: ratioColor(bwStats.fkdr) + fmtRatio(bwStats.fkdr), ws: bwStats.winstreak,
    wlr: bwStats.wlr, wlrText: ratioColor(bwStats.wlr, [0.5, 1, 2, 4, 6]) + fmtRatio(bwStats.wlr), threat, threatLevel: levelFrom(threat, BW_THREAT_STEPS) };
}

/** Your progress to the next prestige/title in a game, as legacy-coloured strings for the UI. */
function progressFor(game, raw, mode) {
  if (!raw) return [];
  if (game === 'skywars') return [gameStats.skywarsProgress(raw)].filter(Boolean);
  if (game === 'duels') return gameStats.duelsProgress(raw, mode) || [];
  return [gameStats.bedwarsProgress(raw)].filter(Boolean);
}

// Same names as the Snully window (app.js prettyLoc).
const { hudState } = require('../inject/widgets');
const GAMETYPE_NAME = { BEDWARS: 'BedWars', SKYWARS: 'SkyWars', DUELS: 'Duels', MAIN: 'Main', PROTOTYPE: 'Prototype', MURDER_MYSTERY: 'Murder Mystery', BUILD_BATTLE: 'Build Battle', ARCADE: 'Arcade', HOUSING: 'Housing', SKYBLOCK: 'SkyBlock', LIMBO: 'Limbo' };
const MODE_NAME = { BEDWARS_EIGHT_ONE: 'Solo', BEDWARS_EIGHT_TWO: 'Doubles', BEDWARS_FOUR_THREE: 'Threes', BEDWARS_FOUR_FOUR: 'Fours', BEDWARS_TWO_FOUR: '4v4', solo_normal: 'Solo', solo_insane: 'Solo Insane', teams_normal: 'Teams', teams_insane: 'Teams Insane' };
const titleCase = (x) => String(x).toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const asset = require('./assets');
const tagIcons = require('../../assets/tags/icons');
const uiIcons = require('./icons');
const STATIC = { '/': 'index.html', '/app.css': 'app.css', '/app.js': 'app.js', '/icon.svg': 'icon.svg' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

/** Config keys the app may change, with validators. */
const EDITABLE = {
  'proxy.port': (v) => int(v, 1, 65535),
  'target': (v) => {
    if (!v || typeof v.host !== 'string' || !/^[A-Za-z0-9.:-]+$/.test(v.host)) throw new Error('Invalid host');
    return { host: v.host, port: int(v.port ?? 25565, 1, 65535) };
  },
  'servers': (v) => {
    if (!v || typeof v !== 'object') throw new Error('Invalid servers');
    const out = {};
    for (const [k, s] of Object.entries(v)) {
      if (!/^[A-Za-z0-9_-]{1,24}$/.test(k)) throw new Error(`Invalid server name ${k}`);
      out[k] = EDITABLE.target(s);
    }
    return out;
  },
  'hypixel.apiKey': (v) => {
    const s = String(v || '').trim();
    if (s && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) throw new Error('That is not a Hypixel API key');
    return s;
  },
  'hypixel.cacheMinutes': (v) => int(v, 1, 240),
  'hypixel.maxConcurrent': (v) => int(v, 1, 8),
  'hypixel.autoLocraw': bool,
  'ui.openOnStart': bool,
  'window.openOnStart': bool,
  'window.quitOnClose': bool,
  'window.ui.textSize': (v) => { if (!['small', 'default', 'large', 'larger'].includes(v)) throw new Error('Unknown text size'); return v; },
  'window.ui.density': (v) => { if (!['comfortable', 'compact'].includes(v)) throw new Error('Unknown density'); return v; },
  'window.ui.motion': bool,
  'mode': (v) => { if (!['ask', 'internal', 'external'].includes(v)) throw new Error('mode must be ask, internal or external'); return v; },
  'hud.enabled': bool,
  'hud.corner': (v) => { if (!['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(v)) throw new Error('Unknown corner'); return v; },
  'hud.scale': (v) => Math.round(Math.min(2, Math.max(0.5, Number(v) || 1)) * 100) / 100,
  'tags.urchin.enabled': bool,
  'tags.seraph.enabled': bool,
  'tags.urchin.apiKey': tagKey,
  'tags.seraph.apiKey': tagKey,
  'tags.xadia.enabled': bool,
  'tags.xadia.apiKey': tagKey,
  'tags.xadia.verifiedOnly': bool,
  ...Object.fromEntries(TAG_SOURCES.filter((x) => x.auth === 'link').flatMap((x) => [[`tags.${x.id}.enabled`, bool], [`tags.${x.id}.url`, checkLink]])),
  'logging.level': (v) => { if (!['debug', 'info', 'warn', 'error'].includes(v)) throw new Error('Invalid level'); return v; },
  'notifications.toasts': (v) => !!v,
  'notifications.sound': (v) => { if (!/^[a-z0-9_.]{1,64}$/.test(v)) throw new Error('Invalid sound name'); return v; },
  'notifications.categories': (v) => {
    const out = {};
    for (const [k, c] of Object.entries(v || {})) {
      out[k] = { chat: !!c.chat, sound: !!c.sound, title: !!c.title, actionbar: !!c.actionbar };
    }
    return out;
  },
  'aliases': (v) => {
    const out = {};
    for (const [k, t] of Object.entries(v || {})) {
      if (!/^\/[A-Za-z0-9_-]{1,24}$/.test(k)) throw new Error(`Shortcut "${k}" must look like /name`);
      if (k === '/snully' || k === '/sn') throw new Error('That shortcut name is taken by Snully');
      if (typeof t !== 'string' || !t.startsWith('/') || t.length > 100) throw new Error(`Shortcut ${k} must run a /command`);
      out[k.toLowerCase()] = t;
    }
    return out;
  },
  'performance.tabRefreshMs': (v) => int(v, 50, 2000),
};

function int(v, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Must be a whole number from ${min} to ${max}`);
  return n;
}
function bool(v) { return v === true || v === 'true'; }
function tagKey(v) {
  const s = String(v || '').trim();
  if (s && !/^[A-Za-z0-9_-]{8,128}$/.test(s)) throw new Error('That does not look like an API key');
  return s;
}
const mask = (k) => (k ? `••••••••${k.slice(-4)}` : '');

/**
 * Local configuration app. Bound to 127.0.0.1 only; every API call needs the
 * per-install token, and the Host/Origin headers are checked against DNS rebinding.
 */
class UiServer {
  constructor(app) {
    this.app = app;
    this.server = null;
    this.url = null;
    this.seen = {};
    this.token = null;
  }

  _loadToken() {
    const file = path.join(paths.home(), 'ui-token');
    try {
      const t = fs.readFileSync(file, 'utf8').trim();
      if (/^[0-9a-f]{48}$/.test(t)) return t;
    } catch { /* create */ }
    const t = crypto.randomBytes(24).toString('hex');
    paths.ensureDir(paths.home());
    fs.writeFileSync(file, t, { mode: 0o600 });
    return t;
  }

  publicUrl() { return `${this.url}/#${this.token}`; }

  start() {
    this.token = this._loadToken();
    const port = this.app.config.get('ui.port') ?? 25580;
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this._handle(req, res).catch((err) => {
        this.app.log.error('UI request failed', { error: err });
        send(res, 500, { error: 'Internal error' });
      }));
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && port !== 0) {
          this.app.log.warn(`Port ${port} is busy; the Snully app uses a free port instead.`);
          server.listen(0, '127.0.0.1');
          server.once('error', reject);
        } else reject(err);
      });
      server.listen(port, '127.0.0.1', () => {
        this.server = server;
        this.port = server.address().port;
        this.url = `http://127.0.0.1:${this.port}`;
        // For Snully inside the game when it was loaded at game start (-javaagent): where to find us.
        try { fs.writeFileSync(path.join(paths.home(), 'ui-port'), String(this.port)); } catch { /* not fatal */ }
        this.app.log.info(`Snully app server on ${this.url}`);
        resolve();
      });
    });
  }

  stop() {
    clearTimeout(this.quitTimer);
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  async _handle(req, res) {
    const host = req.headers.host || '';
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return send(res, 403, { error: 'Bad host' });
    const url = new URL(req.url, this.url);

    if (req.method === 'GET' && STATIC[url.pathname]) {
      const file = STATIC[url.pathname];
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file)],
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: https://crafatar.com https://mc-heads.net; connect-src 'self'",
        'Referrer-Policy': 'no-referrer',
      });
      return res.end(asset(file));
    }

    // The window's line icons, shared with the in-game menu (src/ui/icons.js).
    if (req.method === 'GET' && url.pathname === '/icons.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(`window.SNULLY_ICONS = ${JSON.stringify(uiIcons.ICONS)};\nwindow.SNULLY_PLUGIN_ICONS = ${JSON.stringify(uiIcons.PLUGIN_ICONS)};\n`);
    }

    // Tag icons: /tags/<name>.svg, drawn by assets/tags/icons.js.
    const icon = req.method === 'GET' && /^\/tags\/([a-z-]+)\.svg$/.exec(url.pathname);
    if (icon) {
      const svg = tagIcons.svg(icon[1]);
      if (!svg) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      return res.end(svg);
    }

    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${this.port}` && origin !== `http://localhost:${this.port}`) return send(res, 403, { error: 'Bad origin' });
    const token = req.headers['x-snully-token'];
    if (typeof token !== 'string' || !safeEqual(token, this.token)) return send(res, 401, { error: 'Open the Snully app with the link from the console or /snully config.' });

    // Which Snully window is asking: the main window's polls keep "quit when closed" from firing.
    const view = req.headers['x-snully-view'];
    if (view === 'window' || view === 'overlay') this.seen[view] = Date.now();
    if (view === 'agent' && req.method === 'GET' && this.app.inject) this.app.inject.agentSeen({ glyphs: url.searchParams.get('glyphs') === '1', pid: Number(url.searchParams.get('pid')) || 0 });
    const body = req.method === 'GET' ? null : await readBody(req);
    try {
      const out = await this._route(req.method, url.pathname.split('/').slice(2).filter(Boolean), body);
      send(res, 200, out ?? { ok: true });
    } catch (err) {
      send(res, err.status || 400, { error: err.userMessage || err.message });
    }
  }

  async _route(method, parts, body) {
    const app = this.app;
    const [area, name, action] = parts;
    const key = `${method} ${area}`;
    switch (key) {
      case 'GET state': return this._state();
      case 'GET config': return this._config();
      case 'PATCH config': {
        const validator = EDITABLE[body.key];
        if (!validator) throw new Error(`"${body.key}" cannot be changed here`);
        app.config.set(body.key, validator(body.value));
        if (body.key === 'logging.level') app.log.setLevel(body.value);
        if (body.key === 'target' || body.key === 'servers') app.refreshMotd();
        if (body.key.startsWith('tags.')) {
          if (body.key.endsWith('.apiKey')) {
            const client = app.cheaterTags[body.key.split('.')[1]];
            client.keyInvalid = false;
            client.pausedUntil = 0;
          }
          app.cheaterTags.clearCache();
          app.bus.emit('tags:changed', {});
        }
        return this._config();
      }
      case 'POST session': {
        const s = app.session;
        if (!s) throw new Error('Nobody is connected to Snully.');
        if (name === 'reconnect') { s.connect({ reason: 'manual' }); return { ok: true }; }
        if (name === 'switch') {
          const t = EDITABLE.target(body);
          app.config.set('target', t);
          app.refreshMotd();
          s.switchTarget(t);
          return { ok: true };
        }
        throw new Error('Unknown action');
      }
      case 'GET plugins': return this._plugins();
      case 'POST plugins': {
        if (name === 'reload') { app.plugins.reload(); app.refreshMotd(); return this._plugins(); }
        if (action === 'enable') app.plugins.enable(name);
        else if (action === 'disable') app.plugins.disable(name);
        else if (action === 'permission') {
          const rec = app.plugins.record(name);
          if (!rec || !(rec.meta.permissions || []).includes(body.permission)) throw new Error('Unknown permission');
          const denied = new Set(app.config.get(`plugins.deniedPermissions.${name}`) || []);
          if (body.granted) denied.delete(body.permission); else denied.add(body.permission);
          app.config.set(`plugins.deniedPermissions.${name}`, [...denied]);
          // Restart so the plugin sees the new permission set from the start.
          if (rec.enabled) { app.plugins.disable(name, { persist: false }); app.plugins.enable(name, { persist: false }); }
        } else throw new Error('Unknown action');
        app.refreshMotd();
        return this._plugins();
      }
      case 'PATCH plugins': {
        app.plugins.setConfig(name, body.key, body.value);
        return this._plugins();
      }
      case 'POST panels': {
        // /api/panels/<plugin>/<panelId>
        const rec = app.plugins.record(name);
        const panel = rec && rec.enabled && rec.panels.get(action);
        if (!panel) throw new Error('Panel not found');
        const result = await panel.onAction(body.action, body.rowId ?? null, body.values || {});
        return { result: result ?? null, panel: renderPanel(rec, panel) };
      }
      case 'GET lobby': return this._lobby();
      case 'GET agent': return name === 'icons' ? { icons: agentMenu.icons() } : this._agent();
      case 'POST agent': {
        // The in-game part: what the game sees (direct mode), plus the in-game menu.
        if (name === 'menu') return body.act ? agentMenu.act(app, this, body) : agentMenu.view(app, this, body.route);
        if (name === 'join') { if (app.inject) app.inject.joinResult(body); return { ok: true }; }
        if (app.inject) app.inject.agentSeen({ glyphs: !!body.glyphs, pid: Number(body.pid) || 0, frame: body.frame, auth: body.auth });
        const out = this._agent();
        return { ...out, ...(app.inject ? app.inject.onReport(body) : {}) };
      }
      case 'GET inject': return app.inject ? app.inject.status() : { mode: 'external' };
      case 'POST mode': {
        const mode = body && body.mode;
        if (mode !== 'internal' && mode !== 'external') throw new Error('Pick Internal or External');
        if (body.remember) app.config.set('mode', mode);
        await app.setMode(mode);
        return { ok: true, mode };
      }
      case 'GET share': {
        // Your settings as a share code and file (no keys, servers or sign-in; see settings-share.js).
        const share = settingsShare.collect(app);
        return { code: settingsShare.encode(share), file: share, canUndo: settingsShare.canUndo(), parts: settingsShare.PARTS };
      }
      case 'POST share': {
        if (name === 'preview') return settingsShare.plan(app, settingsShare.decode(body.input));
        if (name === 'import') {
          const parts = Array.isArray(body.parts) ? body.parts.filter((p) => settingsShare.PARTS[p]) : undefined;
          return settingsShare.apply(app, settingsShare.decode(body.input), { parts });
        }
        if (name === 'undo') return settingsShare.undo(app);
        throw new Error('Unknown action');
      }
      case 'GET shortcuts': return shortcuts.status();
      case 'POST shortcuts': return shortcuts.set(name, !!(body && body.on));
      case 'GET hud': return this._hud();
      case 'PATCH hud': {
        agentMenu.setHud(app, body.key, body.value);
        return this._hud();
      }
      case 'POST hud': {
        if (name === 'toastpos') {
          const [v, h] = String(body.corner || '').split('-');
          if (!['top', 'bottom'].includes(v) || !['left', 'right'].includes(h)) throw new Error('Unknown corner');
          app.config.set('notifications.toast.x', h === 'left' ? 0 : 1);
          app.config.set('notifications.toast.y', v === 'bottom' ? 1 : 0);
        } else if (name === 'reset') {
          agentMenu.resetLayout(app);
        } else if (name === 'editor') {
          if (!app.inject || !app.inject.inGame()) throw new Error('Move and resize happens in game: start Internal mode and join, then press Right Shift.');
          app.inject.openMenu('settings/hud');
        } else throw new Error('Unknown action');
        return this._hud();
      }
      case 'GET lookup': return this._lookup(decodeURIComponent(name || ''));
      case 'POST hypixel': {
        if (name !== 'verify') throw new Error('Unknown action');
        if (!app.hypixel.hasKey) return { ok: false, error: 'No key set.' };
        // Any UUID works for a check (an unknown player is still a 200; a bad key is a 403). Yours if connected.
        const uuid = (app.session && app.session.uuid) || 'f7c77d99-9f15-4a66-a87d-c4a51ef30d19';
        try { await app.hypixel.player(uuid, { force: true }); app.bus.emit('hypixel:key-changed', {}); return { ok: true }; }
        catch (err) { return { ok: false, error: err.userMessage || err.message }; }
      }
      case 'POST window': {
        if (name === 'gui') {
          if (!app.inject || !app.inject.inGame()) throw new Error('The in-game menu needs Internal mode and Minecraft running with Snully.');
          app.inject.openMenu('home');
          return { ok: true };
        }
        if (name === 'closed') {
          // Sent as the page goes away. A reload asks again within a moment, so wait before quitting.
          if (body && body.view !== 'window') return { ok: true };
          const at = Date.now();
          clearTimeout(this.quitTimer);
          this.quitTimer = setTimeout(() => {
            if ((this.seen.window || 0) > at) return; // reloaded
            if (app.mode === 'internal') return; // Internal mode runs without the window
            if (app.config.get('window.quitOnClose') === false) return;
            if (typeof app.requestQuit === 'function') { app.log.info('The Snully window was closed: quitting'); app.requestQuit(); }
          }, 2500);
          if (this.quitTimer.unref) this.quitTimer.unref();
          return { ok: true };
        }
        if (name === 'opacity') {
          const v = app.appWindow.setOverlayOpacity(body && body.value);
          return { ok: true, opacity: v };
        }
        if (name === 'show') {
          // A second Snully.exe was started: show this one's window instead.
          const r = await app.appWindow.open();
          return { ok: true, result: r };
        }
        if (name === 'overlay') {
          const r = await app.appWindow.openOverlay();
          if (r === 'unavailable') throw new Error('No Edge or Chrome found to show the overlay.');
          return { ok: true, result: r };
        }
        throw new Error('Unknown action');
      }
      case 'GET logs': return { entries: app.log.root.recent.slice(-200) };
      default: {
        const err = new Error('Not found'); err.status = 404; throw err;
      }
    }
  }

  _state() {
    const app = this.app;
    return {
      version: app.version,
      uptime: Date.now() - app.startedAt,
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      proxy: { ...app.config.get('proxy'), port: app.proxyPort || app.config.get('proxy.port'), configuredPort: app.config.get('proxy.port'), address: app.joinAddress() },
      session: app.sessionInfo(),
      api: { status: app.hypixel.status(), ...app.hypixel.metrics, cached: app.hypixel.cache.size },
      tags: { ...app.cheaterTags.status(), ...app.cheaterTags.metrics, cached: app.cheaterTags.cache.size, sources: app.cheaterTags.describe() },
      window: { open: app.appWindow.isOpen() },
      overlay: { opacity: (app.config.get('window.overlay') || {}).opacity ?? 0.85 },
      auth: { mode: app.config.get('auth.mode'), prompt: app.authPrompt && app.authPrompt.expiresAt > Date.now() ? app.authPrompt : null },
      notifications: app.notifications.history.slice(-30).map((n) => ({ ...n, message: strip(n.message) })),
    };
  }

/** The in-game overlay settings for the window's Overlay and widgets page (same schema as the in-game menu). */
  _hud() {
    const app = this.app;
    const schema = agentMenu.HUD_SCHEMA;
    const values = {};
    for (const sec of schema) for (const st of sec.settings) values[st.key] = app.config.get(st.key);
    const t = app.config.get('notifications.toast') || {};
    return {
      schema, values,
      corners: agentMenu.CORNERS,
      toastCorner: `${(t.y ?? 0) > 0.5 ? 'bottom' : 'top'}-${(t.x ?? 1) < 0.5 ? 'left' : 'right'}`,
      moved: app.config.get('hud.widgets.lineup.x') != null,
      inGame: !!(app.inject && app.inject.inGame && app.inject.inGame()),
    };
  }

  _config() {
    const c = structuredClone(this.app.config.data);
    const key = c.hypixel.apiKey || '';
    c.hypixel.apiKey = key ? `••••••••-••••-••••-••••-••••••••${key.slice(-4)}` : '';
    c.hypixel.apiKeySet = !!key;
    c.hypixel.apiKeyFromEnv = !!process.env.SNULLY_HYPIXEL_KEY;
    for (const src of TAG_SOURCES) {
      const t = c.tags && c.tags[src.id];
      if (!t) continue;
      if (src.auth === 'link') {
        // The link holds the key: only its host leaves Snully.
        t.urlSet = !!t.url;
        t.url = t.url ? `${linkHost(t.url)}/••••••••` : '';
        t.urlFromEnv = !!process.env[`SNULLY_${src.id.toUpperCase()}_LINK`];
      } else {
        t.apiKeySet = !!t.apiKey;
        t.apiKey = mask(t.apiKey);
        t.apiKeyFromEnv = !!process.env[`SNULLY_${src.id.toUpperCase()}_KEY`];
      }
    }
    return c;
  }

  /** Everyone in the tab list, with whatever stats and tags are already cached (no new lookups). */
  _lobby() {
    const app = this.app;
    const tagsPlugin = app.plugins.exports('cheater-tags');
    const encounters = app.plugins.exports('encounters');
    const anticheat = app.plugins.exports('behavior');
    const flagged = anticheat && anticheat.flagged ? anticheat.flagged() : new Map();
    const party = app.plugins.exports('party');
    const game = gameStats.gameOf(app.locraw.current);
    const players = [];
    for (const p of app.world.tab.values()) {
      if (!/^[A-Za-z0-9_]{1,16}$/.test(p.name || '')) continue; // Hypixel's decorative tab rows
      const id = normalizeUuid(p.uuid);
      const raw = app.hypixel.cache.peek(id);
      const bw = raw ? extractBedwars(raw) : null;
      let tags = [];
      try { tags = tagsPlugin ? tagsPlugin.tagsFor(p.uuid) || [] : app.cheaterTags.cached(id) || []; } catch { /* plugin error */ }
      const self = !!app.session && p.uuid === app.session.uuid;
      players.push({
        uuid: p.uuid, name: p.name, ping: p.ping, self,
        nicked: !self && id[12] === '1', // Hypixel gives nicked players version-1 UUIDs looked: raw !== undefined,
        stats: statsView(bw),
        tags: tags.map((t) => publicTag(t, tagsPlugin)),
        view: gameView(game, raw, bw),
        encounters: encounters ? encounters.recent(p.uuid) : 0,
        flags: Object.keys((flagged.get(p.name) || { flags: {} }).flags),
        party: !self && !!(party && party.ignores && party.ignores(p.name)),
      });
    }
    players.sort((a, b) => (b.tags.length - a.tags.length) || ((b.stats?.threat || 0) - (a.stats?.threat || 0)) || a.name.localeCompare(b.name));
    const others = players.filter((p) => !p.self && !p.party);
    const sniperAt = encounters && encounters.threshold ? encounters.threshold() : 3;
    const summary = {
      players: players.length,
      tagged: others.filter((p) => p.tags.length).length,
      risky: others.filter((p) => p.view && p.view.threatLevel >= 3).length,
      snipers: others.filter((p) => p.encounters >= sniperAt).length,
      flagged: others.filter((p) => p.flags.length).length,
      party: players.filter((p) => p.party).length,
    };
    // You: stats for the game you're in, and progress to your next prestige or title.
    let me = null;
    const selfUuid = app.session && app.session.uuid;
    if (selfUuid) {
      const raw = app.hypixel.cache.peek(normalizeUuid(selfUuid));
      const g = game || 'bedwars';
      me = { game: g, view: gameView(g, raw, raw ? extractBedwars(raw) : null), progress: progressFor(g, raw, app.locraw.current && app.locraw.current.mode) };
    }
    return { locraw: app.locraw.current, game: game || 'bedwars', players, summary, me };
  }

  /** What the in-game HUD shows (Internal mode): the lobby lineup, ready to draw. */
  _agent() {
    const app = this.app;
    const connected = !!app.session && app.session.state === 'play';
    const lobby = this._lobby();
    const others = lobby.players.filter((p) => !p.self && !p.party);
    const isHot = (p) => p.tags.length > 0 || p.flags.length > 0 || !!(p.view && p.view.threatLevel >= 4);
    const score = (p) => (p.tags.length ? 4e15 : 0) + (p.flags.length ? 2e15 : 0) + (p.encounters >= 3 ? 1e15 : 0) + Math.min(1e14, (p.view && (p.view.threat ?? p.view.ratio * 100)) || 0);
    others.sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
    const max = app.config.get('hud.rows') ?? 12;
    const list = others.slice(0, max);
    const top = Math.max(4, ...list.map((p) => (p.view && p.view.ratio) || 0));
    const sm = lobby.summary;
    const watch = sm.tagged + sm.flagged;
    const title = !others.length ? 'Waiting for players'
      : watch ? `${watch} player${watch === 1 ? '' : 's'} to watch`
        : sm.risky ? `${sm.risky} strong player${sm.risky === 1 ? '' : 's'} here`
          : sm.snipers ? `${sm.snipers} possible sniper${sm.snipers === 1 ? '' : 's'}` : 'Your lobby looks clean';
    const l = lobby.locraw;
    const where = l ? [l.gametype ? GAMETYPE_NAME[l.gametype] || titleCase(l.gametype) : null,
      l.mode && l.mode !== 'lobby' ? MODE_NAME[l.mode] || titleCase(String(l.mode).replace(/^(BEDWARS|DUELS)_/, '')) : (l.lobbyname ? 'Lobby' : null), l.map].filter(Boolean).join(' · ') : '';
    const rows = list.map((p) => {
      const v = p.view;
      const icons = [...new Set(p.tags.map((t) => t.iconName))];
      if (p.flags.length) icons.push('anticheat');
      return {
        lvl: v ? v.level : p.nicked ? '§8nick' : '§8…',
        name: p.name,
        icons: icons.slice(0, 3),
        val: v ? String(v.ratioText).replace(/§./g, '') : '—',
        bar: v && v.ratio ? Math.sqrt(v.ratio / top) : 0,
        tone: isHot(p) ? 2 : v && v.threatLevel === 3 ? 1 : 0,
      };
    });
    return {
      show: connected && app.mode === 'internal' && app.config.get('hud.enabled') !== false,
      live: connected && app.mode === 'internal',
      title,
      sub: [where, `${others.length} other player${others.length === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
      label: (list.find((p) => p.view) || {}).view?.ratioLabel || 'FKDR',
      rows,
      more: Math.max(0, others.length - list.length),
      glyphs: tagIcons.names(),
      corner: app.config.get('hud.corner') || 'top-left',
      scale: app.config.get('hud.scale') ?? 1,
      menuKey: app.config.get('hud.menuKey') ?? 54,
      ...hudState(app, { game: l && l.gametype ? GAMETYPE_NAME[l.gametype] || titleCase(l.gametype) : null, mode: l && l.mode && l.mode !== 'lobby' ? MODE_NAME[l.mode] || titleCase(String(l.mode).replace(/^(BEDWARS|DUELS)_/, '')) : null }),
      toasts: app.toasts.recent(),
      join: app.inject ? app.inject.pendingJoins() : [],
      menu: app.inject ? app.inject.menuRequest : null,
    };
  }

  /** Look one player up by name: Mojang → Hypixel stats + cheater tags. */
  async _lookup(name) {
    const app = this.app;
    if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Error('Enter a Minecraft username.');
    const profile = await app.mojang.lookup(name).catch((err) => { throw new Error(err.userMessage || err.message); });
    if (!profile) throw new Error(`No Minecraft account is called ${name}.`);
    const out = { name: profile.name, uuid: profile.uuid, stats: null, statsError: null, tags: [], tagErrors: [], firstLogin: null, lastLogin: null, networkLevel: null };
    const [player, tagResult] = await Promise.all([
      app.hypixel.hasKey ? app.hypixel.player(profile.uuid).catch((err) => { out.statsError = err.userMessage || err.message; return undefined; }) : Promise.resolve(undefined),
      app.cheaterTags.lookup(profile.uuid, { name: profile.name }).catch((err) => ({ tags: [], errors: [err] })),
    ]);
    if (!app.hypixel.hasKey) out.statsError = 'Add a Hypixel API key under Connection to see stats.';
    else if (player === null) out.statsError = 'This player has never joined Hypixel.';
    if (player) {
      out.stats = statsView(extractBedwars(player));
      out.firstLogin = player.firstLogin || null;
      out.lastLogin = player.lastLogin || null;
      if (Number.isFinite(player.networkExp)) out.networkLevel = Math.floor((Math.sqrt(2 * player.networkExp + 30625) / 50) - 2.5);
    }
    const tagsPlugin = app.plugins.exports('cheater-tags');
    let local = [];
    try { local = tagsPlugin ? tagsPlugin.localTagsFor(profile.name) || [] : []; } catch { /* ignore */ }
    out.tags = [...tagResult.tags, ...local].map((t) => publicTag(t, tagsPlugin));
    out.tagErrors = tagResult.errors.map((e) => e.userMessage || e.message);
    return out;
  }

  _plugins() {
    const app = this.app;
    return app.plugins.list().map((p) => {
      const rec = app.plugins.record(p.name);
      let status = [];
      if (rec.enabled && rec.statusProvider) {
        try { status = rec.statusProvider() || []; } catch (err) { status = [{ label: 'Status', value: `error: ${err.message}` }]; }
      }
      return {
        ...p,
        schema: (rec.schema || []).map((section) => ({
          title: section.title, description: section.description || '',
          settings: (section.settings || []).map((s) => ({ ...s, onChange: undefined })),
        })),
        config: rec.enabled && rec.config ? rec.config.data : null,
        status: status.map((s) => ({ label: String(s.label), value: strip(String(s.value)) })),
        panels: rec.enabled ? [...rec.panels.values()].map((panel) => renderPanel(rec, panel)) : [],
      };
    });
  }
}

function publicTag(t, tagsPlugin) {
  let icon = null;
  try { icon = tagsPlugin && tagsPlugin.iconFor ? tagsPlugin.iconFor(t) : null; } catch { /* plugin error */ }
  return {
    icon, iconName: tagIcons.iconFor(t), color: tagIcons.colorOf(t).hex, type: t.type || null, source: t.source, label: t.label, severity: t.severity, reason: t.reason || '',
    addedAt: t.addedAt || null, addedBy: t.addedBy || null, verified: !!t.verified, community: !!t.community,
  };
}

function renderPanel(rec, panel) {
  let rows = [];
  let error = null;
  try { rows = panel.rows() || []; } catch (err) { error = err.message; }
  return {
    plugin: rec.name, id: panel.id, title: panel.title, description: panel.description || '',
    columns: panel.columns || [], rowActions: panel.rowActions || [], form: panel.form || null,
    rows: rows.slice(0, 500).map((r) => ({ id: String(r.id), cells: (r.cells || []).map((c) => strip(String(c ?? ''))) })),
    total: rows.length, error,
  };
}

function safeEqual(a, b) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 4 * 1024 * 1024) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

module.exports = { UiServer, EDITABLE };
