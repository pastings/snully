'use strict';
/* Snully app — talks to the local Snully process over its token-protected API.
   All dynamic text is inserted with textContent (never innerHTML). */

(() => {
  // ───────────── token ─────────────
  // The window is opened at /#<token> or /#<token>/<route>.
  const m = /^#([0-9a-f]{48})(?:\/(.*))?$/.exec(location.hash);
  let initialRoute = null;
  if (m) {
    sessionStorage.setItem('snully-token', m[1]);
    initialRoute = m[2] || null;
    history.replaceState(null, '', `${location.pathname}#/${initialRoute || 'home'}`);
  }
  const token = sessionStorage.getItem('snully-token');
  const isOverlay = /(^|\/)overlay$/.test(location.hash);

  // ───────────── behave like an app, not a web page ─────────────
  // No text selection (except in fields and logs), no right-click menu, no dev tools, reload,
  // print, find or zoom shortcuts, no dragging images out.
  const editable = (el) => el && el.closest && el.closest('input, textarea, select, [contenteditable], .selectable');
  window.addEventListener('contextmenu', (e) => { if (!editable(e.target)) e.preventDefault(); });
  window.addEventListener('dragstart', (e) => { if (!editable(e.target)) e.preventDefault(); });
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const blocked = k === 'f12' || k === 'f5' || k === 'f3' || k === 'f7' || k === 'f11' || k === 'browserback'
      || (ctrl && e.shiftKey && ['i', 'j', 'c', 'k', 'm', 'delete', 'o', 'b'].includes(k))
      || (ctrl && ['r', 'u', 'p', 's', 'f', 'g', 'h', 'j', 'd', 'o', 'l', 'e', '=', '+', '-', '0', 'shift'].includes(k))
      || (e.altKey && (k === 'arrowleft' || k === 'arrowright'));
    const inField = editable(e.target) && ctrl && ['c', 'v', 'x', 'a', 'z', 'y'].includes(k);
    if (blocked && !inField) { e.preventDefault(); e.stopPropagation(); }
    // Ctrl+A outside a field would select the whole page.
    if (ctrl && k === 'a' && !editable(e.target)) e.preventDefault();
  }, true);
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

  // Closing the main window quits Snully (the server waits a moment, so a reload doesn't).
  window.addEventListener('pagehide', () => {
    if (isOverlay || !token) return;
    try {
      fetch('/api/window/closed', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Snully-Token': token }, body: JSON.stringify({ view: 'window' }) });
    } catch { /* closing anyway */ }
  });
  /** Snully stopped: close this window too (allowed, it was opened straight from the command line). */
  let misses = 0;
  function snullyGone(retry) {
    misses += 1;
    if (misses >= 2) { window.close(); return; }
    setTimeout(retry, 700);
  }

  // ───────────── helpers ─────────────
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  // Shared with the in-game menu: src/ui/icons.js, served as /icons.js.
  const ICONS = window.SNULLY_ICONS || {};
  function icon(name, cls = '') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', `ico ${cls}`);
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[name] || ICONS.grid);
    svg.append(p);
    return svg;
  }
  const PLUGIN_ICONS = window.SNULLY_PLUGIN_ICONS || {};

  /** Render Minecraft § colour codes as coloured spans. */
  function mc(text, cls = '') {
    const wrap = h('span', { class: `mc ${cls}` });
    let color = null; const fmt = new Set();
    const parts = String(text ?? '').split(/§([0-9a-fk-or])/i);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        const c = parts[i].toLowerCase();
        if (/[0-9a-f]/.test(c)) { color = c; fmt.clear(); } else if (c === 'r') { color = null; fmt.clear(); } else if (c !== 'k') fmt.add(c);
        continue;
      }
      if (!parts[i]) continue;
      const cl = [color !== null ? `mc-${color}` : '', ...[...fmt].map((f) => `mc-${f}`)].filter(Boolean).join(' ');
      wrap.append(cl ? h('span', { class: cl, text: parts[i] }) : document.createTextNode(parts[i]));
    }
    return wrap;
  }
  const stripMc = (t) => String(t ?? '').replace(/§[0-9a-fk-or]/gi, '');

  function head(uuid, name, cls = '') {
    const fallback = () => h('span', { class: `head fallback ${cls}`, text: (name || '?')[0].toUpperCase(), style: { '--hue': String([...(name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360) } });
    if (!uuid) return fallback();
    const img = h('img', { class: `head ${cls}`, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src: `https://mc-heads.net/avatar/${String(uuid).replace(/-/g, '')}/64` });
    img.addEventListener('error', () => img.replaceWith(fallback()));
    return img;
  }

  /** A 3D head for the big "you" card; falls back to the flat face. */
  function bust(uuid, name) {
    if (!uuid) return head(uuid, name, 'lg');
    const img = h('img', { class: 'bust', alt: '', referrerpolicy: 'no-referrer', src: `https://mc-heads.net/head/${String(uuid).replace(/-/g, '')}/160` });
    img.addEventListener('error', () => img.replaceWith(head(uuid, name, 'lg')));
    img.style.animationDelay = `-${Date.now() % 6000}ms`; // keep the float smooth across redraws
    return img;
  }

  async function api(method, path, body) {
    const res = await fetch(`/api/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Snully-Token': token || '', 'X-Snully-View': isOverlay ? 'overlay' : 'window' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; throw e; }
    return data;
  }

  let toastTimer;
  function toast(msg, kind = 'ok') {
    const t = document.getElementById('toast');
    t.replaceChildren(icon(kind === 'error' ? 'alert' : 'check', 'sm'), h('span', { text: msg }));
    t.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, kind === 'error' ? 5000 : 2400);
  }

  async function run(fn, okMsg) {
    try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); return r; } catch (err) { toast(err.message, 'error'); return null; }
  }

  const fmtDuration = (ms) => {
    const s = Math.floor(ms / 1000); const hh = Math.floor(s / 3600); const mm = Math.floor((s % 3600) / 60);
    return hh ? `${hh}h ${mm}m` : mm ? `${mm}m ${s % 60}s` : `${s}s`;
  };
  const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const fmtDate = (t) => (t ? new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
  const fmtNum = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString());
  const fmtAgo = (t) => {
    if (!t) return '';
    const d = Math.max(0, Date.now() - t) / 86400000;
    if (d < 1) return 'today';
    if (d < 30) return `${Math.floor(d)}d ago`;
    if (d < 365) return `${Math.floor(d / 30)}mo ago`;
    return `${(d / 365).toFixed(1)}y ago`;
  };

  function switchEl(on, onToggle, label) {
    const b = h('button', { class: `switch${on ? ' on' : ''}`, type: 'button', role: 'switch', 'aria-checked': String(!!on), 'aria-label': label || 'Toggle' });
    b.addEventListener('click', async () => {
      const next = !b.classList.contains('on');
      b.classList.toggle('on', next); b.setAttribute('aria-checked', String(next));
      const r = await onToggle(next);
      if (r === null) { b.classList.toggle('on', !next); b.setAttribute('aria-checked', String(!next)); }
    });
    return b;
  }

  function seg(options, value, onPick) {
    const wrap = h('div', { class: 'seg', role: 'radiogroup' });
    for (const o of options) {
      const opt = typeof o === 'object' ? o : { value: o, label: o };
      const b = h('button', { type: 'button', role: 'radio', class: String(opt.value) === String(value) ? 'on' : '', 'aria-checked': String(String(opt.value) === String(value)), text: opt.label });
      b.addEventListener('click', async () => {
        const r = await onPick(opt.value);
        if (r === null) return;
        wrap.querySelectorAll('button').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-checked', 'false'); });
        b.classList.add('on'); b.setAttribute('aria-checked', 'true');
      });
      wrap.append(b);
    }
    return wrap;
  }

  function settingRow(title, desc, control) {
    return h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: title }), desc ? h('div', { class: 'desc', text: desc }) : null), control);
  }

  function numberInput(value, { min, max, step = 1 } = {}, onCommit) {
    const input = h('input', { class: 'field num', type: 'number', value: String(value ?? ''), min, max, step });
    const commit = async () => {
      if (input.value === String(value)) return;
      const r = await onCommit(Number(input.value));
      if (r === null) input.value = String(value); else value = Number(input.value);
    };
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    return input;
  }

  function card(title, desc, ...body) {
    const t = typeof title === 'string' ? h('h2', { text: title }) : title;
    return h('div', { class: 'card' }, title ? h('div', { class: 'card-head' }, h('div', {}, t, desc ? h('p', { class: 'muted', text: desc }) : null)) : null, ...body);
  }
  const titleWithIcon = (ic, text) => h('h2', {}, icon(ic, 'sm'), text);

  function callout(kind, ic, ...body) {
    return h('div', { class: `callout ${kind || ''}` }, icon(ic), h('div', { class: 'grow' }, ...body));
  }

  function emptyState(ic, text) {
    return h('div', { class: 'empty' }, icon(ic), text);
  }

  // ───────────── state ─────────────
  const store = { state: null, config: null, plugins: [], lobby: null, lookup: null, recent: JSON.parse(localStorage.getItem('snully-recent') || '[]') };
  let route = initialRoute || (location.hash.startsWith('#/') ? location.hash.slice(2) : 'dashboard');
  let pollTimer = null;

  // Three pages. Everything else lives under Settings → More settings (settings/<page>).
  const PAGES = {
    home: { title: 'Home', icon: 'home' },
    players: { title: 'Players', icon: 'users', sub: 'Look anyone up, or see everyone in your lobby, most dangerous first.' },
    settings: { title: 'Settings', icon: 'settings', sub: 'Features, your API key and how Snully runs.' },
  };
  // group: the sidebar heading each page sits under; nav: its shorter sidebar name.
  const SUBPAGES = {
    general: { title: 'Connection', sub: 'Where Snully connects, saved servers and your Hypixel API key.', icon: 'link', group: 'Game' },
    hud: { title: 'Overlay and widgets', nav: 'Overlay & widgets', sub: 'The in-game overlay, widgets and notifications: where they go, their size, and your keys.', icon: 'layers', group: 'Game' },
    notifications: { title: 'Notifications', sub: 'Where each kind of alert appears in game.', icon: 'bell', group: 'Game' },
    shortcuts: { title: 'Shortcuts', sub: 'Short commands you can bind to keys in your client.', icon: 'command', group: 'Game' },
    tags: { title: 'Cheater tag sources', nav: 'Cheater tags', sub: 'Urchin, Xadia, Antisniper, Caramel, Winstreak, Celestia, Zumo and your blacklist, and how the in-game recap shows tags.', icon: 'shield', group: 'Detection' },
    plugins: { title: 'All modules', nav: 'Modules', sub: 'Every module with its own settings and permissions.', icon: 'grid', group: 'Detection' },
    appearance: { title: 'Appearance', sub: 'Text size, spacing and animations of this window.', icon: 'palette', group: 'Snully' },
    share: { title: 'Share settings', nav: 'Share', sub: 'Send your setup to a friend as a code or a file, or use theirs.', icon: 'share', group: 'Snully' },
    performance: { title: 'Performance', sub: 'Lookup caching, request limits and update batching.', icon: 'gauge', group: 'Snully' },
    logs: { title: 'Logs', sub: 'Recent activity from the Snully process.', icon: 'logs', group: 'Snully' },
    about: { title: 'About', sub: 'Version and what Snully sends where.', icon: 'info', group: 'Snully' },
  };
  /** Old page names (and /snully config <page>) still work. */
  function normalizeRoute(r) {
    r = String(r || '').replace(/^\/+/, '');
    if (!r || r === 'dashboard') return 'home';
    if (r === 'lobby' || r === 'lookup') return 'players';
    if (SUBPAGES[r]) return `settings/${r}`;
    if (r.startsWith('plugin/')) return `settings/${r}`;
    return r;
  }
  route = normalizeRoute(route);

  function navigate(r) {
    route = normalizeRoute(r);
    history.replaceState(null, '', `#/${route}`);
    document.querySelector('.main').scrollTop = 0;
    render();
  }

  // ───────────── nav ─────────────
  let navIndY = null; // where the sliding marker was, so it can glide from there
  function renderNav() {
    const nav = document.getElementById('nav');
    nav.replaceChildren();
    const ind = h('span', { class: 'nav-ind', 'aria-hidden': 'true' });
    nav.append(ind);
    const [top, ...restParts] = route.split('/');
    const rest = restParts.join('/');
    const flagged = store.lobby && store.lobby.summary ? store.lobby.summary.tagged + store.lobby.summary.flagged : 0;
    const item = (to, label, ic, active, extra) => h('button', {
      class: `nav-item${active ? ' active' : ''}`, type: 'button', title: label, 'aria-current': active ? 'page' : null, onclick: () => navigate(to),
    }, icon(ic), h('span', { class: 'nav-label', text: label }), extra || null);
    for (const [key, p] of Object.entries(PAGES)) {
      nav.append(item(key, p.title, p.icon, top === key && !rest,
        key === 'players' && flagged ? h('span', { class: 'count', title: 'Tagged or flagged players', text: String(flagged) }) : null));
    }
    let group = null;
    for (const [key, p] of Object.entries(SUBPAGES)) {
      if (p.group !== group) { group = p.group; nav.append(h('div', { class: 'nav-group', text: group })); }
      nav.append(item(`settings/${key}`, p.nav || p.title, p.icon, rest === key || (key === 'plugins' && rest.startsWith('plugin/'))));
    }
    placeNavMarker(nav, ind);

    const s = store.state;
    const foot = document.getElementById('conn-pill');
    foot.replaceChildren();
    if (!s) return;
    const ver = document.getElementById('brand-ver');
    if (ver && s.version) ver.textContent = `v${s.version}`;
    const sess = s.session;
    const connected = sess.connected && sess.state === 'play';
    foot.append(
      h('div', { class: `presence${connected ? ' on' : ''}`, title: connected ? `Playing as ${sess.username}` : `Join ${s.proxy.address} in Minecraft 1.8.9` },
        connected ? head(sess.uuid, sess.username, 'sm') : h('span', { class: 'presence-ico' }, icon('gamepad', 'sm')),
        h('div', { class: 'grow presence-text' },
          h('div', { class: 'presence-name', text: connected ? sess.username : 'Not in game' }),
          h('button', { class: 'presence-addr', type: 'button', title: 'Copy the address to join', onclick: () => navigator.clipboard.writeText(s.proxy.address).then(() => toast('Address copied')) }, s.proxy.address)),
        steady(h('span', { class: 'sdot' }), 2400)),
      h('button', { class: 'btn small block', type: 'button', title: 'A small see-through player table that stays on top of the game', onclick: () => run(() => api('POST', 'window/overlay'), 'Overlay opened') }, icon('layers', 'sm'), h('span', { class: 'nav-label', text: 'Open overlay' })));
  }

  function placeNavMarker(nav, ind) {
    const active = nav.querySelector('.nav-item.active');
    if (!active) { ind.hidden = true; return; }
    const y = active.offsetTop + (active.offsetHeight - 16) / 2;
    if (navIndY == null || navIndY === y) {
      ind.classList.add('still');
      ind.style.transform = `translateY(${y}px)`;
    } else {
      ind.classList.add('still');
      ind.style.transform = `translateY(${navIndY}px)`;
      void ind.offsetWidth; // start from the old place, then glide
      ind.classList.remove('still');
      ind.style.transform = `translateY(${y}px)`;
    }
    navIndY = y;
  }

  // Cards light up under the pointer (see .card::before in app.css).
  document.addEventListener('pointermove', (e) => {
    const el = e.target && e.target.closest && e.target.closest('.card, .tile, .link-tile, .ln-opt');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
    el.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
  }, { passive: true });

  // ───────────── shared bits ─────────────
  function sevClass(sev) { return ['cheater', 'sniper', 'caution', 'info'].includes(sev) ? sev : 'caution'; }
  const SEV_SYMBOL = { cheater: '☠', sniper: '⌖', caution: '⚠', info: '✦' };
  const SOURCE_NAME = {
    urchin: 'Urchin', xadia: 'Xadia', antisniper: 'Antisniper', caramel: 'Caramel', winstreak: 'Winstreak',
    celestia: 'Celestia', zumo: 'Zumo', seraph: 'Seraph', local: 'Your blacklist', blacklist: 'Your blacklist',
  };

  const tagIcon = (name, title, cls = '') => h('img', { class: `ticon ${cls}`, src: `/tags/${name}.svg`, alt: title || '', title: title || '' });
  function tagBadges(tags, { compact = false } = {}) {
    return tags.map((t) => {
      const title = [t.label, t.reason, SOURCE_NAME[t.source] || t.source].filter(Boolean).join(' · ');
      if (compact) return tagIcon(t.iconName || 'info', title);
      return h('span', { class: `tagchip ${sevClass(t.severity)}`, title, style: t.color ? { '--tc': t.color } : null }, tagIcon(t.iconName || 'info', ''), h('span', { text: t.label }));
    });
  }

  function tagCards(tags) {
    return tags.map((t) => h('div', { class: `tag-card ${sevClass(t.severity)}`, style: t.color ? { '--tc': t.color } : null },
      h('div', { class: 'sym' }, tagIcon(t.iconName || 'info', t.label, 'lg')),
      h('div', {},
        h('div', { class: 't' }, h('span', { text: t.label }), h('span', { class: 'tag', text: SOURCE_NAME[t.source] || t.source }),
          t.verified ? h('span', { class: 'tag good', text: '✔ confirmed' }) : null, t.unverified ? h('span', { class: 'tag', text: 'unverified' }) : null, t.community ? h('span', { class: 'tag', text: 'shared list · unverified' }) : null),
        t.reason ? h('div', { class: 'r', text: `“${t.reason}”` }) : null,
        h('div', { class: 'm', text: [t.addedBy ? `by ${t.addedBy}` : null, t.addedAt ? `${fmtDate(t.addedAt)} (${fmtAgo(t.addedAt)})` : null].filter(Boolean).join(' · ') }))));
  }

  // ── shared pieces for players: threat meter, rank-coloured name, progress bar ──
  const THREAT = ['Low', 'Medium', 'High', 'Very high', 'Extreme'];
  function threatMeter(level, { label = true } = {}) {
    if (level === undefined || level === null) return h('span', { class: 'dim', text: '—' });
    return h('span', { class: `meter t${level}`, title: `Threat: ${THREAT[level]}` },
      h('span', { class: 'bars' }, [0, 1, 2, 3, 4].map((i) => h('i', { class: i <= level ? 'on' : '' }))),
      label ? h('span', { class: 'ml', text: THREAT[level] }) : null);
  }
  /** The name in its rank colour (first colour of the rank prefix), else plain. */
  function rankName(v, name) {
    const m = v && /^§([0-9a-f])/.exec(v.rank || '');
    return m ? mc(`§${m[1]}${name}`, 'rname') : h('span', { class: 'name', text: name });
  }
  function progressBlock(p) {
    const pct = Math.max(0, Math.min(1, p.pct));
    return h('div', { class: 'prog' },
      h('div', { class: 'prog-top' }, mc(p.now), h('span', { class: 'prog-arrow', text: 'to' }), mc(p.next), h('span', { class: 'grow' }), h('span', { class: 'prog-pct', text: `${Math.floor(pct * 100)}%` })),
      h('div', { class: 'pbar' }, h('i', { style: { width: `${(pct * 100).toFixed(1)}%` } })),
      h('div', { class: 'prog-sub' }, mc(`§7${p.game} · ${p.left} left`)));
  }
  function rowClass(p) {
    const lvl = p.view && p.view.threatLevel;
    return [(p.tags.length || p.flags.length) && !p.self ? 'flagged' : '', p.self ? 'me' : '', p.party ? 'party' : '',
      !p.self && !p.party && lvl !== undefined && lvl !== null ? `tl${lvl}` : ''].filter(Boolean).join(' ');
  }
  /** Keeps a looping CSS animation in step across re-renders. */
  function steady(el, period) { el.style.animationDelay = `-${Date.now() % period}ms`; return el; }

  /** Danger order: tagged, anticheat-flagged, snipers, then strongest; you and your party last. */
  function dangerSort(players) {
    const score = (p) => (p.self || p.party ? -1 : (p.tags.length ? 4e15 : 0) + (p.flags.length ? 2e15 : 0) + (p.encounters >= 3 ? 1e15 : 0) + Math.min(1e14, (p.view && (p.view.threat ?? p.view.ratio * 100)) || 0));
    return players.slice().sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  }
  /** Small coloured notes for a player: sniper count, anticheat flags, party, nick. */
  function playerNotes(p) {
    const notes = [];
    if (p.encounters >= 2) notes.push(h('span', { class: `note ${p.encounters >= 3 ? 'warn' : ''}`, title: `In ${p.encounters} of your recent games`, text: `${p.encounters}×` }));
    if (p.flags.length) notes.push(tagIcon('anticheat', `Anticheat flagged: ${p.flags.map((f) => AC_SHORT[f] || f).join(', ')}`));
    if (p.party) notes.push(h('span', { class: 'note', title: 'In your party', text: 'party' }));
    if (p.nicked) notes.push(h('span', { class: 'note', title: 'Probably nicked', text: 'nick' }));
    return notes;
  }
  const GAME_NAME = { bedwars: 'BedWars', skywars: 'SkyWars', duels: 'Duels' };
  const GAMETYPE_NAME = { BEDWARS: 'BedWars', SKYWARS: 'SkyWars', DUELS: 'Duels', MAIN: 'Main', PROTOTYPE: 'Prototype', MURDER_MYSTERY: 'Murder Mystery', BUILD_BATTLE: 'Build Battle', ARCADE: 'Arcade', HOUSING: 'Housing', SKYBLOCK: 'SkyBlock', LIMBO: 'Limbo' };
  const MODE_NAME = { BEDWARS_EIGHT_ONE: 'Solo', BEDWARS_EIGHT_TWO: 'Doubles', BEDWARS_FOUR_THREE: 'Threes', BEDWARS_FOUR_FOUR: 'Fours', BEDWARS_TWO_FOUR: '4v4', solo_normal: 'Solo', solo_insane: 'Solo Insane', teams_normal: 'Teams', teams_insane: 'Teams Insane' };
  const titleCase = (x) => String(x).toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  /** "BedWars · Fours · Lighthouse" from a /locraw reply. */
  function prettyLoc(l) {
    if (!l) return '';
    const g = GAMETYPE_NAME[l.gametype] || (l.gametype ? titleCase(l.gametype) : '');
    const mode = l.mode && l.mode !== 'lobby' ? MODE_NAME[l.mode] || titleCase(String(l.mode).replace(/^(DUELS|BEDWARS)_/, '')) : null;
    return [g, mode || (l.lobbyname || l.mode === 'lobby' ? 'Lobby' : null), l.map].filter(Boolean).join(' · ');
  }
  const AC_SHORT = { autoblock: 'AB', noslow: 'NS', eagle: 'EG', scaffold: 'SC', tower: 'TW' };

  function playerCell(p, { onClick } = {}) {
    const inner = h('span', { class: 'player-cell' }, head(p.uuid, p.name),
      h('span', { class: 'pname' }, (p.view || p.stats) && (p.view || p.stats).rank ? mc((p.view || p.stats).rank) : null, rankName(p.view || p.stats, p.name)),
      p.self ? h('span', { class: 'tag accent', text: 'you' }) : null,
      p.nicked ? h('span', { class: 'tag', title: 'Hypixel nicks use a different kind of UUID', text: 'nick?' }) : null);
    if (!onClick) return inner;
    const b = h('button', { class: 'linkish', type: 'button', title: `Look up ${p.name}`, onclick: onClick });
    b.append(inner);
    return h('span', { class: 'player-cell' }, b);
  }

  function copyAddress(addr) {
    return h('button', { class: 'addr', type: 'button', title: 'Copy', text: addr, onclick: () => navigator.clipboard.writeText(addr).then(() => toast('Address copied'), () => {}) });
  }

  // ───────────── pages ─────────────
  const plain = (t) => String(t || '').replace(/§./g, '');
  const others = (players) => players.filter((p) => !p.self && !p.party);
  /** Players that matter right now: tagged, anticheat-flagged or extreme. */
  const isHot = (p) => !p.self && !p.party && (p.tags.length > 0 || p.flags.length > 0 || (p.view && p.view.threatLevel >= 4));

  /** One sentence that says what the lobby is like. */
  function finding(lobby) {
    const sm = (lobby && lobby.summary) || {};
    const list = lobby ? others(lobby.players) : [];
    const watch = (sm.tagged || 0) + (sm.flagged || 0);
    if (!list.length) return 'Waiting for players';
    if (watch) return `${watch} player${watch === 1 ? '' : 's'} to watch`;
    if (sm.risky) return `${sm.risky} strong player${sm.risky === 1 ? '' : 's'} here`;
    if (sm.snipers) return `${sm.snipers} possible sniper${sm.snipers === 1 ? '' : 's'}`;
    return 'Your lobby looks clean';
  }

  /** The lobby as a lineup: one row per opponent, bar = main ratio (square-root scale), red = danger. */
  function lineup(players, { compact = false, limit = Infinity } = {}) {
    const list = dangerSort(others(players)).slice(0, limit);
    if (!list.length) return null;
    const label = (list.find((p) => p.view) || {}).view?.ratioLabel || 'FKDR';
    const top = Math.max(4, ...list.map((p) => (p.view && p.view.ratio) || 0));
    const rows = list.map((p) => {
      const v = p.view;
      const lvl = v ? v.threatLevel : null;
      const w = v && v.ratio ? Math.max(1.5, Math.sqrt(v.ratio / top) * 100) : 0;
      const name = compact ? rankName(v, p.name) : h('button', { class: 'lu-name', type: 'button', title: `Look up ${p.name}`, onclick: () => openLookup(p.name) }, rankName(v, p.name));
      return h('div', { class: `lu${isHot(p) ? ' hot' : ''}${lvl === 3 ? ' strong' : ''}` },
        h('span', { class: 'lu-lvl' }, v ? mc(v.level) : h('span', { class: 'dim', text: p.nicked ? 'nick' : '…' })),
        h('span', { class: 'lu-who' }, compact ? null : head(p.uuid, p.name), name, tagBadges(p.tags, { compact: true }), playerNotes(p)),
        h('span', { class: 'lu-track' }, w ? h('i', { style: { width: `${w.toFixed(1)}%` } }) : null),
        h('span', { class: 'lu-val', text: v ? plain(v.ratioText) : '—' }),
        compact ? h('span', { class: 'lu-ws', title: 'Winstreak', text: v && v.ws !== null && v.ws !== undefined ? String(v.ws) : '' })
          : h('span', { class: `lu-thr t${lvl}`, text: lvl === null || lvl === undefined ? '' : THREAT[lvl] }));
    });
    return h('div', { class: `lineup${compact ? ' compact' : ''}` },
      h('div', { class: 'lu lu-cols' }, h('span', { text: 'Level' }), h('span', { text: 'Player' }), h('span', { text: '' }), h('span', { class: 'lu-val', text: label }), h('span', { text: compact ? 'WS' : 'Threat' })),
      rows);
  }

  function pageDashboard(view) {
    const s = store.state;
    const sess = s.session;
    const connected = sess.connected && sess.state === 'play';
    const lobby = store.lobby;
    const setup = setupCard();
    const sm = (lobby && lobby.summary) || {};
    const list = lobby ? others(lobby.players) : [];
    const watch = list.filter((p) => p.tags.length || p.flags.length);

    // The finding as the title; the actions beside it.
    const facts = [];
    if (connected && sess.locraw) facts.push(prettyLoc(sess.locraw));
    if (connected) facts.push(`${list.length} other player${list.length === 1 ? '' : 's'}`);
    view.append(h('header', { class: 'home-head' },
      h('div', { class: 'grow' },
        h('h1', { text: connected ? finding(lobby) : 'Not in a game yet' }),
        h('p', { class: 'lede-sub', text: connected ? facts.join(' · ') : 'Add a server in Minecraft 1.8.9 with this address and join it.' }),
        connected ? null : h('div', { class: 'join' }, copyAddress(s.proxy.address), h('span', { class: 'muted', text: 'Click to copy' }))),
      connected ? h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', title: 'Open the in-game menu in Minecraft', onclick: () => run(() => api('POST', 'window/gui'), 'Opened in Minecraft') }, icon('gamepad', 'sm'), 'In-game menu'),
        h('button', { class: 'btn', type: 'button', onclick: () => run(() => api('POST', 'session/reconnect'), 'Reconnecting…') }, icon('refresh', 'sm'), 'Reconnect')) : null));

    if (setup) view.append(setup);
    if (s.api.status !== 'ok' && !setup) {
      const msg = { missing: 'No Hypixel API key is set, so player stats are off.', invalid: 'Hypixel rejected your API key. Set a new one.', 'rate-limited': 'The Hypixel API rate limit was reached; lookups resume shortly.' }[s.api.status];
      view.append(callout('warn', 'key', msg, ' ', h('button', { class: 'btn small', type: 'button', onclick: () => navigate('settings') }, 'Add your key')));
    }
    if (!connected) return;

    view.append(heroCard(sess, lobby), statTiles(sm));

    // Only the players to watch: tagged by a cheater list or your blacklist, or flagged by the anticheat.
    const board = h('section', { class: 'card flush board' },
      h('div', { class: 'card-head' },
        h('div', {}, h('h2', { text: 'Tagged in your lobby' }),
          h('p', { text: watch.length ? `${watch.length} of ${list.length} players · worst first` : `${list.length} players checked` })),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => navigate('players') }, 'All players', icon('chevron', 'sm'))),
      watch.length ? lineup(watch)
        : h('div', { class: 'clean' }, tagIcon('clear', ''), h('div', {}, h('div', { class: 'title', text: 'Nobody here is tagged' }),
          h('div', { class: 'muted', text: 'Tagged and flagged players show up here as soon as they join.' }))));

    const feed = h('div', { class: 'feed' });
    if (!s.notifications.length) feed.append(h('div', { class: 'clean quiet' }, icon('bell', 'sm'), h('div', { class: 'muted', text: 'Alerts from your modules show up here.' })));
    for (const n of s.notifications.slice(-8).reverse()) {
      feed.append(h('div', { class: 'feed-item' }, tagIcon(FEED_ICON[n.category] || 'info', ''),
        h('div', { class: 'grow' }, h('div', { class: 'fmsg', text: n.message }), h('div', { class: 'fmeta', text: `${CATEGORY_NAME[n.category] || n.category}, ${fmtTime(n.time)}` }))));
    }
    view.append(h('div', { class: 'home' }, board,
      h('section', { class: 'card flush alerts' }, h('div', { class: 'card-head' }, h('h2', { text: 'Recent alerts' })), feed)));
  }

  const FEED_ICON = { tags: 'cheater-blatant', blacklist: 'blacklist', behavior: 'anticheat', queue: 'sniper', items: 'caution', nicks: 'alt', party: 'info', network: 'info', game: 'info' };
  const CATEGORY_NAME = { queue: 'Queue', tags: 'Tags', items: 'Items', behavior: 'Anticheat', party: 'Party', network: 'Network', blacklist: 'Blacklist', nicks: 'Nicks', game: 'Game' };

  /**
   * Lunar turns off loading into a running game, so for Internal mode Snully loads as Lunar starts:
   * one line in Lunar's JVM arguments. Filled in once Snully says where its jar is.
   */
  function lunarSetup() {
    const row = h('div', { class: 'setting lunar-setup' }, h('div', { class: 'info' },
      h('div', { class: 'title', text: 'Lunar Client' })));
    const desc = h('div', { class: 'desc', text: 'Lunar blocks loading into a running game, so in Internal mode Snully adds itself to Lunar\u2019s JVM arguments (Lunar launcher → Settings) and loads as the game starts.' });
    row.firstChild.append(desc);
    api('GET', 'inject').then((st) => {
      const l = st.lunar;
      if (l && (l.status === 'added' || l.status === 'present')) desc.textContent = 'Snully is in Lunar\u2019s JVM arguments: it loads with every Lunar game. If Lunar was open when this was added, close it and the Lunar launcher once, then launch again.';
      else if (l && l.status === 'error') desc.textContent = `Snully could not add itself to Lunar (${l.error}). Add this line in the Lunar launcher under Settings → JVM Arguments, then restart Lunar.`;
      if (!st.javaAgentArg) return;
      const code = h('code', { class: 'mono selectable', text: st.javaAgentArg });
      row.append(h('div', { class: 'copy-line' }, code,
        h('button', { class: 'btn small', type: 'button', onclick: () => navigator.clipboard.writeText(st.javaAgentArg).then(() => toast('Copied')) }, 'Copy')));
    }).catch(() => {});
    return row;
  }

  /** You: who you play as, where, your stats and the next prestige. */
  function heroCard(sess, lobby) {
    const me = lobby && lobby.me;
    const v = me && me.view;
    const fig = (l, val) => h('div', { class: 'fig-n' }, h('div', { class: 'n', text: val }), h('div', { class: 'l', text: l }));
    const where = prettyLoc(sess.locraw);
    const target = sess.target ? (sess.target.port === 25565 ? sess.target.host : `${sess.target.host}:${sess.target.port}`) : '';
    return h('section', { class: 'card hero' },
      h('div', { class: 'hero-top' },
        bust(sess.uuid, sess.username),
        h('div', { class: 'grow hero-who' },
          h('div', { class: 'muted small', text: 'Playing as' }),
          h('div', { class: 'you-name' }, v && v.rank ? mc(v.rank) : null, v && v.rank ? ' ' : null, rankName(v, sess.username)),
          h('div', { class: 'chips' },
            h('span', { class: 'chip on' }, h('i', { class: 'dot' }), 'Connected'),
            target ? h('span', { class: 'chip', text: target }) : null,
            where ? h('span', { class: 'chip', text: where }) : null,
            v ? h('span', { class: 'chip' }, mc(v.level)) : null)),
        v ? h('div', { class: 'figs' }, fig(v.ratioLabel, plain(v.ratioText)), fig('WLR', plain(v.wlrText) || '—'), fig('Winstreak', v.ws === null || v.ws === undefined ? 'hidden' : String(v.ws))) : null),
      me && me.progress && me.progress.length ? h('div', { class: 'progs' }, me.progress.map(progressBlock))
        : h('p', { class: 'muted small hero-note', text: store.state.api.status === 'ok' ? 'Your progress to the next prestige shows here once Snully has your stats.' : 'Add a Hypixel API key to see your stats.' }));
  }

  /** The lobby in five numbers. Tiles with something to watch turn white. */
  function statTiles(sm) {
    const tiles = [
      [null, 'Players', sm.players, false, 'In the tab list'],
      ['cheater-blatant', 'Tagged', sm.tagged, true, 'Cheater lists and your blacklist'],
      ['caution', 'Strong', sm.risky, false, 'Very high or extreme threat from stats'],
      ['sniper', 'Snipers', sm.snipers, false, 'Keep landing in your games'],
      ['anticheat', 'AC flags', sm.flagged, true, 'Flagged by the anticheat this session'],
    ];
    return h('div', { class: 'tiles' }, tiles.map(([ic, l, n, alarm, tip]) => h('div', { class: `tile${n ? '' : ' zero'}${alarm && n ? ' on' : ''}`, title: tip },
      h('div', { class: 'tile-n', text: String(n || 0) }),
      h('div', { class: 'tile-l' }, ic ? tagIcon(ic, '') : icon('users', 'sm'), l))));
  }

  function pagePlayers(view, actions) {
    pageLookup(view);
    if (store.lookup && !store.lookup.loading) {
      view.append(h('div', { class: 'row-end' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { store.lookup = null; render(); } }, 'Clear lookup')));
    }
    pageLobby(view, actions);
  }

  function pageSettings(view) {
    const s = store.state;
    const section = (t) => h('div', { class: 'section', text: t });
    // 1. Features
    view.append(section('Features'), featuresCard());

    // 2. Hypixel API key
    const st = s.api.status;
    const input = h('input', { class: 'field mono', placeholder: store.config.hypixel.apiKeySet ? store.config.hypixel.apiKey : 'Paste your key', autocomplete: 'off', spellcheck: 'false' });
    const save = async () => {
      const v = input.value.trim();
      if (!v) return;
      const saved = await run(() => api('PATCH', 'config', { key: 'hypixel.apiKey', value: v }));
      if (saved === null) return;
      store.config = saved;
      const r = await run(() => api('POST', 'hypixel/verify'));
      if (r && r.ok) toast('Your key works. Stats are on.'); else if (r) toast(r.error, 'error');
      store.state = await api('GET', 'state'); render();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    view.append(section('Account'), h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'Hypixel API key' }),
        h('p', { class: 'muted', text: 'Needed for stats. Free from the Hypixel Developer Dashboard; development keys last 3 days.' })),
        h('span', { class: `pill ${st === 'ok' ? 'good' : st === 'missing' ? '' : 'bad'}`, text: { ok: 'Working', missing: 'Not set', invalid: 'Expired or rejected', 'rate-limited': 'Rate limited' }[st] })),
      h('div', { class: 'inline-form' }, input,
        h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save'),
        h('a', { class: 'btn', href: 'https://developer.hypixel.net/dashboard', target: '_blank', rel: 'noopener' }, 'Get a key'))));

    // 3. Overlay
    const op = Math.round(((s.overlay && s.overlay.opacity) ?? 0.85) * 100);
    const range = h('input', { type: 'range', min: '30', max: '100', step: '5', value: String(op) });
    const val = h('span', { class: 'mono', text: `${op}%` });
    let t = null;
    range.addEventListener('input', () => { val.textContent = `${range.value}%`; clearTimeout(t); t = setTimeout(() => api('POST', 'window/opacity', { value: Number(range.value) / 100 }).catch(() => {}), 150); });
    view.append(section('Windows'), h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'Overlay' }),
        h('p', { class: 'muted', text: 'A small player table that stays on top of the game. Type /overlay in game, or open it here.' })),
        h('button', { class: 'btn', type: 'button', onclick: () => run(() => api('POST', 'window/overlay'), 'Overlay opened') }, 'Open overlay')),
      h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: 'Opacity' }), h('div', { class: 'desc', text: 'How see-through it is. Changes apply live.' })),
        h('div', { class: 'range' }, range, val))));

    // 4. The app itself
    const cw = store.config.window || {};
    const setWin = (key, value) => run(async () => { store.config = await api('PATCH', 'config', { key, value }); }, 'Saved');
    view.append(h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'How Snully runs' }),
        h('p', { class: 'muted', text: 'Internal loads Snully into Minecraft 1.8.9 (experimental). External is this window and the overlay. Takes effect the next time Snully starts.' }))),
      h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: 'On start' })),
        seg([{ value: 'ask', label: 'Ask me' }, { value: 'internal', label: 'Internal' }, { value: 'external', label: 'External' }], store.config.mode || 'ask', (v) => setWin('mode', v))),
      h('button', { class: 'link-row inline', type: 'button', onclick: () => navigate('settings/hud') }, icon('eye', 'sm'),
        h('div', { class: 'grow' }, h('div', { class: 'title', text: 'Overlay and widgets' }), h('div', { class: 'desc', text: 'Where the in-game overlay, widgets and notifications go, their size, and your keys.' })), icon('chevron', 'sm')),
      lunarSetup()));
    view.append(h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'App' }))),
      h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: 'Quit Snully when this window closes' }),
        h('div', { class: 'desc', text: 'Turn off to keep Snully running in the background with only the overlay or the in-game menu. Closing it also ends your game connection through Snully.' })),
        switchEl(cw.quitOnClose !== false, (on) => setWin('window.quitOnClose', on), 'Quit when the window closes')),
      h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: 'Open this window when Snully starts' })),
        switchEl(cw.openOnStart !== false, (on) => setWin('window.openOnStart', on), 'Open on start'))));
    view.append(shortcutsCard());

    // 5. Everything else, one click away (also in the sidebar)
    view.append(section('More settings'), h('div', { class: 'link-grid' },
      Object.entries(SUBPAGES).map(([key, p]) => h('button', { class: 'link-tile', type: 'button', onclick: () => navigate(`settings/${key}`) },
        h('span', { class: 'lt-ico' }, icon(p.icon)), h('div', { class: 'grow' }, h('div', { class: 'title', text: p.title }), h('div', { class: 'desc', text: p.sub })), icon('chevron', 'sm')))));
  }

  // ── setup checklist: join, sign in, API key. Hidden once all three are done. ──
  function setupCard() {
    const s = store.state;
    const sess = s.session;
    const playing = sess.connected && sess.state === 'play';
    const prompt = s.auth && s.auth.prompt;
    const keyOk = s.api.status === 'ok';
    const signedIn = playing || (s.auth && s.auth.mode !== 'microsoft');
    if (playing && keyOk && !prompt) return null;

    const step = (n, done, active, title, ...body) => h('div', { class: `setup-step${done ? ' done' : ''}${active ? ' active' : ''}` },
      h('div', { class: 'setup-n' }, done ? icon('check', 'sm') : String(n)),
      h('div', { class: 'grow' }, h('div', { class: 'setup-title', text: title }), ...body));

    // 1. Join
    const join = step(1, sess.connected, !sess.connected, sess.connected ? `Joined as ${sess.username}` : 'Join Snully in Minecraft 1.8.9',
      sess.connected ? null : h('div', { class: 'muted' }, 'Multiplayer → Add Server → address ', copyAddress(s.proxy.address), ' → Join. Any 1.8.9 client works (Lunar, Badlion, Forge, vanilla).'));

    // 2. Microsoft sign-in
    let signBody = null;
    if (prompt) {
      const code = h('button', { class: 'auth-code', type: 'button', title: 'Copy the code', text: prompt.code, onclick: () => navigator.clipboard.writeText(prompt.code).then(() => toast('Code copied'), () => {}) });
      signBody = h('div', {},
        h('div', { class: 'muted', text: `Sign in to ${prompt.username} on Microsoft's own site with this code:` }),
        h('div', { class: 'auth-row' }, code,
          h('a', { class: 'btn primary', href: prompt.url, target: '_blank', rel: 'noopener' }, icon('link', 'sm'), 'Open microsoft.com/link')),
        h('div', { class: 'safe' }, icon('shield', 'sm'), h('span', { text: 'Your password goes only to Microsoft. Snully gets a game sign-in, kept on this PC (~/.snully), the same way launchers do. You do this once; /snully reauth signs out.' })));
    } else if (!signedIn) {
      signBody = h('div', { class: 'muted', text: 'After you join, Snully shows a Microsoft code here and in game. You only do this once.' });
    }
    const sign = step(2, signedIn && !prompt, !!prompt || (sess.connected && !signedIn), prompt ? 'Sign in with Microsoft' : signedIn ? 'Signed in' : 'Sign in with Microsoft (once)', signBody);

    // 3. API key
    let keyBody = null;
    if (!keyOk) {
      const input = h('input', { class: 'field mono', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', autocomplete: 'off', spellcheck: 'false' });
      const save = async () => {
        const v = input.value.trim();
        if (!v) return;
        const saved = await run(() => api('PATCH', 'config', { key: 'hypixel.apiKey', value: v }));
        if (saved === null) return;
        store.config = saved;
        const r = await run(() => api('POST', 'hypixel/verify'));
        if (r && r.ok) toast('Your key works. Stats are on.'); else if (r) toast(r.error, 'error');
        store.state = await api('GET', 'state'); render();
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
      keyBody = h('div', {},
        h('div', { class: 'muted', text: s.api.status === 'invalid'
          ? 'Hypixel rejected your key. Development keys expire after 3 days: make a new one and paste it here.'
          : 'Stats need a free Hypixel API key: sign in at the Hypixel Developer Dashboard, create a key, paste it here.' }),
        h('div', { class: 'inline-form' }, h('label', {}, 'API key', input),
          h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save and check'),
          h('a', { class: 'btn', href: 'https://developer.hypixel.net/dashboard', target: '_blank', rel: 'noopener' }, icon('link', 'sm'), 'Get a key')));
    }
    const key = step(3, keyOk, !keyOk && signedIn, keyOk ? 'Hypixel API key works' : s.api.status === 'invalid' ? 'Your API key expired' : 'Add your Hypixel API key', keyBody);

    const done = [sess.connected, signedIn && !prompt, keyOk].filter(Boolean).length;
    return h('div', { class: 'card setup' },
      h('div', { class: 'card-head' }, h('div', {}, titleWithIcon('check', 'Get set up'), h('p', { class: 'muted', text: `${done} of 3 done · this card goes away when you're ready` }))),
      join, sign, key);
  }

  // The switches people actually use, in one place. Each is a module on/off, or one setting of it.
  const FEATURES = [
    { label: 'Tab stats', desc: 'Star, rank and FKDR next to every name', plugin: 'player-stats', key: 'tab.enabled' },
    { label: 'Cheater tags', desc: 'Urchin badges in tab and a recap in chat', plugin: 'cheater-tags' },
    { label: 'Party callouts', desc: 'Tells your party who is tagged (/pc)', plugin: 'cheater-tags', key: 'callout.enabled' },
    { label: 'Anticheat', desc: 'Flags AutoBlock, NoSlow, Eagle and Tower', plugin: 'behavior' },
    { label: 'Queue stats', desc: 'Who is in your BedWars queue', plugin: 'queue-stats' },
    { label: 'Autododge', desc: 'Leaves and requeues when someone risky joins', plugin: 'queue-stats', key: 'autododge.enabled' },
    { label: 'Item alerts', desc: 'Enemy swords, pearls, fireballs, invisibility', plugin: 'item-alerts' },
    { label: 'Sniper warnings', desc: 'Warns when someone keeps landing in your games', plugin: 'encounters', key: 'warn' },
    { label: 'Prestige progress', desc: 'Stars, levels or wins to your next prestige, in the pre-game lobby', plugin: 'progress' },
    { label: 'Streamer mode', desc: 'Hides names on your screen', plugin: 'streamer-mode', key: 'enabled' },
    { label: 'Custom rank', desc: 'Your own rank text, only you see it', plugin: 'custom-rank', key: 'enabled' },
  ];

  function featuresCard() {
    const list = h('div', { class: 'features' });
    for (const f of FEATURES) {
      const p = store.plugins.find((x) => x.name === f.plugin);
      if (!p) continue;
      const on = p.enabled && (!f.key || !!getPath(p.config, f.key));
      const sw = switchEl(on, async (next) => {
        const r = await run(async () => {
          // Turning a setting on also turns its module on; turning it off leaves the module alone.
          if (next && !p.enabled) store.plugins = await api('POST', `plugins/${p.name}/enable`);
          if (f.key) store.plugins = await api('PATCH', `plugins/${p.name}`, { key: f.key, value: next });
          else store.plugins = await api('POST', `plugins/${p.name}/${next ? 'enable' : 'disable'}`);
          return store.plugins;
        }, `${f.label} ${next ? 'on' : 'off'}`);
        if (r) render();
        return r;
      }, f.label);
      list.append(h('div', { class: `feature${on ? ' on' : ''}` },
        h('span', { class: 'fic' }, icon(PLUGIN_ICONS[f.plugin] || 'grid', 'sm')),
        h('div', { class: 'grow' }, h('div', { class: 'name', text: f.label }), h('div', { class: 'desc', text: f.desc })),
        h('button', { class: 'btn small ghost', type: 'button', title: `${p.displayName} settings`, onclick: () => navigate(`plugin/${p.name}`) }, icon('chevron', 'sm')),
        sw));
    }
    return h('div', { class: 'card' }, list);
  }

  function statCard(ic, label, value, sub) {
    return h('div', { class: 'card stat' }, h('div', { class: 'label' }, icon(ic, 'sm'), label), h('div', { class: 'value', text: value }), h('div', { class: 'sub', text: sub || '' }));
  }

  function openLookup(name) {
    store.lookup = { name, loading: true };
    navigate('lookup');
    doLookup(name);
  }

  // Players (lobby)
  let lobbyFilter = 'all';
  function pageLobby(view, actions) {
    const lobby = store.lobby;
    const sess = store.state.session;
    if (!sess.connected || sess.state !== 'play') { view.append(card(null, null, emptyState('gamepad', 'Join through Snully to see the players around you.'))); return; }
    if (!lobby) { view.append(card(null, null, h('div', { class: 'skeleton' }))); return; }
    let players = dangerSort(lobby.players);
    if (lobbyFilter === 'tagged') players = players.filter((p) => p.tags.length || p.flags.length);
    if (lobbyFilter === 'threat') players.sort((a, b) => ((b.view && b.view.threatLevel) ?? -1) - ((a.view && a.view.threatLevel) ?? -1) || ((b.view && b.view.ratio) || 0) - ((a.view && a.view.ratio) || 0));
    const label = (players.find((p) => p.view) || {}).view?.ratioLabel || 'FKDR';
    const rows = players.map((p) => h('tr', { class: rowClass(p) },
      h('td', { class: 'lvl' }, p.view ? mc(p.view.level) : h('span', { class: 'dim', text: p.nicked ? 'nicked' : p.looked ? 'no stats' : '…' })),
      h('td', {}, playerCell(p, { onClick: () => openLookup(p.name) })),
      h('td', {}, h('span', { class: 'chips nowrap' }, tagBadges(p.tags), playerNotes(p))),
      h('td', { class: 'num' }, p.view ? mc(p.view.ratioText) : '—'),
      h('td', { class: 'num' }, p.view && p.view.wlrText ? mc(p.view.wlrText) : '—'),
      h('td', { class: 'num', text: p.view && p.view.ws !== null && p.view.ws !== undefined ? String(p.view.ws) : '—' }),
      h('td', {}, p.self || p.party ? h('span', { class: 'dim', text: p.self ? 'you' : 'party' }) : threatMeter(p.view && p.view.threatLevel)),
      h('td', { class: 'num dim', text: p.ping ? `${p.ping}ms` : '—' })));
    if (!rows.length) rows.push(h('tr', {}, h('td', { colspan: '8' }, emptyState('users', lobbyFilter === 'tagged' ? 'Nobody here is tagged or flagged.' : 'Nobody in the tab list yet.'))));
    const where = lobby.locraw ? `${prettyLoc(lobby.locraw)}${lobby.locraw.server ? ` · ${lobby.locraw.server}` : ''}` : `${GAME_NAME[lobby.game] || 'BedWars'}`;
    view.append(h('div', { class: 'card flush' },
      h('div', { class: 'card-head' },
        h('div', {}, h('h2', { text: `${lobby.players.length} players` }), h('p', { class: 'muted', text: `${where} · click a name for details` })),
        seg([{ value: 'all', label: 'Everyone' }, { value: 'tagged', label: 'Tagged' }, { value: 'threat', label: 'Highest threat' }], lobbyFilter, (v) => { lobbyFilter = v; render(); })),
      h('div', { class: 'table-wrap' }, h('table', { class: 'ptable' },
        h('thead', {}, h('tr', {}, ['Level', 'Player', 'Tags', label, 'WLR', 'WS', 'Threat', 'Ping'].map((x, i) => h('th', { class: [3, 4, 5, 7].includes(i) ? 'num' : '', text: x })))),
        h('tbody', {}, rows)))));
  }

  // Lookup
  async function doLookup(name) {
    store.lookup = { name, loading: true };
    if (route === 'players') render();
    try {
      const r = await api('GET', `lookup/${encodeURIComponent(name)}`);
      store.lookup = { name, result: r };
      store.recent = [r.name, ...store.recent.filter((x) => x.toLowerCase() !== r.name.toLowerCase())].slice(0, 8);
      localStorage.setItem('snully-recent', JSON.stringify(store.recent));
    } catch (err) {
      store.lookup = { name, error: err.message };
    }
    if (route === 'players') render();
  }

  function pageLookup(view) {
    const input = h('input', { class: 'field', placeholder: 'Look anyone up by name', autocomplete: 'off', spellcheck: 'false', maxlength: '16', value: store.lookup?.name || '' });
    const go = () => { const v = input.value.trim(); if (v) doLookup(v); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    view.append(h('div', { class: 'lookup' },
      h('div', { class: 'search' }, icon('search'), input, h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Look up')),
      store.recent.length ? h('div', { class: 'recent' }, h('span', { class: 'dim', text: 'Recent:' }), store.recent.map((n) => h('button', { class: 'chip', type: 'button', text: n, onclick: () => doLookup(n) }))) : null));

    const L = store.lookup;
    if (!L) return;
    if (L.loading) { view.append(h('div', { class: 'card' }, h('div', { class: 'skeleton', style: { width: '40%' } }), h('div', { class: 'skeleton', style: { marginTop: '12px' } }))); return; }
    if (L.error) { view.append(callout('bad', 'alert', L.error)); return; }
    const r = L.result;
    const s = r.stats;
    view.append(h('div', { class: 'card' },
      h('div', { class: 'profile' }, head(r.uuid, r.name, 'lg'),
        h('div', { class: 'grow' },
          h('div', { class: 'nm' }, s ? mc(s.starText) : null, s && s.rank ? mc(s.rank) : null, h('span', { text: r.name }),
            r.tags.length ? h('span', { class: 'tag cheater', text: `${r.tags.length} tag${r.tags.length > 1 ? 's' : ''}` }) : h('span', { class: 'tag good', text: 'no tags' })),
          h('div', { class: 'sub' },
            h('span', { class: 'mono', text: r.uuid }),
            r.networkLevel !== null ? h('span', { text: `Network level ${r.networkLevel}` }) : null,
            r.firstLogin ? h('span', { text: `First joined ${fmtDate(r.firstLogin)}` }) : null,
            r.lastLogin ? h('span', { text: `Last seen ${fmtAgo(r.lastLogin)}` }) : null))),
      s ? h('div', { class: 'mini-stats' },
        mini('FKDR', mc(s.fkdrText)), mini('WLR', mc(s.wlrText)), mini('KDR', s.kdr.toFixed(2)), mini('BBLR', s.bblr.toFixed(2)),
        mini('Final kills', fmtNum(s.fk)), mini('Wins', fmtNum(s.wins)), mini('Winstreak', s.ws === null || s.ws === undefined ? 'hidden' : String(s.ws)),
        mini('Threat', mc(`${s.threatColor}${fmtNum(Math.round(s.threat))}`))) : null,
      r.statsError ? h('p', { class: 'muted', text: r.statsError }) : null));

    const tagsCard = card(titleWithIcon('shield', 'Tags'), 'From the sources you have turned on, plus your own blacklist.');
    if (r.tags.length) tagsCard.append(...tagCards(r.tags));
    else tagsCard.append(h('div', { class: 'clean' }, tagIcon('clear', 'No tags'), h('span', { text: `${r.name} has no tags in the sources you use.` })));
    for (const e of r.tagErrors) tagsCard.append(h('p', { class: 'muted', text: e }));
    view.append(tagsCard);
  }
  function mini(label, value) { return h('div', { class: 'mini' }, h('div', { class: 'l', text: label }), h('div', { class: 'v' }, value)); }

  // Cheater tags
  function pageTags(view) {
    const c = store.config;
    const t = store.state.tags || {};
    const setCfg = (key, value, msg = 'Saved') => run(async () => { store.config = await api('PATCH', 'config', { key, value }); [store.state] = await Promise.all([api('GET', 'state')]); render(); }, msg);
    const statusPill = (st, extra) => h('span', { class: `pill ${st === 'ok' ? 'good' : st === 'no-auth' ? '' : 'bad'}`, text: extra || { ok: 'Working', 'no-auth': 'No key', invalid: 'Key rejected', 'rate-limited': 'Rate limited' }[st] || st });

    const keyForm = (source, placeholder) => {
      const conf = c.tags[source];
      const input = h('input', { class: 'field mono', placeholder: conf.apiKeySet ? conf.apiKey : placeholder, autocomplete: 'off', spellcheck: 'false' });
      const save = () => { const v = input.value.trim(); if (v) setCfg(`tags.${source}.apiKey`, v, 'Key saved'); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
      return h('div', { class: 'inline-form' }, h('label', {}, conf.apiKeySet ? 'Replace key' : source === 'xadia' ? 'API key' : 'API key (optional)', input),
        h('button', { class: 'btn', type: 'button', onclick: save }, 'Save'),
        conf.apiKeySet ? h('button', { class: 'btn ghost danger', type: 'button', onclick: () => setCfg(`tags.${source}.apiKey`, '', 'Key removed') }, 'Remove') : null);
    };

    const urchinOn = c.tags.urchin.enabled;
    const urchin = h('div', { class: `card source${urchinOn ? '' : ' off'}` },
      h('div', { class: 'top' }, h('div', { class: 'logo urchin', text: 'U' }),
        h('div', { class: 'grow' }, h('h2', { text: 'Urchin' }), h('div', { class: 'muted', text: 'Community cheater and sniper tags, reviewed by Urchin staff.' })),
        switchEl(urchinOn, (v) => setCfg('tags.urchin.enabled', v, v ? 'Urchin on' : 'Urchin off'), 'Use Urchin')),
      h('div', { class: 'actions', style: { justifyContent: 'flex-start' } },
        urchinOn ? statusPill(t.urchin, t.urchinAuth === 'minecraft' && t.urchin === 'ok' ? 'Signed in with your Minecraft account' : null) : h('span', { class: 'pill', text: 'Off' })),
      h('p', { class: 'muted', style: { margin: 0 }, text: 'No key needed: when you join through Snully it signs in to Urchin with your Minecraft account (the same way servers check your login). A key from Urchin replaces that.' }),
      keyForm('urchin', 'Urchin API key'));

    const seraphOn = c.tags.seraph.enabled;
    const seraph = h('div', { class: `card source${seraphOn ? '' : ' off'}` },
      h('div', { class: 'top' }, h('div', { class: 'logo seraph', text: 'S' }),
        h('div', { class: 'grow' }, h('h2', {}, 'Seraph ', h('span', { class: 'tag bad', text: 'shut down' })), h('div', { class: 'muted', text: 'Seraph announced in 2026 that it has shut down and erased its data.' })),
        switchEl(seraphOn, (v) => setCfg('tags.seraph.enabled', v, v ? 'Seraph on' : 'Seraph off'), 'Use Seraph')),
      seraphOn ? h('div', {}, statusPill(t.seraph)) : null,
      h('p', { class: 'muted', style: { margin: 0 }, text: 'Kept so that it works again if the service returns. It needs a Seraph API key.' }),
      keyForm('seraph', 'Seraph API key'));

    // Xadia: a key from its Discord bot.
    const xadiaOn = c.tags.xadia.enabled;
    const xadia = h('div', { class: `card source${xadiaOn ? '' : ' off'}` },
      h('div', { class: 'top' }, h('div', { class: 'logo', text: 'X' }),
        h('div', { class: 'grow' }, h('h2', { text: 'Xadia' }), h('div', { class: 'muted', text: 'Cheater tags with verified and unverified reports.' })),
        switchEl(xadiaOn, (v) => setCfg('tags.xadia.enabled', v, v ? 'Xadia on' : 'Xadia off'), 'Use Xadia')),
      h('div', { class: 'actions', style: { justifyContent: 'flex-start' } },
        xadiaOn ? statusPill(t.xadia) : h('span', { class: 'pill', text: c.tags.xadia.apiKeySet ? 'Off' : 'Needs a key' })),
      h('p', { class: 'muted', style: { margin: 0 }, text: 'Get a key with /key generate from the Xadia bot in its Discord, then paste it here.' }),
      h('div', { class: 'setting', style: { padding: '4px 0 0', borderTop: 0 } }, h('div', { class: 'info' }, h('div', { class: 'title', text: 'Verified tags only' }), h('div', { class: 'desc', text: 'Hide reports Xadia has not verified.' })),
        switchEl(!!c.tags.xadia.verifiedOnly, (v) => setCfg('tags.xadia.verifiedOnly', v), 'Verified tags only')),
      keyForm('xadia', 'Xadia API key'));

    // Cubelify-format lists: the personal link each service gives you (the link holds your key).
    const describe = Object.fromEntries((t.sources || []).map((x) => [x.id, x]));
    const linkCard = (id, name) => {
      const conf = c.tags[id] || {};
      const d = describe[id] || {};
      const on = !!conf.enabled;
      const input = h('input', { class: 'field mono', type: 'password', placeholder: conf.urlSet ? conf.url : 'https://…', autocomplete: 'off', spellcheck: 'false' });
      const save = async () => {
        const v = input.value.trim();
        if (!v) return;
        await setCfg(`tags.${id}.url`, v, 'Link saved');
        if (!on) await setCfg(`tags.${id}.enabled`, true, `${name} on`);
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
      return h('div', { class: `card source${on ? '' : ' off'}` },
        h('div', { class: 'top' }, h('div', { class: 'logo', text: name[0] }),
          h('div', { class: 'grow' }, h('h2', { text: name }), h('div', { class: 'muted', text: conf.urlSet ? `Connected to ${d.host || conf.url.split('/')[0]}` : 'Cubelify-format blacklist' })),
          switchEl(on, (v) => setCfg(`tags.${id}.enabled`, v, v ? `${name} on` : `${name} off`), `Use ${name}`)),
        h('div', { class: 'actions', style: { justifyContent: 'flex-start' } },
          on ? statusPill(t[id], t[id] === 'no-auth' ? 'No link' : t[id] === 'invalid' ? 'Link refused' : null) : h('span', { class: 'pill', text: conf.urlSet ? 'Off' : 'Needs its link' })),
        h('p', { class: 'muted', style: { margin: 0 }, text: d.how || `Paste your personal Cubelify blacklist link from ${name}.` }),
        on && d.error && t[id] !== 'ok' ? h('div', { class: 'error-box', text: d.error }) : null,
        h('div', { class: 'inline-form' }, h('label', {}, conf.urlSet ? 'Replace link' : 'Cubelify link', input),
          h('button', { class: 'btn', type: 'button', onclick: save }, 'Save'),
          conf.urlSet ? h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => { await setCfg(`tags.${id}.url`, '', 'Link removed'); await setCfg(`tags.${id}.enabled`, false); } }, 'Remove') : null));
    };
    const LINK_LISTS = [['antisniper', 'Antisniper'], ['caramel', 'Caramel'], ['winstreak', 'Winstreak'], ['celestia', 'Celestia'], ['zumo', 'Zumo']];

    const local = h('div', { class: 'card source' },
      h('div', { class: 'top' }, h('div', { class: 'logo local', text: '★' }),
        h('div', { class: 'grow' }, h('h2', { text: 'Your blacklist' }), h('div', { class: 'muted', text: 'Players you tagged yourself with /snully bl, and shared lists you imported.' }))),
      h('div', {}, h('button', { class: 'btn small', type: 'button', onclick: () => navigate('plugin/blacklist') }, 'Manage blacklist', icon('chevron', 'sm'))));

    view.append(h('div', { class: 'section', text: 'Lists with a key or sign-in' }), h('div', { class: 'grid auto' }, urchin, xadia, local),
      h('div', { class: 'section', text: 'Lists with a Cubelify link' }),
      callout('', 'link', 'Antisniper, Caramel, Winstreak, Celestia and Zumo each give you a personal link for Cubelify overlays (usually from their Discord bot). Paste it here: Snully calls it the same way Cubelify does. The link holds your key, so Snully keeps it like a key and only ever shows its address.'),
      h('div', { class: 'grid auto' }, LINK_LISTS.map(([id, name]) => linkCard(id, name))),
      h('div', { class: 'section', text: 'Retired' }), h('div', { class: 'grid auto' }, seraph));

    // Recap preview
    const tp = store.plugins.find((p) => p.name === 'cheater-tags');
    const badges = tp && tp.config ? tp.config.badge || {} : {};
    const preview = h('div', { style: { background: '#000', borderRadius: '12px', padding: '14px 16px', fontFamily: 'var(--mono)', fontSize: '13px', lineHeight: '1.7', border: '1px solid var(--line-2)' } },
      h('div', {}, mc('§c§l[ ! ] §fPlayer(s) found with tags')),
      h('div', {}, mc(`§8${'-'.repeat(25)}`)),
      h('div', {}, mc(`${badges.blatant || '§8[§6BC§8]'} §fSnury §8- §cBlatant Cheater: §7"scaffold + speed" §8(Urchin · 3d ago)`)),
      h('div', {}, mc(`${badges.sniper || '§8[§cS§8]'} §fSomeone §8- §6Sniper: §7"queues with streamers" §8(Urchin · 12d ago)`)),
      h('div', {}, mc(`§8${'-'.repeat(25)}`)));
    const tab = h('div', { style: { background: 'rgba(0,0,0,.55)', borderRadius: '12px', padding: '12px 16px', fontSize: '13px', lineHeight: '1.8', border: '1px solid var(--line-2)', marginTop: '12px' } },
      h('div', {}, mc(`${badges.confirmed || '§8[§5CCC§8]'} §6[300✫] §b[MVP§c+§b] Snury §8| §f1.40 §7FKDR`)),
      h('div', {}, mc(`${badges.sniper || '§8[§cS§8]'} §7[87✫] §a[VIP] Someone §8| §70.75 §7FKDR`)),
      h('div', {}, mc('§e[1024✫] §7quietfox §8| §e3.10 §7FKDR')));
    view.append(card(titleWithIcon('alert', 'In-game recap and tab'), "When a game starts, Snully checks everyone and sends one message like this, and puts Urchin's badge in front of tagged names in tab. Hover a name in game for full details.",
      preview, tab,
      tp ? h('div', { class: 'actions', style: { justifyContent: 'flex-start', marginTop: '14px' } },
        h('button', { class: 'btn', type: 'button', onclick: () => navigate('plugin/cheater-tags') }, 'Recap & icon settings', icon('chevron', 'sm')),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => navigate('lookup') }, icon('search', 'sm'), 'Look someone up')) : null));

    view.append(callout('', 'info', 'Tags are reports from other players and lists, not proof. Snully only shows them; it never acts on them for you.'));
  }

  function pageGeneral(view) {
    const c = store.config;
    const setCfg = (key, value, msg = 'Saved') => run(async () => { store.config = await api('PATCH', 'config', { key, value }); }, msg);

    const keyInput = h('input', { class: 'field mono', placeholder: c.hypixel.apiKeySet ? c.hypixel.apiKey : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', autocomplete: 'off', spellcheck: 'false' });
    const saveKey = async () => {
      const v = keyInput.value.trim();
      if (!v) return;
      const r = await setCfg('hypixel.apiKey', v, 'API key saved');
      if (r !== null) { keyInput.value = ''; store.state = await api('GET', 'state'); render(); }
    };
    keyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });
    const st = store.state.api.status;
    view.append(card(titleWithIcon('key', 'Hypixel API key'), 'Needed for player stats. Get one from the Hypixel Developer Dashboard; it stays on this computer and is never logged.',
      c.hypixel.apiKeyFromEnv ? callout('', 'info', 'Using the key from the SNULLY_HYPIXEL_KEY environment variable.') : null,
      h('div', { class: 'inline-form' }, h('label', {}, c.hypixel.apiKeySet ? 'Replace key' : 'Key', keyInput),
        h('button', { class: 'btn primary', type: 'button', onclick: saveKey }, 'Save key'),
        c.hypixel.apiKeySet ? h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => { if ((await setCfg('hypixel.apiKey', '', 'Key removed')) !== null) render(); } }, 'Remove') : null),
      settingRow('Status', null, h('span', { class: `pill ${st === 'ok' ? 'good' : st === 'missing' ? '' : 'bad'}`, text: { ok: 'Ready', missing: 'Not set', invalid: 'Rejected', 'rate-limited': 'Rate limited' }[st] }))));

    const sess = store.state.session;
    const rows = Object.entries(c.servers).map(([name, s]) => {
      const current = c.target.host === s.host && c.target.port === s.port;
      return h('tr', {},
        h('td', {}, h('span', { text: name }), ' ', current ? h('span', { class: 'tag accent', text: 'current' }) : null),
        h('td', { class: 'mono', text: `${s.host}:${s.port}` }),
        h('td', { class: 'actions-cell' },
          current ? null : h('button', { class: 'btn small', type: 'button', onclick: () => run(async () => {
            if (sess.connected) await api('POST', 'session/switch', s);
            else store.config = await api('PATCH', 'config', { key: 'target', value: s });
            render();
          }, sess.connected ? `Switching to ${name}…` : `${name} is now the target`) }, sess.connected ? 'Switch' : 'Use'),
          ' ',
          h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => { const next = { ...c.servers }; delete next[name]; setCfg('servers', next, 'Removed').then(render); } }, 'Remove')));
    });
    const nameIn = h('input', { class: 'field', placeholder: 'name' });
    const hostIn = h('input', { class: 'field mono', placeholder: 'host:port' });
    const addServer = () => {
      const [host, port] = hostIn.value.trim().split(':');
      if (!nameIn.value.trim() || !host) return toast('Enter a name and an address', 'error');
      setCfg('servers', { ...c.servers, [nameIn.value.trim()]: { host, port: Number(port || 25565) } }, 'Server saved').then(render);
    };
    view.append(card(titleWithIcon('link', 'Servers'), 'Switching happens in place: you stay connected and Snully moves you to the new server.',
      h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Name' }), h('th', { text: 'Address' }), h('th', {}))), h('tbody', {}, rows))),
      h('div', { class: 'inline-form', style: { marginTop: '14px' } }, h('label', {}, 'Name', nameIn), h('label', {}, 'Address', hostIn), h('button', { class: 'btn', type: 'button', onclick: addServer }, icon('plus', 'sm'), 'Add server'))));

    view.append(card(titleWithIcon('plug', 'Snully'), null,
      settingRow('Local port', `Minecraft connects to ${store.state.proxy.address}. Changing this needs a Snully restart.`, numberInput(c.proxy.port, { min: 1, max: 65535 }, (v) => setCfg('proxy.port', v, 'Saved — restart Snully to apply'))),
      settingRow('Read location with /locraw', 'Snully asks Hypixel which server, mode and map you are on after each world change and hides the reply. Several features depend on it.', switchEl(c.hypixel.autoLocraw, (v) => setCfg('hypixel.autoLocraw', v))),
      settingRow('Open this window when Snully starts', 'You can always open it from game with /snully config.', switchEl(c.window ? c.window.openOnStart !== false : true, (v) => setCfg('window.openOnStart', v)))));
  }

  function pagePlugins(view, actions) {
    actions.append(h('button', { class: 'btn', type: 'button', onclick: () => run(async () => { store.plugins = await api('POST', 'plugins/reload'); render(); }, 'Modules reloaded') }, icon('refresh', 'sm'), 'Reload from disk'));
    const grid = h('div', { class: 'plugin-grid' });
    for (const p of store.plugins) {
      const toggle = switchEl(p.enabled, async (on) => {
        const r = await run(() => api('POST', `plugins/${p.name}/${on ? 'enable' : 'disable'}`), `${p.displayName} ${on ? 'on' : 'off'}`);
        if (r) { store.plugins = r; render(); }
        return r;
      }, `Enable ${p.displayName}`);
      grid.append(h('div', { class: `card plugin${p.enabled ? ' on' : ''}` },
        h('div', { class: 'top' }, h('div', { class: 'badge' }, icon(PLUGIN_ICONS[p.name] || 'grid')),
          h('div', { class: 'grow' },
            h('div', { class: 'name' }, h('span', { text: p.displayName }), p.builtin ? null : h('span', { class: 'tag accent', text: 'community' })),
            h('div', { class: 'meta', text: `v${p.version} · ${p.author}` })),
          toggle),
        h('div', { class: 'desc', text: p.description }),
        p.error ? h('div', { class: 'error-box', text: p.error }) : null,
        h('div', { class: 'foot' },
          p.permissions.length ? h('details', { class: 'perms-box' }, h('summary', {}, icon('key', 'sm'), `${p.permissions.length} permission${p.permissions.length > 1 ? 's' : ''}`),
            h('div', { class: 'perms' }, p.permissions.map((perm) => h('span', { class: 'perm', title: perm.description },
              switchEl(perm.granted, async (granted) => {
                const r = await run(() => api('POST', `plugins/${p.name}/permission`, { permission: perm.id, granted }), granted ? 'Permission granted' : 'Permission revoked');
                if (r) store.plugins = r;
                return r;
              }, perm.id), h('span', { text: perm.description }))))) : h('span'),
          p.enabled ? h('button', { class: 'btn small', type: 'button', onclick: () => navigate(`plugin/${p.name}`) }, 'Settings', icon('chevron', 'sm')) : null)));
    }
    view.append(grid);
    view.append(callout('', 'info', 'Modules run inside Snully with access to your session. Permissions stop honest modules from doing more than they declare, but they are not a sandbox: only add modules (to ~/.snully/plugins) from people you trust.'));
  }

  function pagePlugin(view, actions, name) {
    const p = store.plugins.find((x) => x.name === name);
    if (!p) { view.append(card(null, null, emptyState('grid', 'Module not found.'))); return; }
    document.getElementById('page-title').textContent = p.displayName;
    document.getElementById('page-sub').textContent = p.description;
    document.title = `${p.displayName} · Snully`;
    actions.append(h('span', { class: 'muted', text: p.enabled ? 'On' : 'Off' }), switchEl(p.enabled, async (on) => {
      const r = await run(() => api('POST', `plugins/${p.name}/${on ? 'enable' : 'disable'}`), `${p.displayName} ${on ? 'on' : 'off'}`);
      if (r) { store.plugins = r; render(); }
      return r;
    }, 'Enabled'));
    if (!p.enabled) {
      view.append(card(null, null, emptyState(PLUGIN_ICONS[p.name] || 'grid', p.error ? `Off: ${p.error}` : 'This module is turned off.')));
      return;
    }
    if (p.status.length) {
      view.append(h('div', { class: `grid cols-${Math.min(4, p.status.length)}` }, p.status.map((s) => statCard(PLUGIN_ICONS[p.name] || 'grid', s.label, String(s.value)))));
    }
    for (const section of p.schema) {
      const body = section.settings.map((s) => settingRow(s.label || s.key, s.description, control(p, s)));
      view.append(card(section.title, section.description, ...body));
    }
    for (const panel of p.panels) view.append(renderPanel(panel));
  }

  function getPath(obj, key) { return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }

  function control(p, s, setter) {
    const value = getPath(p.config, s.key);
    const set = setter ? (v) => setter(s.key, v) : (v) => run(async () => { store.plugins = await api('PATCH', `plugins/${p.name}`, { key: s.key, value: v }); }, 'Saved');
    if (s.type === 'number' && s.percent) return rangeInput(value, s, set);
    switch (s.type) {
      case 'key': return keyInput(value, set, { required: s.key === 'hud.menuKey' });
      case 'toggle': return switchEl(value, set, s.label);
      case 'number': return numberInput(value, s, set);
      case 'select': {
        const opts = s.options.map((o) => (typeof o === 'object' ? o : { value: o, label: o }));
        if (opts.length <= 4 && opts.every((o) => String(o.label).length < 22)) return seg(opts, value, set);
        const sel = h('select', { class: 'field' }, opts.map((o) => h('option', { value: String(o.value), selected: String(o.value) === String(value) }, o.label)));
        sel.addEventListener('change', () => set(sel.value));
        return sel;
      }
      case 'multiselect': {
        const current = new Set(value || []);
        const wrap = h('div', { class: 'chips' });
        for (const o of s.options) {
          const opt = typeof o === 'object' ? o : { value: o, label: o };
          const chip = h('button', { type: 'button', class: `chip${current.has(opt.value) ? ' on' : ''}`, 'aria-pressed': String(current.has(opt.value)), text: opt.label });
          chip.addEventListener('click', async () => {
            if (current.has(opt.value)) current.delete(opt.value); else current.add(opt.value);
            const ordered = s.options.map((x) => (typeof x === 'object' ? x.value : x)).filter((v) => current.has(v));
            if ((await set(ordered)) !== null) { chip.classList.toggle('on'); chip.setAttribute('aria-pressed', String(current.has(opt.value))); }
          });
          wrap.append(chip);
        }
        return wrap;
      }
      default: {
        // Text, with a live Minecraft-colour preview when it uses § codes (icons, prefixes).
        const input = h('input', { class: 'field', value: value ?? '', maxlength: s.maxLength ? String(s.maxLength) : null });
        const hasCodes = /§/.test(String(value ?? '')) || /icon|prefix|format/i.test(s.key);
        const preview = h('span', { class: 'preview' });
        const update = () => preview.replaceChildren(mc(input.value || ' '));
        update();
        input.addEventListener('input', update);
        input.addEventListener('change', () => set(input.value));
        return hasCodes ? h('div', { class: 'text-wrap' }, preview, input) : input;
      }
    }
  }

  function renderPanel(panel) {
    const el = card(panel.title, panel.description);
    const tbody = h('tbody');
    if (!panel.rows.length) tbody.append(h('tr', {}, h('td', { class: 'empty', colspan: String(panel.columns.length + 1), text: panel.error ? `Error: ${panel.error}` : 'Nothing here yet.' })));
    for (const row of panel.rows) {
      tbody.append(h('tr', {}, row.cells.map((c) => h('td', { text: c })),
        h('td', { class: 'actions-cell' }, panel.rowActions.map((a) => h('button', {
          class: `btn small ghost${a.danger ? ' danger' : ''}`, type: 'button',
          onclick: () => act(panel, a.id, row.id, {}),
        }, a.label)))));
    }
    el.append(h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, panel.columns.map((c) => h('th', { text: c })), h('th'))), tbody)));
    if (panel.total > panel.rows.length) el.append(h('p', { class: 'dim', text: `Showing ${panel.rows.length} of ${panel.total}.` }));
    if (panel.form) {
      const inputs = {};
      const form = h('div', { class: 'inline-form', style: { marginTop: '14px' } });
      for (const f of panel.form.fields) {
        let input;
        if (f.type === 'select') input = h('select', { class: 'field' }, (f.options || []).map((o) => h('option', { value: o }, o)));
        else input = h('input', { class: 'field', type: f.type === 'number' ? 'number' : 'text', placeholder: f.placeholder || '' });
        inputs[f.key] = input;
        form.append(h('label', {}, f.label, input));
      }
      const values = () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
      form.append(h('button', { class: 'btn primary', type: 'button', onclick: async () => { if (await act(panel, 'submit', null, values())) Object.values(inputs).forEach((i) => { if (i.tagName === 'INPUT') i.value = ''; }); } }, panel.form.submitLabel || 'Add'));
      for (const extra of panel.form.extraActions || []) form.append(h('button', { class: 'btn', type: 'button', onclick: () => act(panel, extra.id, null, values()) }, extra.label));
      el.append(form);
    }
    return el;
  }

  async function act(panel, action, rowId, values) {
    const r = await run(() => api('POST', `panels/${panel.plugin}/${panel.id}`, { action, rowId, values }), (x) => (x && x.result) || 'Done');
    if (r) { store.plugins = await api('GET', 'plugins'); render(); }
    return r;
  }

  function pageNotifications(view) {
    const c = store.config.notifications;
    const channels = [['chat', 'Chat'], ['title', 'Title'], ['actionbar', 'Action bar'], ['sound', 'Sound']];
    const labels = {
      general: ['General', 'Snully itself'], tags: ['Cheater tags', 'The tag recap'], blacklist: ['Blacklist', 'Your own tags'], nicks: ['Nicks', 'Nicked players'],
      queue: ['Queue stats', 'Pre-game summary and dodge warnings'], items: ['Item alerts', 'Enemy items and invisibility'], behavior: ['Anticheat', 'AutoBlock, NoSlow, Eagle, Scaffold and Tower flags'],
      party: ['Party', 'Party members joining and leaving'], bedwars: ['BedWars', 'Beds, finals and game events'], network: ['Network', 'Lag and reconnects'],
    };
    const save = (cats) => run(async () => { store.config = await api('PATCH', 'config', { key: 'notifications.categories', value: cats }); }, 'Saved');
    const rows = Object.entries(c.categories).map(([cat, v]) => h('tr', {},
      h('td', {}, h('div', { text: (labels[cat] || [cat])[0] }), labels[cat] ? h('div', { class: 'd', text: labels[cat][1] }) : null),
      channels.map(([ch]) => h('td', {}, switchEl(v[ch], (on) => { const next = structuredClone(store.config.notifications.categories); next[cat][ch] = on; return save(next); }, `${cat} ${ch}`)))));
    view.append(h('div', { class: 'card flush' }, h('div', { class: 'card-head' }, h('div', {}, titleWithIcon('bell', 'Where alerts appear'), h('p', { class: 'muted', text: 'Each module sends its alerts in one of these categories.' }))),
      h('div', { class: 'table-wrap' }, h('table', { class: 'matrix' }, h('thead', {}, h('tr', {}, h('th', { text: 'Category' }), channels.map(([, l]) => h('th', { text: l })))), h('tbody', {}, rows)))));
    const sounds = [['note.pling', 'Pling'], ['random.orb', 'Orb'], ['note.harp', 'Harp'], ['random.successful_hit', 'Ding'], ['mob.endermen.portal', 'Warp']];
    view.append(card(null, null, settingRow('Alert sound', 'Played for categories with Sound turned on.', seg(sounds.map(([value, label]) => ({ value, label })), c.sound,
      (v) => run(async () => { store.config = await api('PATCH', 'config', { key: 'notifications.sound', value: v }); }, 'Saved')))));
  }

  function pageShortcuts(view) {
    const aliases = store.config.aliases || {};
    view.append(callout('', 'info', 'Minecraft never tells a server which keys you press, so no proxy can read key binds. Instead, create short commands here and bind them to keys with your client\'s macro or keybind feature (most 1.8.9 clients have one).'));
    const save = (next, msg) => run(async () => { store.config = await api('PATCH', 'config', { key: 'aliases', value: next }); render(); }, msg);
    const rows = Object.entries(aliases).map(([k, v]) => h('tr', {}, h('td', { class: 'mono', text: k }), h('td', { class: 'mono', text: v }),
      h('td', { class: 'actions-cell' }, h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => { const n = { ...aliases }; delete n[k]; save(n, 'Removed'); } }, 'Remove'))));
    if (!rows.length) rows.push(h('tr', {}, h('td', { colspan: '3' }, emptyState('command', 'No shortcuts yet.'))));
    const k = h('input', { class: 'field mono', placeholder: '/st' });
    const v = h('input', { class: 'field mono', placeholder: '/snully stats' });
    view.append(card(titleWithIcon('command', 'Shortcuts'), 'Typing the shortcut runs the command; anything after it is passed along (/st Notch → /snully stats Notch).',
      h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Shortcut' }), h('th', { text: 'Runs' }), h('th'))), h('tbody', {}, rows))),
      h('div', { class: 'inline-form', style: { marginTop: '14px' } }, h('label', {}, 'Shortcut', k), h('label', {}, 'Command', v),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const key = k.value.trim().startsWith('/') ? k.value.trim() : `/${k.value.trim()}`;
          const val = v.value.trim().startsWith('/') ? v.value.trim() : `/${v.value.trim()}`;
          save({ ...aliases, [key.toLowerCase()]: val }, 'Shortcut saved');
        } }, icon('plus', 'sm'), 'Add shortcut'))));
  }

  // ── look of this window (Settings → Appearance) ──
  function applyLook() {
    const u = (store.config && store.config.window && store.config.window.ui) || {};
    const root = document.documentElement;
    root.dataset.size = u.textSize || 'default';
    root.dataset.density = u.density || 'comfortable';
    root.dataset.motion = u.motion === false ? 'off' : 'on';
  }

  /** A 0–100% slider for 0..1 settings (opacity and the like). */
  function rangeInput(value, s, onCommit) {
    const pct = (v) => Math.round((Number(v) || 0) * 100);
    const range = h('input', { type: 'range', min: String(pct(s.min ?? 0)), max: String(pct(s.max ?? 1)), step: String(pct(s.step || 0.05)), value: String(pct(value)) });
    const val = h('span', { class: 'mono', text: `${pct(value)}%` });
    let t = null;
    range.addEventListener('input', () => {
      val.textContent = `${range.value}%`;
      clearTimeout(t);
      t = setTimeout(() => onCommit(Number(range.value) / 100), 200);
    });
    return h('div', { class: 'range' }, range, val);
  }

  // Minecraft 1.8.9 (LWJGL 2) key codes for the browser's KeyboardEvent.code.
  const LWJGL = {
    Escape: 1, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10, Digit0: 11, Minus: 12, Equal: 13, Backspace: 14, Tab: 15,
    KeyQ: 16, KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22, KeyI: 23, KeyO: 24, KeyP: 25, BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29,
    KeyA: 30, KeyS: 31, KeyD: 32, KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38, Semicolon: 39, Quote: 40, Backquote: 41, ShiftLeft: 42, Backslash: 43,
    KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48, KeyN: 49, KeyM: 50, Comma: 51, Period: 52, Slash: 53, ShiftRight: 54, NumpadMultiply: 55, AltLeft: 56, Space: 57, CapsLock: 58,
    F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65, F8: 66, F9: 67, F10: 68, NumLock: 69, ScrollLock: 70,
    Numpad7: 71, Numpad8: 72, Numpad9: 73, NumpadSubtract: 74, Numpad4: 75, Numpad5: 76, Numpad6: 77, NumpadAdd: 78, Numpad1: 79, Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83,
    F11: 87, F12: 88, NumpadEnter: 156, ControlRight: 157, NumpadDivide: 181, AltRight: 184, Pause: 197, Home: 199, ArrowUp: 200, PageUp: 201, ArrowLeft: 203, ArrowRight: 205,
    End: 207, ArrowDown: 208, PageDown: 209, Insert: 210, Delete: 211,
  };
  const keyLabel = (code) => {
    if (!code) return 'None';
    const name = Object.keys(LWJGL).find((k) => LWJGL[k] === Number(code));
    if (!name) return `Key ${code}`;
    return name.replace(/^Key|^Digit/, '').replace(/Left$/, ' (left)').replace(/Right$/, ' (right)').replace(/^Arrow/, '').replace(/^Numpad/, 'Num ');
  };

  /** Click, then press a key. Esc cancels; Backspace clears (unless a key is required). */
  function keyInput(value, onCommit, { required = false } = {}) {
    const b = h('button', { class: 'btn keycap', type: 'button', text: keyLabel(value) });
    let listening = false;
    const stop = () => { listening = false; b.classList.remove('listening'); b.textContent = keyLabel(value); window.removeEventListener('keydown', onKey, true); };
    const onKey = async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.code === 'Escape') return stop();
      let code = LWJGL[e.code];
      if (e.code === 'Backspace' && !required) code = 0;
      if (code === undefined) { toast('Minecraft has no key for that one. Try another.', 'error'); return; }
      stop();
      const r = await onCommit(code);
      if (r !== null) { value = code; b.textContent = keyLabel(code); }
    };
    b.addEventListener('click', () => {
      if (listening) return stop();
      listening = true; b.classList.add('listening'); b.textContent = 'Press a key…';
      window.addEventListener('keydown', onKey, true);
    });
    b.addEventListener('blur', () => { if (listening) stop(); });
    return b;
  }

  // ── Settings → Overlay and widgets (the in-game HUD; same settings as the in-game menu) ──
  async function pageHudSettings(view) {
    let hud = await run(() => api('GET', 'hud'));
    if (!hud) return;
    const set = (key, value) => run(async () => { hud = await api('PATCH', 'hud', { key, value }); }, 'Saved');
    view.append(callout('', 'info', 'These show in game in Internal mode. To drag things around, open the in-game menu (Right Shift) → Settings → Overlay and widgets → Move and resize.',
      ' ', h('button', { class: 'btn small', type: 'button', onclick: () => run(() => api('POST', 'hud/editor'), 'Opened in game') }, 'Open in game')));
    for (const sec of hud.schema) {
      const p = { config: {} };
      for (const [k, v] of Object.entries(hud.values)) { let o = p.config; const parts = k.split('.'); for (const x of parts.slice(0, -1)) o = o[x] = o[x] || {}; o[parts.at(-1)] = v; }
      const rows = sec.settings.map((st) => settingRow(st.label || st.key, st.description, control(p, st, set)));
      if (sec.title === 'Notifications') {
        rows.splice(1, 0, settingRow('Corner', 'Where notifications appear.', seg(hud.corners, hud.toastCorner, (v) => run(async () => { hud = await api('POST', 'hud/toastpos', { corner: v }); }, 'Saved'))));
      }
      view.append(card(sec.title, sec.sub || null, ...rows));
    }
    view.append(card(null, null, settingRow('Put everything back', hud.moved ? 'The overlay was moved with Move and resize. This puts it, the widgets and notifications back in their corners at normal size.' : 'Every widget, the overlay and notifications back in their corners at normal size.',
      h('button', { class: 'btn', type: 'button', onclick: () => run(async () => { hud = await api('POST', 'hud/reset'); render(); }, 'Layout reset') }, 'Reset layout'))));
  }

  // ── Settings → Appearance (this window) ──
  function pageAppearance(view) {
    const u = (store.config.window && store.config.window.ui) || {};
    const set = (key, value) => run(async () => { store.config = await api('PATCH', 'config', { key, value }); applyLook(); }, 'Saved');
    view.append(card('This window', 'Only changes how the Snully window looks. The in-game overlay has its own settings.',
      settingRow('Text size', 'Everything in the window grows or shrinks.', seg([{ value: 'small', label: 'Small' }, { value: 'default', label: 'Default' }, { value: 'large', label: 'Large' }, { value: 'larger', label: 'Larger' }], u.textSize || 'default', (v) => set('window.ui.textSize', v))),
      settingRow('Spacing', 'Compact fits more on screen.', seg([{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }], u.density || 'comfortable', (v) => set('window.ui.density', v))),
      settingRow('Animations', 'Turn off for an instant, still window.', switchEl(u.motion !== false, (on) => set('window.ui.motion', on), 'Animations'))));
    const op = Math.round(((store.state.overlay && store.state.overlay.opacity) ?? 0.85) * 100);
    view.append(card('Overlay window', 'The small player table that stays on top of the game.',
      settingRow('Opacity', 'How see-through it is. Changes apply live.', rangeInput(op / 100, { min: 0.3, max: 1, step: 0.05 }, (v) => api('POST', 'window/opacity', { value: v }).catch(() => null))),
      settingRow('Open it now', null, h('button', { class: 'btn', type: 'button', onclick: () => run(() => api('POST', 'window/overlay'), 'Overlay opened') }, 'Open overlay'))));
  }

  /** Desktop, Start menu and Start with Windows (Snully.exe on Windows only). */
  function shortcutsCard() {
    const body = h('div', {}, h('div', { class: 'skeleton' }));
    const el = card(titleWithIcon('plug', 'Shortcuts and start-up'), 'Start Snully from your desktop or Start menu, or have it start with Windows (quietly, without opening this window).', body);
    api('GET', 'shortcuts').then((st) => {
      if (!st.available) { body.replaceChildren(h('p', { class: 'muted small', style: { margin: 0 }, text: st.reason })); return; }
      const row = (where, title, desc) => settingRow(title, desc, switchEl(st[where], (on) => run(async () => { Object.assign(st, await api('POST', `shortcuts/${where}`, { on })); }, on ? 'Shortcut made' : 'Shortcut removed'), title));
      body.replaceChildren(
        row('desktop', 'Desktop shortcut', null),
        row('startMenu', 'Start menu', 'Find Snully by pressing the Windows key and typing Snully.'),
        row('startup', 'Start with Windows', 'Runs in the background, minimised. Join localhost in Minecraft, or open this window from the shortcut.'));
    }, (err) => body.replaceChildren(h('p', { class: 'muted small', style: { margin: 0 }, text: err.message })));
    return el;
  }

  // ── share settings: export as a code or file, import with a preview, undo ──
  const shareUi = { input: '', preview: null, off: new Set(), result: null };
  async function pageShare(view) {
    const mine = await run(() => api('GET', 'share'));
    if (!mine) return;
    const fileName = 'snully-settings.json';
    const codeBox = h('textarea', { class: 'field mono share-code', readonly: '', rows: '3', spellcheck: 'false', text: mine.code });
    codeBox.addEventListener('focus', () => codeBox.select());
    const saveFile = () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(mine.file, null, 2)], { type: 'application/json' }));
      const a = h('a', { href: url, download: fileName });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('Saved to your Downloads folder');
    };
    view.append(card(titleWithIcon('copy', 'Share your settings'), 'Send this code (or the file) to a friend. They paste it here or in the in-game menu.',
      codeBox,
      h('div', { class: 'share-actions' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => navigator.clipboard.writeText(mine.code).then(() => toast('Share code copied'), () => toast('Could not copy. Select the code and press Ctrl+C.', 'error')) }, icon('copy', 'sm'), 'Copy code'),
        h('button', { class: 'btn', type: 'button', onclick: saveFile }, 'Save as file'),
        h('span', { class: 'muted small', text: `${mine.code.length.toLocaleString()} characters` })),
      h('p', { class: 'muted small share-note', text: 'Holds your overlay and widget layout, keys, notifications, plugins and their settings, shortcuts, and game detection. Never your API keys, servers, sign-in, plugin permissions or your dodge list.' })));

    // Import
    const paste = h('textarea', { class: 'field mono share-code', rows: '3', spellcheck: 'false', placeholder: 'Paste a share code (SNULLY1-…) or open a settings file' });
    paste.value = shareUi.input;
    const check = async (text) => {
      shareUi.input = text.trim(); shareUi.result = null;
      if (!shareUi.input) { shareUi.preview = null; return render(); }
      const p = await run(() => api('POST', 'share/preview', { input: shareUi.input }));
      shareUi.preview = p; shareUi.off = new Set();
      render();
    };
    const picker = h('input', { type: 'file', accept: '.json,application/json,.txt', class: 'hidden' });
    picker.addEventListener('change', () => {
      const file = picker.files && picker.files[0];
      if (!file) return;
      if (file.size > 512 * 1024) return toast('That file is too big to be Snully settings.', 'error');
      file.text().then(check);
    });
    paste.addEventListener('paste', () => setTimeout(() => check(paste.value), 0));
    const body = [paste, picker, h('div', { class: 'share-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => check(paste.value) }, 'Check'),
      h('button', { class: 'btn', type: 'button', onclick: () => picker.click() }, 'Open a file…'),
      shareUi.input ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { shareUi.input = ''; shareUi.preview = null; shareUi.result = null; render(); } }, 'Clear') : null)];
    const p = shareUi.preview;
    if (shareUi.result) {
      const r = shareUi.result;
      body.push(callout('', 'check', h('div', { class: 'title', text: `Imported ${r.applied} change${r.applied === 1 ? '' : 's'}.` }),
        r.failed.length ? h('div', { class: 'muted small', text: `Not changed: ${r.failed.join('; ')}` }) : null));
    } else if (p) {
      const parts = Object.values(p.parts).filter((x) => x.changes.length);
      const from = [p.name ? `"${p.name}"` : 'These settings', p.snully ? `from Snully ${p.snully}` : '', p.createdAt ? `made ${p.createdAt}` : ''].filter(Boolean).join(', ');
      body.push(h('div', { class: 'share-preview' },
        h('div', { class: 'title', text: parts.length ? `${from}: ${p.total} change${p.total === 1 ? '' : 's'} to your settings` : `${from} are the same as yours. Nothing to change.` }),
        ...parts.map((part) => {
          const on = !shareUi.off.has(part.id);
          const list = h('details', { class: 'share-changes' }, h('summary', { text: `${part.changes.length} change${part.changes.length === 1 ? '' : 's'}` }),
            h('ul', {}, part.changes.map((c) => h('li', {}, h('span', { text: c.label }), h('span', { class: 'muted mono', text: ` ${c.from} → ${c.to}` })))));
          return h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: part.label }), h('div', { class: 'desc', text: part.desc }), list),
            switchEl(on, (v) => { if (v) shareUi.off.delete(part.id); else shareUi.off.add(part.id); importBtn.disabled = !parts.some((x) => !shareUi.off.has(x.id)); }, part.label));
        }),
        p.skipped.length ? h('details', { class: 'share-changes' }, h('summary', { class: 'muted', text: `${p.skipped.length} left out` }), h('ul', {}, p.skipped.map((x) => h('li', { class: 'muted', text: x })))) : null));
      const importBtn = h('button', { class: 'btn primary', type: 'button', disabled: parts.length ? null : '', onclick: async () => {
        const chosen = parts.map((x) => x.id).filter((id) => !shareUi.off.has(id));
        const r = await run(() => api('POST', 'share/import', { input: shareUi.input, parts: chosen }));
        if (!r) return;
        shareUi.result = r; shareUi.preview = null;
        store.config = await api('GET', 'config'); store.plugins = await api('GET', 'plugins');
        toast(`Imported ${r.applied} change${r.applied === 1 ? '' : 's'}`);
        render();
      } }, 'Import');
      if (parts.length) body.push(h('div', { class: 'share-actions' }, importBtn, h('span', { class: 'muted small', text: 'Your current settings are saved first, so you can undo this.' })));
    }
    view.append(card(titleWithIcon('plus', "Use someone's settings"), 'You see every change before anything is saved, and pick which parts to take.', ...body));

    if (mine.canUndo) {
      view.append(card(null, null, h('div', { class: 'setting' }, h('div', { class: 'info' }, h('div', { class: 'title', text: 'Undo the last import' }),
        h('div', { class: 'desc', text: 'Puts back the settings you had before you imported.' })),
        h('button', { class: 'btn', type: 'button', onclick: async () => {
          const r = await run(() => api('POST', 'share/undo'), 'Your previous settings are back');
          if (!r) return;
          shareUi.result = null;
          store.config = await api('GET', 'config'); store.plugins = await api('GET', 'plugins');
          render();
        } }, 'Undo import'))));
    }
  }

  function pagePerformance(view) {
    const c = store.config;
    const set = (key, value) => run(async () => { store.config = await api('PATCH', 'config', { key, value }); }, 'Saved');
    const st = store.state;
    view.append(h('div', { class: 'grid cols-3' },
      statCard('cpu', 'Memory', `${st.memoryMb} MB`, 'resident set size'),
      statCard('activity', 'Packets rewritten', st.session.stats ? fmtNum(st.session.stats.modified) : '—', st.session.stats ? `of ${fmtNum(st.session.stats.packetsIn)} received` : ''),
      statCard('chart', 'Cached players', fmtNum(st.api.cached), `${fmtNum(st.api.cacheHits)} cache hits`)));
    view.append(card('Hypixel API', 'Your key allows a limited number of requests. Caching keeps Snully well under it.',
      settingRow('Cache player data for (minutes)', 'Stats rarely change during a session.', numberInput(c.hypixel.cacheMinutes, { min: 1, max: 240 }, (v) => set('hypixel.cacheMinutes', v))),
      settingRow('Parallel lookups', 'How many players are looked up at once.', numberInput(c.hypixel.maxConcurrent, { min: 1, max: 8 }, (v) => set('hypixel.maxConcurrent', v)))));
    view.append(card('Tab list', null,
      settingRow('Batch name updates (ms)', 'Changes to tab names are combined into one update per window.', numberInput(c.performance.tabRefreshMs, { min: 50, max: 2000, step: 10 }, (v) => set('performance.tabRefreshMs', v)))));
    view.append(card('Logging', null, settingRow('Log level', 'Debug is useful when reporting a problem.', seg(['error', 'warn', 'info', 'debug'], c.logging.level, (v) => set('logging.level', v)))));
  }

  async function pageLogs(view, actions) {
    actions.append(h('button', { class: 'btn', type: 'button', onclick: () => render() }, icon('refresh', 'sm'), 'Refresh'));
    const box = h('div', { class: 'card log-box selectable' });
    view.append(box);
    const r = await run(() => api('GET', 'logs'));
    if (!r) return;
    if (!r.entries.length) box.append(emptyState('logs', 'No log entries yet.'));
    for (const e of r.entries.slice().reverse()) {
      box.append(h('div', { class: 'log-line' }, h('span', { class: 'dim', text: `${new Date(e.time).toLocaleTimeString()} ` }), h('span', { class: `lvl-${e.level}`, text: e.level.toUpperCase().padEnd(5) }), h('span', { class: 'dim', text: ` [${e.scope}] ` }), h('span', { text: e.msg })));
    }
  }

  function pageAbout(view) {
    const s = store.state;
    view.append(h('div', { class: 'card hero' }, h('div', { class: 'hero-row' }, h('img', { src: '/icon.svg', alt: '', class: 'head lg' }),
      h('div', { class: 'who' }, h('div', { class: 'eyebrow', text: `Version ${s.version}` }), h('div', { class: 'big', text: 'Snully' }), h('div', { class: 'where', text: 'A lightweight Minecraft 1.8.9 proxy for Hypixel.' })))));
    view.append(card(null, null,
      h('dl', { class: 'kv' },
        h('dt', { text: 'Join address' }), h('dd', {}, copyAddress(s.proxy.address)),
        h('dt', { text: 'Uptime' }), h('dd', { text: fmtDuration(s.uptime) }),
        h('dt', { text: 'Data folder' }), h('dd', { class: 'mono', text: '~/.snully (or SNULLY_HOME)' }),
        h('dt', { text: 'Modules' }), h('dd', { text: `${store.plugins.filter((p) => p.enabled).length} of ${store.plugins.length} on` }),
        h('dt', { text: 'In game' }), h('dd', { class: 'mono', text: '/snully help · /snully gui · /snully config' }))));
    view.append(card(titleWithIcon('shield', 'Fair play'), null, h('p', { class: 'muted', style: { margin: 0 }, text: 'Snully only shows information. It never moves, attacks, clicks or uses items for you, does not change combat or movement packets, and does not let modules do so. Behaviour alerts and tags are observations and reports — never proof that someone cheats.' })));
  }

  // ───────────── render ─────────────
  async function render() {
    clearTimeout(pollTimer);
    renderNav();
    const view = document.getElementById('view');
    const actions = document.getElementById('page-actions');
    const focused = view.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
    if (focused && pollRender) { pollRender = false; schedulePoll(); return; } // don't wipe what the user is typing
    pollRender = false;
    const scroll = document.querySelector('.main').scrollTop;
    const page = document.querySelector('.page');
    if (page && lastRendered !== route) { page.classList.remove('enter'); void page.offsetWidth; page.classList.add('enter'); clearTimeout(enterTimer); enterTimer = setTimeout(() => page.classList.remove('enter'), 1100); }
    lastRendered = route;
    view.replaceChildren();
    actions.replaceChildren();
    const [top, ...restParts] = route.split('/');
    const rest = restParts.join('/');
    let title = PAGES[top] ? PAGES[top].title : '';
    let sub = PAGES[top] && PAGES[top].sub ? PAGES[top].sub : '';
    let crumb = '';
    if (top === 'settings' && rest) {
      const plugin = rest.startsWith('plugin/');
      const sp = SUBPAGES[rest] || (plugin ? { title: (store.plugins.find((x) => x.name === rest.slice(7)) || {}).displayName || 'Module', group: 'Modules' } : null);
      title = sp ? sp.title : 'Settings';
      sub = sp && sp.sub ? sp.sub : '';
      crumb = sp && sp.group ? sp.group : 'Settings';
      if (plugin) actions.append(h('button', { class: 'btn small ghost back', type: 'button', onclick: () => navigate('settings/plugins') }, '← All modules'));
    }
    document.getElementById('page-title').textContent = title;
    document.getElementById('page-crumb').textContent = crumb;
    document.querySelector('.page-head').classList.toggle('hidden', top === 'home');
    document.getElementById('page-sub').textContent = sub;
    document.title = title ? `${title} · Snully` : 'Snully';
    if (top === 'home') pageDashboard(view, actions);
    else if (top === 'players') pagePlayers(view, actions);
    else if (top === 'settings' && !rest) pageSettings(view, actions);
    else if (rest === 'tags') pageTags(view, actions);
    else if (rest === 'general') pageGeneral(view);
    else if (rest === 'plugins') pagePlugins(view, actions);
    else if (rest.startsWith('plugin/')) pagePlugin(view, actions, rest.slice(7));
    else if (rest === 'notifications') pageNotifications(view);
    else if (rest === 'shortcuts') pageShortcuts(view);
    else if (rest === 'share') await pageShare(view);
    else if (rest === 'hud') await pageHudSettings(view);
    else if (rest === 'appearance') pageAppearance(view);
    else if (rest === 'performance') pagePerformance(view);
    else if (rest === 'logs') await pageLogs(view, actions);
    else if (rest === 'about') pageAbout(view);
    else return navigate('home');
    document.querySelector('.main').scrollTop = scroll;
    schedulePoll();
  }

  let pollRender = false;
  let lastRendered = null;
  let enterTimer = null;
  let lastFp = null;
  function schedulePoll() {
    clearTimeout(pollTimer);
    const live = ['home', 'players', 'settings/performance', 'settings/tags'].includes(route) || route.startsWith('settings/plugin/');
    pollTimer = setTimeout(async () => {
      try {
        const [state, plugins, lobby] = await Promise.all([api('GET', 'state'), api('GET', 'plugins'), api('GET', 'lobby')]);
        store.state = state; store.plugins = plugins; store.lobby = lobby;
        // Home and Players only redraw when something you can see changed, so hovers and tooltips stay put.
        const fp = route === 'home' || route === 'players'
          ? JSON.stringify([lobby, { ...state.session, stats: null }, state.notifications, state.api.status, state.auth, state.proxy, plugins.map((x) => [x.name, x.enabled, x.config])])
          : null;
        if (live && (!fp || fp !== lastFp)) { lastFp = fp; pollRender = true; render(); } else { renderNav(); schedulePoll(); }
      } catch (err) {
        if (err.status === 401) return gate('This window is from an earlier Snully session. Close it and type /snully config in game.');
        offline();
      }
    }, route === 'players' ? 2000 : 3000);
  }

  function offline() {
    const foot = document.getElementById('conn-pill');
    foot.replaceChildren(h('span', { class: 'status bad' }, h('span', { class: 'sdot' }), h('span', { text: 'Snully stopped' })));
    snullyGone(async () => { try { await api('GET', 'state'); misses = 0; render(); } catch { offline(); } });
  }

  function gate(message) {
    document.querySelector('.shell').replaceChildren(h('div', { class: 'gate' },
      h('img', { src: '/icon.svg', alt: '' }), h('h1', { text: 'Snully' }), h('p', { class: 'muted', text: message })));
  }

  // ───────────── overlay (/snully overlay) ─────────────
  // A compact, always-on-top player table: nothing but who is in your game.
  // See-through slider (Windows). Kept across re-renders so dragging isn't interrupted.
  let opacityEl = null;
  function opacityControl() {
    if (opacityEl) return opacityEl;
    const input = h('input', { type: 'range', min: '30', max: '100', step: '5', value: String(Math.round((store.overlayOpacity ?? 0.85) * 100)), title: 'Opacity' });
    const val = h('span', { class: 'ov-op-v', text: `${input.value}%` });
    let t = null;
    input.addEventListener('input', () => {
      val.textContent = `${input.value}%`;
      clearTimeout(t);
      t = setTimeout(() => api('POST', 'window/opacity', { value: Number(input.value) / 100 }).catch(() => {}), 120);
    });
    opacityEl = h('label', { class: 'ov-op', title: 'How see-through the overlay is' }, icon('eye', 'sm'), input, val);
    return opacityEl;
  }

  function renderOverlay() {
    const lobby = store.lobby;
    const root = document.getElementById('overlay');
    const l = lobby && lobby.locraw;
    const players = lobby ? lobby.players : [];
    const inGame = l && l.mode && l.mode !== 'lobby';
    const hot = players.some(isHot);
    root.replaceChildren(
      h('div', { class: `ov-head${hot ? ' alarm' : ''}` },
        h('img', { src: '/icon.svg', alt: '', class: 'ov-mark' }),
        h('div', { class: 'grow' },
          h('div', { class: 'ov-title', text: players.length ? finding(lobby) : 'Snully' }),
          h('div', { class: 'ov-sub', text: inGame ? prettyLoc(l) : `${players.length} players · lobby` })),
        opacityControl()),
      lineup(players, { compact: true }) || h('div', { class: 'ov-empty' }, h('div', { class: 'ov-radar' }, icon('users')), h('div', { text: 'Waiting for players' }), h('div', { class: 'dim', text: 'Join a game through Snully.' })));
  }

  function bootOverlay() {
    document.title = 'Snully Overlay';
    document.body.classList.add('overlay-mode');
    document.querySelector('.shell').replaceWith(h('div', { id: 'overlay', class: 'overlay-root' }));
    api('GET', 'state').then((st) => { store.overlayOpacity = st.overlay && st.overlay.opacity; if (opacityEl) { opacityEl = null; renderOverlay(); } }).catch(() => {});
    const tick = async () => {
      try { store.lobby = await api('GET', 'lobby'); misses = 0; renderOverlay(); setTimeout(tick, 1500); }
      catch (err) {
        if (err.status === 401) return gate('This overlay is from an earlier Snully session. Type /overlay in game.');
        snullyGone(tick);
      }
    };
    tick();
  }

  /** First screen of Snully.exe: run inside Minecraft (Internal) or beside it (External). */
  async function showLauncher() {
    document.title = 'Snully';
    document.body.classList.add('launcher-mode');
    let inject = { java: null };
    try { inject = await api('GET', 'inject'); } catch { /* shown as unknown */ }
    const remember = h('input', { type: 'checkbox', id: 'remember' });
    const buttons = [];
    const pick = async (mode) => {
      for (const b of buttons) b.disabled = true;
      try {
        await api('POST', 'mode', { mode, remember: remember.checked });
      } catch (err) {
        for (const b of buttons) b.disabled = false;
        return toast(err.message, 'error');
      }
      if (mode === 'internal') {
        root.replaceChildren(h('div', { class: 'ln-done' },
          h('img', { src: '/icon.svg', alt: '', class: 'ln-mark' }),
          h('h1', { text: 'Snully is running inside Minecraft' }),
          h('p', { class: 'muted', text: 'Start Minecraft 1.8.9 and Snully loads into it. Press Right Shift in game for the menu. This window closes now.' })));
        return;
      }
      root.remove();
      document.body.classList.remove('launcher-mode');
      navigate('home');
    };
    const javaName = inject.java ? inject.java.split(/[\\/]/).filter(Boolean).pop() : null;
    const option = (mode, name, badge, lede, points, foot, cta) => {
      const btn = h('button', { class: `btn ${mode === 'internal' ? 'primary' : ''} ln-go`, type: 'button', onclick: () => pick(mode) }, cta);
      buttons.push(btn);
      return h('section', { class: `ln-opt ${mode}` },
        h('div', { class: 'ln-top' }, h('h2', { text: name }), h('span', { class: 'ln-badge', text: badge })),
        h('p', { class: 'ln-lede', text: lede }),
        h('ul', { class: 'ln-points' }, points.map((t) => h('li', { text: t }))),
        h('div', { class: 'ln-foot' }, foot),
        btn);
    };
    const root = h('div', { class: 'launcher' },
      h('header', { class: 'ln-head' },
        h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '', class: 'brand-mark' }), h('span', { class: 'brand-name', text: 'Snully' })),
        h('h1', { text: 'How should Snully run?' }),
        h('p', { class: 'muted', text: 'Both use the same proxy, stats and tags. You can switch later in Settings.' })),
      h('div', { class: 'ln-grid' },
        option('internal', 'Internal', 'Experimental',
          'Snully loads into Minecraft 1.8.9 and draws inside the game.',
          ['The lobby lineup as an in-game HUD', 'Real tag icons in tab and chat', 'No extra windows. Right Shift opens the menu'],
          [h('p', { text: 'Vanilla, Forge and Lunar 1.8.9. For Lunar, Snully adds itself to Lunar\u2019s JVM arguments; restart Lunar once.' }),
            h('p', { class: javaName ? '' : 'warn-text', text: javaName ? `Java: ${javaName}` : 'Lunar works as it is. Vanilla and Forge also need a Java JDK 11 or newer (none found).' }),
            h('p', { class: 'dim', text: 'Loading code into a game client can break that client’s rules. Use at your own risk.' })],
          'Start Internal'),
        option('external', 'External', 'Safe',
          'The Snully window and see-through overlay, beside the game.',
          ['Works with any client', 'Nothing is loaded into the game', 'Lineup, lookups and every setting'],
          [h('p', { text: 'Exactly how Snully has always worked.' })],
          'Start External')),
      h('label', { class: 'ln-remember', for: 'remember' }, remember, h('span', { text: 'Remember my choice' })));
    document.body.append(root);
  }

  async function boot() {
    if (!token) return gate('Open Snully from the Snully program, or type /snully config in game.');
    if (isOverlay) return bootOverlay();
    try {
      [store.state, store.config, store.plugins, store.lobby] = await Promise.all([api('GET', 'state'), api('GET', 'config'), api('GET', 'plugins'), api('GET', 'lobby')]);
    } catch (err) {
      return gate(err.status === 401 ? 'This window is from an earlier Snully session. Close it and type /snully config in game.' : `Snully is not reachable (${err.message}). Is it running?`);
    }
    applyLook();
    if (route === 'launcher') { route = 'home'; history.replaceState(null, '', '#/home'); showLauncher(); }
    render();
  }

  window.addEventListener('hashchange', () => {
    const r = location.hash.startsWith('#/') ? location.hash.slice(2) : null;
    if (r && r !== route && store.state) { route = r; render(); }
  });

  boot();
})();
