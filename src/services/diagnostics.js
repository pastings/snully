'use strict';
const dns = require('dns').promises;
const net = require('net');
const mc = require('minecraft-protocol');
const { componentToLegacy } = require('../core/text');

/** Server list ping (the same request the multiplayer menu makes). */
async function statusPing(host, port, timeoutMs = 6000) {
  const started = Date.now();
  const res = await withTimeout(mc.ping({ host, port, version: '1.8.9', closeTimeout: timeoutMs }), timeoutMs, 'Status ping timed out');
  const description = typeof res.description === 'string' ? res.description : componentToLegacy(res.description || '');
  return {
    latency: Number.isFinite(res.latency) ? res.latency : Date.now() - started,
    online: res.players ? res.players.online : null,
    max: res.players ? res.players.max : null,
    version: res.version ? res.version.name : null,
    motd: description,
  };
}

/** DNS resolution time and address. Falls back gracefully for literal IPs. */
async function dnsTiming(host) {
  if (net.isIP(host)) return { address: host, ms: 0 };
  const t = process.hrtime.bigint();
  const r = await dns.lookup(host);
  return { address: r.address, ms: Number(process.hrtime.bigint() - t) / 1e6 };
}

/** Time to open (and immediately close) a TCP connection. */
function tcpTiming(host, port, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const t = process.hrtime.bigint();
    const sock = net.connect({ host, port });
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('TCP connect timed out')); }, timeoutMs);
    sock.once('connect', () => {
      clearTimeout(timer);
      const ms = Number(process.hrtime.bigint() - t) / 1e6;
      sock.destroy();
      resolve({ ms });
    });
    sock.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]);
}

module.exports = { statusPing, dnsTiming, tcpTiming };
