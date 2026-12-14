'use strict';

class ApiError extends Error {
  constructor(code, message, userMessage) {
    super(message);
    this.code = code;
    this.userMessage = userMessage || message;
  }
}

/** Small TTL cache with a size cap (oldest entries evicted first). */
class TtlCache {
  constructor({ ttlMs, max = 2000 }) {
    this.ttlMs = ttlMs;
    this.max = max;
    this.map = new Map();
  }

  get(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (Date.now() - e.at > (e.ttl ?? this.ttlMs)) { this.map.delete(key); return undefined; }
    return e.value;
  }

  /** Cached entry even if expired (for stale-while-error). */
  peek(key) {
    return this.map.get(key)?.value;
  }

  set(key, value, ttl) {
    this.map.delete(key);
    this.map.set(key, { value, at: Date.now(), ttl });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }

  clear() { this.map.clear(); }
  get size() { return this.map.size; }
}

/** Promise concurrency limiter. */
class Limiter {
  constructor(max) { this.max = max; this.active = 0; this.queue = []; }
  run(fn) {
    return new Promise((resolve, reject) => {
      const task = () => {
        this.active++;
        Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          this.active--;
          const next = this.queue.shift();
          if (next) next();
        });
      };
      if (this.active < this.max) task(); else this.queue.push(task);
    });
  }
  get pending() { return this.queue.length; }
}

function normalizeUuid(uuid) {
  return String(uuid).replace(/-/g, '').toLowerCase();
}

function dashUuid(uuid) {
  const u = normalizeUuid(uuid);
  return `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20)}`;
}

/**
 * Hypixel public API (https://api.hypixel.net/v2). Needs the user's own API key.
 * Caches per UUID, de-duplicates in-flight requests, limits concurrency and
 * backs off when Hypixel reports the rate limit is exhausted.
 */
class HypixelApi {
  constructor({ config, log, fetchImpl = globalThis.fetch }) {
    this.config = config;
    this.log = log;
    this.fetch = fetchImpl;
    this.cache = new TtlCache({ ttlMs: (config.get('hypixel.cacheMinutes') || 15) * 60000, max: 3000 });
    this.inflight = new Map();
    this.limiter = new Limiter(config.get('hypixel.maxConcurrent') || 3);
    this.pausedUntil = 0;
    this.keyInvalid = false;
    this.metrics = { requests: 0, cacheHits: 0, errors: 0, rateLimited: 0, remaining: null, lastError: null };
    config.onChange((key) => {
      if (key === 'hypixel.apiKey') { this.keyInvalid = false; this.pausedUntil = 0; }
      if (key === 'hypixel.cacheMinutes') this.cache.ttlMs = (config.get('hypixel.cacheMinutes') || 15) * 60000;
    });
  }

  get hasKey() { return !!this.config.hypixelKey(); }

  status() {
    if (!this.hasKey) return 'missing';
    if (this.keyInvalid) return 'invalid';
    if (Date.now() < this.pausedUntil) return 'rate-limited';
    return 'ok';
  }

  /** Raw `player` object for a UUID, or null if they never joined Hypixel. */
  async player(uuid, { force = false } = {}) {
    const id = normalizeUuid(uuid);
    if (!force) {
      const cached = this.cache.get(id);
      if (cached !== undefined) { this.metrics.cacheHits++; return cached; }
    }
    if (this.inflight.has(id)) return this.inflight.get(id);
    const p = this.limiter.run(() => this._request(`/v2/player?uuid=${id}`))
      .then((body) => {
        const player = body.player || null;
        this.cache.set(id, player);
        return player;
      })
      .finally(() => this.inflight.delete(id));
    this.inflight.set(id, p);
    return p;
  }

  /** Online status `{ online, gameType, mode, map }` (players can hide it in their Hypixel settings). */
  async onlineStatus(uuid) {
    const body = await this.limiter.run(() => this._request(`/v2/status?uuid=${normalizeUuid(uuid)}`));
    return body.session || { online: false };
  }

  async _request(path) {
    const key = this.config.hypixelKey();
    if (!key) throw new ApiError('NO_KEY', 'No Hypixel API key', 'No Hypixel API key set. Use /snully apikey <key> or the Snully app.');
    if (this.keyInvalid) throw new ApiError('INVALID_KEY', 'Invalid Hypixel API key', 'Hypixel rejected your API key. Development keys expire after 3 days: make a new one at developer.hypixel.net, then /snully apikey <key>.');
    const wait = this.pausedUntil - Date.now();
    if (wait > 0) throw new ApiError('RATE_LIMITED', 'Rate limited', `Hypixel rate limit reached, retrying in ${Math.ceil(wait / 1000)}s.`);

    this.metrics.requests++;
    let res;
    try {
      res = await this.fetch(`https://api.hypixel.net${path}`, {
        headers: { 'API-Key': key, 'User-Agent': 'Snully' },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      this.metrics.errors++;
      this.metrics.lastError = err.message;
      throw new ApiError('NETWORK', err.message, 'Could not reach the Hypixel API.');
    }
    const remaining = res.headers.get('ratelimit-remaining');
    if (remaining !== null) this.metrics.remaining = Number(remaining);
    if (res.status === 429 || (remaining !== null && Number(remaining) <= 0)) {
      const reset = Number(res.headers.get('ratelimit-reset') || res.headers.get('retry-after') || 30);
      this.pausedUntil = Date.now() + Math.max(1, reset) * 1000;
      if (res.status === 429) {
        this.metrics.rateLimited++;
        throw new ApiError('RATE_LIMITED', 'Rate limited', `Hypixel rate limit reached, retrying in ${reset}s.`);
      }
    }
    if (res.status === 403) {
      this.keyInvalid = true;
      this.metrics.errors++;
      throw new ApiError('INVALID_KEY', 'Invalid API key', 'Hypixel rejected your API key. Development keys expire after 3 days: make a new one at developer.hypixel.net, then /snully apikey <key>.');
    }
    let body;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok || !body || body.success === false) {
      this.metrics.errors++;
      const cause = body && body.cause ? body.cause : `HTTP ${res.status}`;
      this.metrics.lastError = cause;
      throw new ApiError('API', cause, `Hypixel API error: ${cause}`);
    }
    return body;
  }
}

/** Mojang profile lookups (name ⇄ UUID). No key needed. */
class MojangApi {
  constructor({ log, fetchImpl = globalThis.fetch }) {
    this.log = log;
    this.fetch = fetchImpl;
    this.byName = new TtlCache({ ttlMs: 6 * 3600 * 1000, max: 5000 });
    this.limiter = new Limiter(2);
  }

  /** @returns {Promise<{uuid: string, name: string} | null>} */
  async lookup(name) {
    const key = String(name).toLowerCase();
    if (!/^[a-z0-9_]{1,16}$/.test(key)) return null;
    const cached = this.byName.get(key);
    if (cached !== undefined) return cached;
    const res = await this.limiter.run(() => this.fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(8000),
    })).catch((err) => { throw new ApiError('NETWORK', err.message, 'Could not reach Mojang.'); });
    if (res.status === 204 || res.status === 404) { this.byName.set(key, null, 10 * 60000); return null; }
    if (res.status === 429) throw new ApiError('RATE_LIMITED', 'Mojang rate limit', 'Mojang is rate limiting lookups, try again shortly.');
    if (!res.ok) throw new ApiError('API', `HTTP ${res.status}`, `Mojang lookup failed (HTTP ${res.status}).`);
    const body = await res.json();
    const out = { uuid: dashUuid(body.id), name: body.name };
    this.byName.set(key, out);
    return out;
  }

  remember(name, uuid) {
    this.byName.set(String(name).toLowerCase(), { uuid: dashUuid(uuid), name });
  }
}

module.exports = { HypixelApi, MojangApi, ApiError, TtlCache, Limiter, normalizeUuid, dashUuid };
