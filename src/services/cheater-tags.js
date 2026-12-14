'use strict';
// Community cheater lists: Urchin (https://urchin.gg) and Seraph (https://seraph.si).
//
// Urchin ("Coral" API, documented at https://urchin.gg/docs and https://api.urchin.gg/openapi.json):
//   POST /v3/players {uuids:[…≤100]}           → {players: {uuid: TagResponse[]}, displaynames}
//   GET  /v3/player/tags?player=<uuid|name>    → {uuid, displayname, tags: TagResponse[]}
//   TagResponse = {tag_type, reason, added_on (ms), added_by?, added_by_username?, expires_at?, hide_username}
//   Auth: X-API-Key header, or a Minecraft sign-in: POST /v3/auth/minecraft/challenge → {server_id},
//   Mojang joinServer with that server_id, then POST /v3/auth/minecraft {username, server_id} → {token}
//   sent as "Authorization: Bearer <token>" (valid 24 hours). Version 1/2 UUIDs are rejected.
//
// Seraph (endpoint and fields from Seraph's official wrapper, github.com/SeraphMC/node-seraph-api).
// NOTE: seraph.si announced in 2026 that Seraph has ended, its data was erased and its services
// stop responding (api.seraph.si no longer resolves). The client stays for if it ever returns,
// but it is off by default and says so clearly when it cannot be reached.
//   GET https://api.seraph.si/blacklist/<uuid> with header "seraph-api-key"
//   → {success, data: {blacklist: {tagged, reason?, report_type?, timestamp?, verified?}, bot?, annoylist?, …}}
//   Seraph does not publish a full schema, so unknown or missing fields are ignored.
//
// Xadia (https://xadia.club; request and fields as the open-source Mellow mod calls it,
// github.com/Roxiun/Mellow, api/xadia/XadiaApi.java). Keys come from "/key generate" in Xadia's Discord bot.
//   POST https://xadia.club/v1/players {players: [uuid without dashes …≤100], verified_only}
//   header X-API-Key → {results: [{query, found, tags: [{type, label, reason?, verified?}]}]}
//   verified: true/false, or null when that tag type has no verification.
//
// Cubelify-format lists (Antisniper, Caramel, Winstreak, Celestia, Zumo). These services hand out a
// personal link for Cubelify's "custom anti-sniper" (docs.cubelify.com/overlay/features/anti-sniper/custom),
// with your key already in it. Snully calls that link the same way Cubelify does:
//   GET <link> with {{id}} (dashed UUID), {{name}} and {{sources}} filled in; with no placeholders
//   the query fields id and name are added.
//   → {score?: {value, mode?}, tags?: [{icon?: 'mdi-…', text?, tooltip?, color?: 0xRRGGBB, textColor?}]}
//   The link holds the key, so it is stored like a key: masked in the window, never shared or logged.

const { ApiError, TtlCache, Limiter, normalizeUuid, dashUuid } = require('./http-api');

const URCHIN_URL = () => process.env.SNULLY_URCHIN_URL || 'https://api.urchin.gg';
const SERAPH_URL = () => process.env.SNULLY_SERAPH_URL || 'https://api.seraph.si';
const SESSION_URL = () => process.env.SNULLY_SESSION_URL || 'https://sessionserver.mojang.com';
const CACHE_MS = 10 * 60000;

/** severity: cheater > sniper > caution > info */
const SEVERITY_RANK = { cheater: 4, sniper: 3, caution: 2, info: 1 };

/**
 * Every cheater list Snully can ask. kind: how it is called. auth: 'key' (an API key) or 'link'
 * (a personal Cubelify-format link). Order = the order they are shown in.
 */
const SOURCES = [
  { id: 'urchin', name: 'Urchin', kind: 'urchin', auth: 'key', site: 'https://urchin.gg', how: 'Works with your Minecraft sign-in; a key is optional.' },
  { id: 'xadia', name: 'Xadia', kind: 'xadia', auth: 'key', site: 'https://xadia.club', how: 'Get a key with /key generate from the Xadia bot in its Discord.' },
  { id: 'antisniper', name: 'Antisniper', kind: 'cubelify', auth: 'link', site: 'https://antisniper.net', how: 'Paste your personal Cubelify blacklist link from Antisniper.' },
  { id: 'caramel', name: 'Caramel', kind: 'cubelify', auth: 'link', how: 'Paste your personal Cubelify blacklist link from Caramel.' },
  { id: 'winstreak', name: 'Winstreak', kind: 'cubelify', auth: 'link', how: 'Paste your personal Cubelify blacklist link from Winstreak.' },
  { id: 'celestia', name: 'Celestia', kind: 'cubelify', auth: 'link', how: 'Paste your personal Cubelify blacklist link from Celestia.' },
  { id: 'zumo', name: 'Zumo', kind: 'cubelify', auth: 'link', how: 'Paste your personal Cubelify blacklist link from Zumo.' },
  { id: 'seraph', name: 'Seraph', kind: 'seraph', auth: 'key', site: 'https://seraph.si', how: 'Seraph announced in 2026 that it has shut down; kept in case it returns.' },
];
const SOURCE_BY_ID = Object.fromEntries(SOURCES.map((x) => [x.id, x]));
const SOURCE_NAME = { ...Object.fromEntries(SOURCES.map((x) => [x.id, x.name])), local: 'Your blacklist', blacklist: 'Your blacklist' };

/** A Cubelify link: https only (http only to this PC), at most 600 characters, no spaces. */
function checkLink(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { throw new Error('That is not a link. Paste the whole link, starting with https://'); }
  const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new Error('The link must start with https://');
  if (s.length > 600 || /\s/.test(s)) throw new Error('That link is too long or has spaces in it.');
  return s;
}
/** The service's host only, safe to show and log (the rest of the link holds your key). */
function linkHost(link) { try { return new URL(link).host; } catch { return ''; } }

const URCHIN_TYPES = {
  confirmed_cheater: { label: 'Confirmed Cheater', severity: 'cheater' },
  blatant_cheater: { label: 'Blatant Cheater', severity: 'cheater' },
  closet_cheater: { label: 'Closet Cheater', severity: 'cheater' },
  sniper: { label: 'Sniper', severity: 'sniper' },
  replays_needed: { label: 'Replays Needed', severity: 'caution' },
};

const SERAPH_TYPES = {
  cheating_blatant: { label: 'Blatant Cheater', severity: 'cheater' },
  cheating_closet: { label: 'Closet Cheater', severity: 'cheater' },
  sniping: { label: 'Sniper', severity: 'sniper' },
  sniping_legit: { label: 'Legit Sniper', severity: 'sniper' },
  sniping_potential: { label: 'Possible Sniper', severity: 'sniper' },
  alt: { label: 'Alt', severity: 'info' },
  annoy_list: { label: 'Annoy List', severity: 'caution' },
  bot: { label: 'Botting', severity: 'caution' },
  caution: { label: 'Caution', severity: 'caution' },
};

/** "closet_cheater" → "Closet Cheater" for tag types neither list documents. */
function humanize(type) {
  return String(type || 'tag').split(/[_\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

function guessSeverity(type) {
  const t = String(type || '').toLowerCase();
  if (/cheat|hack/.test(t)) return 'cheater';
  if (/snip/.test(t)) return 'sniper';
  return 'caution';
}

function normalizeUrchinTag(t) {
  const known = URCHIN_TYPES[t.tag_type];
  return {
    source: 'urchin',
    type: t.tag_type,
    label: known ? known.label : humanize(t.tag_type),
    severity: known ? known.severity : guessSeverity(t.tag_type),
    reason: typeof t.reason === 'string' ? t.reason : '',
    addedAt: Number.isFinite(t.added_on) ? t.added_on : null,
    addedBy: t.hide_username ? null : (t.added_by_username || null),
    expiresAt: Number.isFinite(t.expires_at) ? t.expires_at : null,
    verified: t.tag_type === 'confirmed_cheater',
  };
}

function toMs(v) {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(n)) return null;
  return n < 1e12 ? n * 1000 : n; // seconds or milliseconds
}

function normalizeSeraph(body) {
  const d = body && body.data;
  if (!d || typeof d !== 'object') return [];
  const out = [];
  const bl = d.blacklist;
  if (bl && bl.tagged) {
    const known = SERAPH_TYPES[bl.report_type];
    out.push({
      source: 'seraph',
      type: bl.report_type || 'blacklist',
      label: known ? known.label : (bl.report_type ? humanize(bl.report_type) : 'Blacklisted'),
      severity: known ? known.severity : (bl.report_type ? guessSeverity(bl.report_type) : 'cheater'),
      reason: typeof bl.reason === 'string' ? bl.reason : (typeof bl.tooltip === 'string' ? bl.tooltip : ''),
      addedAt: toMs(bl.timestamp),
      addedBy: null,
      expiresAt: null,
      verified: bl.verified === true,
    });
  }
  if (d.bot && d.bot.tagged) {
    out.push({ source: 'seraph', type: 'bot', label: 'Bot', severity: 'caution', reason: d.bot.unidentified ? 'Unidentified bot account' : '', addedAt: null, addedBy: null, expiresAt: null, verified: false });
  }
  if (d.annoylist && d.annoylist.tagged) {
    out.push({ source: 'seraph', type: 'annoy_list', label: 'Annoy List', severity: 'caution', reason: typeof d.annoylist.tooltip === 'string' ? d.annoylist.tooltip : '', addedAt: null, addedBy: null, expiresAt: null, verified: false });
  }
  return out;
}

async function readError(res) {
  try { const b = await res.json(); return b && (b.error || b.message || b.cause) ? String(b.error || b.message || b.cause) : `HTTP ${res.status}`; } catch { return `HTTP ${res.status}`; }
}

class UrchinClient {
  constructor(app) {
    this.app = app;
    this.log = app.log.child('urchin');
    this.token = null;
    this.tokenExpires = 0;
    this.signingIn = null;
    this.pausedUntil = 0;
    this.keyInvalid = false;
    this.lastError = null;
    this.queue = new Map(); // uuid -> [{resolve, reject}]
    this.timer = null;
    app.config.onChange((key) => {
      if (key.startsWith('tags.urchin')) { this.keyInvalid = false; this.pausedUntil = 0; }
    });
  }

  key() { return process.env.SNULLY_URCHIN_KEY || this.app.config.get('tags.urchin.apiKey') || ''; }

  /** How Snully authenticates: 'key', 'minecraft' (Microsoft sign-in of the current session) or null. */
  authMode() {
    if (this.key()) return 'key';
    const s = this.app.session;
    if (s && s.mcAuth) return 'minecraft';
    // Internal mode without the proxy: the game itself does Mojang's part of the sign-in.
    if (s && s.direct && this.app.inject && this.app.inject.canSignIn()) return 'minecraft';
    return null;
  }

  status() {
    if (!this.authMode()) return 'no-auth';
    if (this.keyInvalid) return 'invalid';
    if (Date.now() < this.pausedUntil) return 'rate-limited';
    return 'ok';
  }

  async _headers() {
    const key = this.key();
    if (key) return { 'X-API-Key': key };
    return { Authorization: `Bearer ${await this._token()}` };
  }

  async _token() {
    if (this.token && Date.now() < this.tokenExpires) return this.token;
    if (!this.signingIn) {
      this.signingIn = this._signIn().finally(() => { this.signingIn = null; });
    }
    return this.signingIn;
  }

  async _signIn() {
    const s = this.app.session;
    const auth = s && s.mcAuth;
    const viaGame = !auth && s && s.direct && this.app.inject && this.app.inject.canSignIn();
    if (!auth && !viaGame) throw new ApiError('NO_AUTH', 'no session', 'Urchin needs you to be signed in (join through Snully, or Internal mode) or an Urchin API key.');
    const ch = await fetch(`${URCHIN_URL()}/v3/auth/minecraft/challenge`, { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!ch.ok) throw new ApiError('HTTP', await readError(ch), `Urchin sign-in failed (${ch.status}).`);
    const { server_id: serverId } = await ch.json();
    if (typeof serverId !== 'string') throw new ApiError('HTTP', 'bad challenge', 'Urchin sign-in failed (unexpected reply).');
    let username;
    if (auth) {
      const join = await fetch(`${SESSION_URL()}/session/minecraft/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: auth.token, selectedProfile: normalizeUuid(auth.profile.id), serverId }),
        signal: AbortSignal.timeout(8000),
      });
      if (!join.ok) throw new ApiError('HTTP', `mojang join ${join.status}`, 'Urchin sign-in failed: Mojang did not accept the session.');
      username = auth.profile.name;
    } else {
      // The game tells Mojang it is joining this server id with its own session; its token never leaves it.
      try { await this.app.inject.gameJoin(serverId); }
      catch (err) { throw new ApiError('HTTP', `game join: ${err.message}`, `Urchin sign-in failed: ${err.message}`); }
      username = s.username;
    }
    const res = await fetch(`${URCHIN_URL()}/v3/auth/minecraft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, server_id: serverId }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new ApiError(res.status === 403 ? 'FORBIDDEN' : 'HTTP', await readError(res), `Urchin sign-in was refused (${res.status}).`);
    const body = await res.json();
    if (typeof body.token !== 'string') throw new ApiError('HTTP', 'no token', 'Urchin sign-in failed (unexpected reply).');
    this.token = body.token;
    this.tokenExpires = Date.now() + 23 * 3600000; // tokens last 24 hours
    this.log.info(`Signed in to Urchin as ${username}${viaGame ? ' (through the game)' : ''}`);
    return this.token;
  }

  /** Tags for one UUID (batched with other lookups made at the same time). */
  lookup(uuid) {
    return new Promise((resolve, reject) => {
      const id = normalizeUuid(uuid);
      if (!this.queue.has(id)) this.queue.set(id, []);
      this.queue.get(id).push({ resolve, reject });
      if (!this.timer) this.timer = setTimeout(() => this._flush(), 150);
    });
  }

  async _flush() {
    this.timer = null;
    const batch = [...this.queue.entries()].slice(0, 100);
    for (const [id] of batch) this.queue.delete(id);
    if (this.queue.size && !this.timer) this.timer = setTimeout(() => this._flush(), 150);
    try {
      const result = await this._post(batch.map(([id]) => id), true);
      for (const [id, waiters] of batch) for (const w of waiters) w.resolve(result.get(id) || []);
    } catch (err) {
      for (const [, waiters] of batch) for (const w of waiters) w.reject(err);
    }
  }

  async _post(uuids, retry) {
    if (Date.now() < this.pausedUntil) throw new ApiError('RATE_LIMITED', 'paused', 'Urchin rate limit reached; trying again shortly.');
    if (this.keyInvalid) throw new ApiError('INVALID_KEY', 'invalid key', 'Your Urchin API key was rejected. Set a new one with /snully urchinkey <key>.');
    const res = await fetch(`${URCHIN_URL()}/v3/players`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this._headers()) },
      body: JSON.stringify({ uuids }),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 401 && !this.key() && retry) { this.token = null; return this._post(uuids, false); }
    if (res.status === 401 || res.status === 403) {
      if (this.key()) this.keyInvalid = true;
      this.lastError = await readError(res);
      throw new ApiError('INVALID_KEY', this.lastError, res.status === 403 ? 'Urchin refused the request (key or account locked).' : 'Your Urchin API key was rejected.');
    }
    if (res.status === 429) {
      const after = Number(res.headers.get('retry-after')) || 60;
      this.pausedUntil = Date.now() + after * 1000;
      throw new ApiError('RATE_LIMITED', 'rate limited', 'Urchin rate limit reached; trying again shortly.');
    }
    if (!res.ok) { this.lastError = await readError(res); throw new ApiError('HTTP', this.lastError, `Urchin error: ${this.lastError}`); }
    const body = await res.json();
    const out = new Map();
    for (const [id, tags] of Object.entries((body && body.players) || {})) {
      out.set(normalizeUuid(id), Array.isArray(tags) ? tags.map(normalizeUrchinTag) : []);
    }
    return out;
  }
}

class SeraphClient {
  constructor(app) {
    this.app = app;
    this.log = app.log.child('seraph');
    this.limiter = new Limiter(3);
    this.pausedUntil = 0;
    this.keyInvalid = false;
    this.lastError = null;
    app.config.onChange((key) => { if (key.startsWith('tags.seraph')) { this.keyInvalid = false; this.pausedUntil = 0; } });
  }

  key() { return process.env.SNULLY_SERAPH_KEY || this.app.config.get('tags.seraph.apiKey') || ''; }

  status() {
    if (!this.key()) return 'no-auth';
    if (this.keyInvalid) return 'invalid';
    if (Date.now() < this.pausedUntil) return 'rate-limited';
    return 'ok';
  }

  lookup(uuid) {
    return this.limiter.run(async () => {
      if (Date.now() < this.pausedUntil) throw new ApiError('RATE_LIMITED', 'paused', 'Seraph rate limit reached; trying again shortly.');
      let res;
      try {
        res = await fetch(`${SERAPH_URL()}/blacklist/${dashUuid(uuid)}`, {
          headers: { 'seraph-api-key': this.key() },
          signal: AbortSignal.timeout(10000),
        });
      } catch (err) {
        this.pausedUntil = Date.now() + 10 * 60000; // don't keep knocking on a service that is gone
        this.lastError = err.message;
        throw new ApiError('UNREACHABLE', err.message, 'Seraph is not responding. Seraph announced in 2026 that it has shut down; turn it off in /snully config general.');
      }
      if (res.status === 404) return [];
      if (res.status === 401 || res.status === 403) {
        this.keyInvalid = true;
        this.lastError = await readError(res);
        throw new ApiError('INVALID_KEY', this.lastError, 'Your Seraph API key was rejected. Set a new one with /snully seraphkey <key>.');
      }
      if (res.status === 429) {
        this.pausedUntil = Date.now() + (Number(res.headers.get('retry-after')) || 60) * 1000;
        throw new ApiError('RATE_LIMITED', 'rate limited', 'Seraph rate limit reached; trying again shortly.');
      }
      if (!res.ok) { this.lastError = await readError(res); throw new ApiError('HTTP', this.lastError, `Seraph error: ${this.lastError}`); }
      return normalizeSeraph(await res.json());
    });
  }
}

const XADIA_URL = () => process.env.SNULLY_XADIA_URL || 'https://xadia.club';

/**
 * The type Snully knows for a tag from another list, so it gets the matching badge and icon
 * (Blatant, Closet, Sniper…). Unknown kinds keep their own name.
 */
function canonType(type, hint) {
  const h = `${type} ${hint || ''}`.toLowerCase().replace(/[_-]+/g, ' ');
  if (/confirm/.test(h) && /cheat|hack/.test(h)) return 'confirmed_cheater';
  if (/\bbc\b|blatant/.test(h)) return 'blatant_cheater';
  if (/\bcc\b|closet/.test(h)) return 'closet_cheater';
  if (/(possible|potential|maybe|chance).*snip|snip.*(possible|potential|chance)/.test(h)) return 'possible_sniper';
  if (/legit.*snip/.test(h)) return 'sniping_legit';
  if (/snip/.test(h)) return 'sniper';
  if (/replay/.test(h)) return 'replays_needed';
  if (/\bbot/.test(h)) return 'bot';
  if (/\balt\b/.test(h)) return 'alt';
  if (/annoy/.test(h)) return 'annoy_list';
  return String(type || 'tag').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'tag';
}

function normalizeXadiaTag(t) {
  const type = typeof t.type === 'string' ? t.type : 'tag';
  const label = typeof t.label === 'string' && t.label.trim() ? t.label.trim() : humanize(type);
  return {
    source: 'xadia',
    type: canonType(type, label),
    label,
    severity: guessSeverity(`${type} ${label}`),
    reason: typeof t.reason === 'string' ? t.reason : '',
    addedAt: toMs(t.added_at ?? t.timestamp ?? null),
    addedBy: null,
    expiresAt: null,
    verified: t.verified === true,
    unverified: t.verified === false,
  };
}

/** Cubelify tags → Snully tags. Text like "BC", "Sniper" or a tooltip tells the kind. */
function normalizeCubelify(body, source) {
  const tags = body && Array.isArray(body.tags) ? body.tags : [];
  const out = [];
  for (const t of tags) {
    if (!t || typeof t !== 'object') continue;
    const text = typeof t.text === 'string' ? t.text.replace(/§./g, '').trim() : '';
    const tip = typeof t.tooltip === 'string' ? t.tooltip.replace(/§./g, '').trim() : '';
    const icon = typeof t.icon === 'string' ? t.icon : '';
    const hint = `${text} ${tip} ${icon}`.toLowerCase();
    if (!text && !tip) continue;
    const short = { bc: 'Blatant Cheater', cc: 'Closet Cheater', s: 'Sniper', b: 'Booster' }[text.toLowerCase()];
    let severity = guessSeverity(hint);
    if (/\b(bc|cc|blatant|closet)\b/.test(hint)) severity = 'cheater';
    else if (/\bs\b|sniper/.test(hint) && severity !== 'cheater') severity = 'sniper';
    else if (/verified|check|legit|trusted/.test(hint) && severity === 'caution') severity = 'info';
    const label = short || (text && text.length > 2 && !/^[\d.%]+$/.test(text) ? text : tip || text);
    out.push({
      source,
      type: canonType(label, hint),
      label,
      severity,
      reason: label === tip ? (text && text !== label ? text : '') : tip,
      addedAt: null,
      addedBy: null,
      expiresAt: null,
      verified: false,
    });
  }
  return out;
}

class XadiaClient {
  constructor(app) {
    this.app = app;
    this.log = app.log.child('xadia');
    this.pausedUntil = 0;
    this.keyInvalid = false;
    this.lastError = null;
    this.queue = new Map();
    this.timer = null;
    app.config.onChange((key) => { if (key.startsWith('tags.xadia')) { this.keyInvalid = false; this.pausedUntil = 0; } });
  }

  key() { return process.env.SNULLY_XADIA_KEY || this.app.config.get('tags.xadia.apiKey') || ''; }

  status() {
    if (!this.key()) return 'no-auth';
    if (this.keyInvalid) return 'invalid';
    if (Date.now() < this.pausedUntil) return 'rate-limited';
    return 'ok';
  }

  lookup(uuid) {
    return new Promise((resolve, reject) => {
      const id = normalizeUuid(uuid);
      if (!this.queue.has(id)) this.queue.set(id, []);
      this.queue.get(id).push({ resolve, reject });
      if (!this.timer) this.timer = setTimeout(() => this._flush(), 150);
    });
  }

  async _flush() {
    this.timer = null;
    const batch = [...this.queue.entries()].slice(0, 100);
    for (const [id] of batch) this.queue.delete(id);
    if (this.queue.size && !this.timer) this.timer = setTimeout(() => this._flush(), 150);
    try {
      const result = await this._post(batch.map(([id]) => id));
      for (const [id, waiters] of batch) for (const w of waiters) w.resolve(result.get(id) || []);
    } catch (err) {
      for (const [, waiters] of batch) for (const w of waiters) w.reject(err);
    }
  }

  async _post(ids) {
    if (Date.now() < this.pausedUntil) throw new ApiError('RATE_LIMITED', 'paused', 'Xadia rate limit reached; trying again shortly.');
    if (this.keyInvalid) throw new ApiError('INVALID_KEY', 'invalid key', 'Your Xadia API key was rejected. Set a new one with /snully xadiakey <key>.');
    let res;
    try {
      res = await fetch(`${XADIA_URL()}/v1/players`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-API-Key': this.key() },
        body: JSON.stringify({ players: ids, verified_only: this.app.config.get('tags.xadia.verifiedOnly') === true }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
    } catch (err) {
      this.pausedUntil = Date.now() + 2 * 60000;
      this.lastError = err.message;
      throw new ApiError('UNREACHABLE', err.message, 'Xadia is not responding; trying again in a few minutes.');
    }
    if (res.status === 401 || res.status === 403) {
      this.keyInvalid = true;
      this.lastError = await readError(res);
      throw new ApiError('INVALID_KEY', this.lastError, 'Your Xadia API key was rejected. Set a new one with /snully xadiakey <key>.');
    }
    if (res.status === 429) {
      this.pausedUntil = Date.now() + (Number(res.headers.get('retry-after')) || 60) * 1000;
      throw new ApiError('RATE_LIMITED', 'rate limited', 'Xadia rate limit reached; trying again shortly.');
    }
    if (!res.ok) { this.lastError = await readError(res); throw new ApiError('HTTP', this.lastError, `Xadia error: ${this.lastError}`); }
    const body = await res.json().catch(() => null);
    if (!body || !Array.isArray(body.results)) throw new ApiError('HTTP', 'bad reply', 'Xadia sent an unexpected reply.');
    const out = new Map();
    body.results.forEach((r, i) => {
      if (!r || typeof r !== 'object') return;
      const id = typeof r.query === 'string' && r.query ? normalizeUuid(r.query) : ids[i];
      out.set(id, r.found && Array.isArray(r.tags) ? r.tags.filter((t) => t && typeof t === 'object').map(normalizeXadiaTag) : []);
    });
    return out;
  }
}

/** One Cubelify-format list, called with the personal link its service gave you. */
class CubelifyClient {
  constructor(app, source) {
    this.app = app;
    this.source = source;
    this.log = app.log.child(source.id);
    this.limiter = new Limiter(3);
    this.pausedUntil = 0;
    this.keyInvalid = false;
    this.lastError = null;
    app.config.onChange((key) => { if (key.startsWith(`tags.${source.id}`)) { this.keyInvalid = false; this.pausedUntil = 0; } });
  }

  link() { return process.env[`SNULLY_${this.source.id.toUpperCase()}_LINK`] || this.app.config.get(`tags.${this.source.id}.url`) || ''; }

  status() {
    if (!this.link()) return 'no-auth';
    if (this.keyInvalid) return 'invalid';
    if (Date.now() < this.pausedUntil) return 'rate-limited';
    return 'ok';
  }

  /** The link for one player, filled in the way Cubelify does it. */
  url(uuid, name) {
    const link = this.link();
    const id = dashUuid(uuid);
    if (/\{\{(id|name|uuid|sources)\}\}/.test(link)) {
      return link.replace(/\{\{(id|uuid)\}\}/g, encodeURIComponent(id)).replace(/\{\{name\}\}/g, encodeURIComponent(name || ''))
        .replace(/\{\{sources\}\}/g, 'GAME');
    }
    const u = new URL(link);
    u.searchParams.set('id', id);
    if (name) u.searchParams.set('name', name); else u.searchParams.delete('name');
    return u.toString();
  }

  lookup(uuid, name) {
    const nm = this.source.name;
    return this.limiter.run(async () => {
      if (Date.now() < this.pausedUntil) throw new ApiError('RATE_LIMITED', 'paused', `${nm} is paused for a moment (rate limit or no answer).`);
      let res;
      try {
        res = await fetch(this.url(uuid, name), { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000) });
      } catch (err) {
        this.pausedUntil = Date.now() + 2 * 60000;
        this.lastError = err.name === 'TimeoutError' ? 'timed out' : 'could not connect';
        throw new ApiError('UNREACHABLE', this.lastError, `${nm} is not responding (${linkHost(this.link())}); trying again in a few minutes.`);
      }
      if (res.status === 404) return [];
      if (res.status === 401 || res.status === 403) {
        this.keyInvalid = true;
        this.lastError = `HTTP ${res.status}`; // the reply may echo the link; keep only the status
        throw new ApiError('INVALID_KEY', this.lastError, `${nm} refused your link. Paste a new one from ${nm}.`);
      }
      if (res.status === 429) {
        this.pausedUntil = Date.now() + (Number(res.headers.get('retry-after')) || 60) * 1000;
        throw new ApiError('RATE_LIMITED', 'rate limited', `${nm} rate limit reached; trying again shortly.`);
      }
      if (!res.ok) { this.lastError = `HTTP ${res.status}`; throw new ApiError('HTTP', this.lastError, `${nm} error (${res.status}).`); }
      const body = await res.json().catch(() => null);
      if (!body || typeof body !== 'object') throw new ApiError('HTTP', 'bad reply', `${nm} did not send Cubelify tags. Check the link.`);
      return normalizeCubelify(body, this.source.id);
    });
  }
}

/**
 * Combined, cached cheater-tag lookups across every source that is enabled and authenticated.
 * Result per player: an array of normalized tags (empty = checked, nothing found).
 */
class CheaterTags {
  constructor(app) {
    this.app = app;
    this.urchin = new UrchinClient(app);
    this.seraph = new SeraphClient(app);
    this.xadia = new XadiaClient(app);
    for (const src of SOURCES) if (src.kind === 'cubelify') this[src.id] = new CubelifyClient(app, src);
    this.cache = new TtlCache({ ttlMs: CACHE_MS, max: 5000 });
    this.inflight = new Map();
    this.names = new Map(); // names given with lookups, for players not in the tab list
    this.metrics = { lookups: 0, errors: 0 };
  }

  sources() {
    // Urchin is on unless turned off; the others only when turned on.
    return SOURCES.filter((x) => (x.id === 'urchin' ? this.app.config.get('tags.urchin.enabled') !== false : this.app.config.get(`tags.${x.id}.enabled`) === true)).map((x) => x.id);
  }

  /** Every source's state ('ok', 'no-auth', 'invalid', 'rate-limited'), which are on, and Urchin's sign-in. */
  status() {
    const out = { urchinAuth: this.urchin.authMode(), enabled: this.sources() };
    for (const x of SOURCES) out[x.id] = this[x.id].status();
    return out;
  }

  /** Details per source for the settings pages: name, how to connect, state, last error (never the key or link). */
  describe() {
    const enabled = this.sources();
    return SOURCES.map((x) => ({
      id: x.id, name: x.name, auth: x.auth, site: x.site || null, how: x.how,
      enabled: enabled.includes(x.id), status: this[x.id].status(), host: x.auth === 'link' ? linkHost(this[x.id].link()) : null,
      error: this[x.id].lastError || null,
    }));
  }

  /** A player's name for lists that look up by name (Cubelify links with {{name}}). */
  _name(id) {
    for (const [u, e] of (this.app.world && this.app.world.tab) || []) if (normalizeUuid(u) === id) return e.name;
    const s = this.app.session;
    if (s && s.uuid && normalizeUuid(s.uuid) === id) return s.username;
    return '';
  }

  /** Cached tags for a UUID: undefined = not looked up yet. */
  cached(uuid) { return this.cache.get(normalizeUuid(uuid)); }

  clearCache() { this.cache.clear(); }

  /**
   * Look up one player (version-4 UUID). Sources that fail are skipped; their errors are
   * returned in `errors` so callers can tell the user once.
   * @returns {Promise<{tags: object[], errors: ApiError[]}>}
   */
  async lookup(uuid, { force = false, name = '' } = {}) {
    const id = normalizeUuid(uuid);
    if (name) { this.names.set(id, name); if (this.names.size > 2000) this.names.delete(this.names.keys().next().value); }
    if (!force) {
      const hit = this.cache.get(id);
      if (hit !== undefined) return { tags: hit, errors: [] };
    }
    if (this.inflight.has(id)) return this.inflight.get(id);
    const p = this._lookup(id).finally(() => this.inflight.delete(id));
    this.inflight.set(id, p);
    return p;
  }

  async _lookup(id) {
    const jobs = [];
    let skipped = false;
    for (const s of this.sources()) {
      const client = this[s];
      if (client.status() === 'no-auth') { skipped = true; continue; }
      if (client.status() === 'invalid') continue;
      const name = SOURCE_BY_ID[s].kind === 'cubelify' ? (this.names.get(id) || this._name(id)) : undefined;
      jobs.push(client.lookup(id, name).then((tags) => ({ tags }), (error) => ({ error })));
    }
    this.metrics.lookups++;
    const results = await Promise.all(jobs);
    const tags = [];
    const errors = [];
    for (const r of results) {
      if (r.error) { errors.push(r.error); this.metrics.errors++; } else tags.push(...r.tags);
    }
    tags.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    // Only cache complete answers, so a failed source is retried next time.
    // A source that could not sign in yet (the game is still starting) is asked again soon.
    if (!errors.length && skipped) this.cache.set(id, tags, 30000);
    else if (!errors.length) this.cache.set(id, tags);
    else if (tags.length) this.cache.set(id, tags, 60000);
    return { tags, errors };
  }
}

module.exports = {
  CheaterTags, UrchinClient, SeraphClient, XadiaClient, CubelifyClient,
  normalizeUrchinTag, normalizeSeraph, normalizeXadiaTag, normalizeCubelify, canonType, humanize, SEVERITY_RANK,
  SOURCES, SOURCE_BY_ID, SOURCE_NAME, checkLink, linkHost,
};
