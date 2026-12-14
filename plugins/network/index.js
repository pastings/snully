'use strict';
// Network — latency tracking, spike alerts, connection diagnostics and session numbers.

const BARS = '▁▂▃▄▅▆▇█';

module.exports = {
  meta: {
    name: 'network',
    displayName: 'Network',
    version: '1.0.0',
    author: 'Snully',
    description: 'Your latency as Hypixel measures it, lag spike alerts, /snully ping and connection diagnostics.',
    snully: '>=1.0.0',
    permissions: [],
  },

  config: [
    {
      title: 'Lag alerts',
      settings: [
        { key: 'spikes.enabled', type: 'toggle', label: 'Alert on high latency', default: true },
        { key: 'spikes.thresholdMs', type: 'number', label: 'High latency threshold (ms)', default: 250, min: 50, max: 2000 },
        { key: 'spikes.samples', type: 'number', label: 'Consecutive high readings before alerting', default: 3, min: 1, max: 20 },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading, formatDuration, formatNumber } = api.text;
    const history = []; // { at, ping }
    let highStreak = 0;
    let alerting = false;

    function selfEntry() {
      const info = api.session.info();
      return info.username ? api.players.get(info.username) : null;
    }

    function record(ping) {
      if (!Number.isFinite(ping) || ping < 0) return;
      const last = history[history.length - 1];
      if (last && Date.now() - last.at < 500 && last.ping === ping) return;
      history.push({ at: Date.now(), ping });
      while (history.length > 240) history.shift();
      if (!api.config.get('spikes.enabled')) return;
      const threshold = api.config.get('spikes.thresholdMs');
      if (ping >= threshold) {
        highStreak++;
        if (!alerting && highStreak >= api.config.get('spikes.samples')) {
          alerting = true;
          api.notify({ category: 'network', message: `§cHigh latency: §f${ping} ms §8(threshold ${threshold} ms)` });
        }
      } else {
        if (alerting) api.notify({ category: 'network', message: `§aLatency back to normal: §f${ping} ms` });
        highStreak = 0;
        alerting = false;
      }
    }

    api.on('player:update', ({ player, field }) => {
      if (field !== 'ping') return;
      const me = selfEntry();
      if (me && me.uuid === player.uuid) record(player.ping);
    });
    api.on('player:join', (p) => {
      const info = api.session.info();
      if (p.name === info.username) record(p.ping);
    });
    api.on('session:join', ({ session }) => {
      if (session.stats.reconnects > 0) api.notify({ category: 'network', message: `§aConnected to §f${session.target.host}` });
    });

    function summary(windowMs = 5 * 60000) {
      const now = Date.now();
      const xs = history.filter((h) => now - h.at <= windowMs).map((h) => h.ping);
      if (!xs.length) return null;
      const avg = xs.reduce((a, b) => a + b, 0) / xs.length;
      let jitter = 0;
      for (let i = 1; i < xs.length; i++) jitter += Math.abs(xs[i] - xs[i - 1]);
      return {
        current: xs[xs.length - 1], min: Math.min(...xs), max: Math.max(...xs), avg: Math.round(avg),
        jitter: xs.length > 1 ? Math.round(jitter / (xs.length - 1)) : 0, samples: xs.length,
      };
    }

    function sparkline(n = 40) {
      const xs = history.slice(-n).map((h) => h.ping);
      if (!xs.length) return '';
      const max = Math.max(...xs, 1);
      const min = Math.min(...xs);
      return xs.map((v) => {
        const i = max === min ? 2 : Math.round(((v - min) / (max - min)) * (BARS.length - 1));
        const c = v >= api.config.get('spikes.thresholdMs') ? '§c' : v >= 120 ? '§e' : '§a';
        return c + BARS[i];
      }).join('');
    }

    const pingColor = (ms) => (ms >= 250 ? '§c' : ms >= 120 ? '§e' : '§a');

    api.commands.register({
      name: 'ping', root: true, description: 'Your latency and a fresh server ping',
      async handler(ctx) {
        const s = summary();
        const line = s ? `${THEME.muted}Hypixel measures ${pingColor(s.current)}${s.current} ms ${THEME.dim}(avg ${s.avg}, min ${s.min}, max ${s.max})` : `${THEME.muted}No latency reading from the server yet.`;
        ctx.reply(line);
        try {
          const p = await api.network.statusPing();
          ctx.reply(`${THEME.muted}Server list ping to ${THEME.text}${api.network.target().host}${THEME.muted}: ${pingColor(p.latency)}${p.latency} ms${p.online !== null ? ` ${THEME.dim}· ${formatNumber(p.online)} online` : ''}`);
        } catch (err) {
          ctx.error(`Server ping failed: ${err.message}`);
        }
      },
    });

    api.commands.register({
      name: 'diag', default: true, description: 'Connection diagnostics',
      async handler(ctx) {
        const info = api.session.info();
        const t = api.network.target();
        ctx.reply(`${THEME.muted}Running diagnostics for ${THEME.text}${t.host}${THEME.muted}…`);
        const [dnsR, tcpR, pingR] = await Promise.allSettled([api.network.dns(), api.network.tcp(), api.network.statusPing()]);
        const val = (r, f) => (r.status === 'fulfilled' ? f(r.value) : `§c${r.reason.message}`);
        const s = summary();
        const st = info.stats;
        const chat = new ChatBuilder().text(heading(`Connection ${THEME.dim}${t.host}:${t.port}`)).newline()
          .text(`  ${THEME.muted}Status ${info.state === 'play' ? '§aconnected' : `§e${info.state}`}${info.locraw ? ` ${THEME.dim}· ${THEME.text}${info.locraw.server}` : ''}`).newline()
          .text(`  ${THEME.muted}DNS ${THEME.text}${val(dnsR, (v) => `${v.ms.toFixed(0)} ms → ${v.address}`)}`).newline()
          .text(`  ${THEME.muted}TCP connect ${THEME.text}${val(tcpR, (v) => `${v.ms.toFixed(0)} ms`)}`).newline()
          .text(`  ${THEME.muted}Server ping ${THEME.text}${val(pingR, (v) => `${v.latency} ms`)}`).newline()
          .text(`  ${THEME.muted}In-game latency ${s ? `${pingColor(s.current)}${s.current} ms ${THEME.dim}avg ${s.avg} · jitter ${s.jitter}` : `${THEME.dim}no readings`}`).newline();
        if (history.length > 1) chat.text(`  ${sparkline()}`).newline();
        if (st) {
          chat.text(`  ${THEME.muted}Session ${THEME.text}${formatDuration(Date.now() - st.startedAt)} ${THEME.dim}· ${THEME.muted}reconnects ${THEME.text}${st.reconnects}`).newline()
            .text(`  ${THEME.muted}Traffic ${THEME.text}${(st.bytesIn / 1048576).toFixed(1)} MB↓ ${(st.bytesOut / 1048576).toFixed(1)} MB↑ ${THEME.dim}· ${formatNumber(st.packetsIn)} / ${formatNumber(st.packetsOut)} packets`).newline();
        }
        ctx.chat(chat.text(LINE).toJSON());
      },
    });

    api.commands.register({
      name: 'history', description: 'Latency graph of the last readings',
      handler(ctx) {
        if (history.length < 2) return ctx.reply(`${THEME.muted}Not enough readings yet.`);
        const s = summary(60 * 60000);
        ctx.reply(`${sparkline()} ${THEME.dim}min ${s.min} · avg ${s.avg} · max ${s.max} ms`);
      },
    });

    api.ui.status(() => {
      const s = summary();
      const info = api.session.info();
      return [
        { label: 'Latency', value: s ? `${s.current} ms (avg ${s.avg}, jitter ${s.jitter})` : '—' },
        { label: 'Server', value: info.locraw ? info.locraw.server : info.connected ? info.state : 'offline' },
        { label: 'Traffic', value: info.stats ? `${(info.stats.bytesIn / 1048576).toFixed(1)} MB in · ${(info.stats.bytesOut / 1048576).toFixed(1)} MB out` : '—' },
      ];
    });

    return { summary, history: () => history.slice() };
  },
};
