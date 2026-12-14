'use strict';
// Utilities — small everyday commands: /status, /whoami, /calc, /coinflip, /fakechat.
// Each also works as /snully <command>.

/** Evaluate + - * / % ^ and parentheses on numbers. No eval(), no variables. */
function calculate(expr) {
  const src = String(expr).replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  if (!src || src.length > 200 || !/^[\d.+\-*/%^()]+$/.test(src)) throw new Error('Only numbers and + - * / % ^ ( ) are allowed.');
  let i = 0;
  const peek = () => src[i];
  const take = () => src[i++];
  function number() {
    const m = /^\d*\.?\d+(?:e[+-]?\d+)?|^\d+\.?/.exec(src.slice(i));
    if (!m) throw new Error(`Unexpected "${peek() ?? 'end'}".`);
    i += m[0].length;
    return Number(m[0]);
  }
  function atom() {
    if (peek() === '(') { take(); const v = sum(); if (take() !== ')') throw new Error('Missing ")".'); return v; }
    if (peek() === '-') { take(); return -atom(); }
    if (peek() === '+') { take(); return atom(); }
    return number();
  }
  function power() { const b = atom(); if (peek() === '^') { take(); return b ** power(); } return b; }
  function product() {
    let v = power();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = take(); const r = power();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  }
  function sum() {
    let v = product();
    while (peek() === '+' || peek() === '-') { const op = take(); const r = product(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  const v = sum();
  if (i !== src.length) throw new Error(`Unexpected "${peek()}".`);
  if (!Number.isFinite(v)) throw new Error('The result is not a finite number.');
  return v;
}

module.exports = {
  meta: {
    name: 'utilities',
    displayName: 'Utilities',
    version: '1.0.0',
    author: 'Snully',
    description: 'Everyday commands: /status <player>, /whoami, /calc, /coinflip and /fakechat (shown only to you).',
    snully: '>=1.0.0',
    permissions: ['hypixel.api'],
  },

  config: [],

  setup(api) {
    const { THEME } = api.text;

    api.commands.register({
      name: 'status', root: true, usage: '<player>', description: 'Is a player online, and in which game',
      async handler(ctx) {
        const q = ctx.argv[0];
        if (!q) return ctx.error('Usage: /status <player>');
        const prof = await api.mojang.lookup(q);
        if (!prof) return ctx.error(`No Minecraft account is named "${q}".`);
        let s;
        try { s = await api.hypixel.onlineStatus(prof.uuid); } catch (err) { return ctx.error(err.userMessage || err.message); }
        if (!s.online) return ctx.reply(`${THEME.text}${prof.name} ${THEME.dim}· ${THEME.bad}offline ${THEME.dim}(or hiding their status)`);
        const where = [s.gameType, s.mode, s.map].filter(Boolean).map((x) => String(x).replace(/_/g, ' ').toLowerCase()).join(' · ');
        ctx.reply(`${THEME.text}${prof.name} ${THEME.dim}· ${THEME.good}online${where ? ` ${THEME.dim}· ${THEME.muted}${where}` : ''}`);
      },
    });
    api.commands.quick('status', 'status', { root: true });

    api.commands.register({
      name: 'whoami', root: true, description: 'Your account, server and Snully version',
      handler(ctx) {
        const i = api.session.info();
        const loc = api.session.locraw();
        // The UUID is long, so it lives on hover (click to copy it into chat) instead of wrapping the line.
        ctx.chat(ctx.builder().text(api.text.PREFIX)
          .text(`${THEME.text}${i.username}`, { hover: `${THEME.muted}UUID ${THEME.text}${i.uuid}\n${THEME.dim}Click to put it in chat`, suggest: i.uuid })
          .text(` ${THEME.dim}· ${THEME.muted}${i.target.host}${loc && loc.server ? ` ${THEME.dim}· ${THEME.muted}${loc.server}` : ''} ${THEME.dim}· ${THEME.muted}Snully ${api.snullyVersion}`).toJSON());
      },
    });
    api.commands.quick('whoami', 'whoami', { root: true });

    api.commands.register({
      name: 'calc', root: true, usage: '<expression>', description: 'Calculate, e.g. /calc 64*3+12',
      handler(ctx) {
        try {
          const v = calculate(ctx.argv.join(' '));
          ctx.reply(`${THEME.muted}${ctx.argv.join(' ')} ${THEME.dim}= ${THEME.accent}${Number.isInteger(v) ? v.toLocaleString('en-US') : Number(v.toPrecision(12)).toString()}`);
        } catch (err) { ctx.error(err.message); }
      },
    });
    api.commands.quick('calc', 'calc', { root: true });

    api.commands.register({
      name: 'coinflip', root: true, aliases: ['cf'], description: 'Heads or tails',
      handler(ctx) { ctx.reply(`${THEME.muted}The coin lands on ${THEME.accent}§l${Math.random() < 0.5 ? 'Heads' : 'Tails'}`); },
    });
    api.commands.quick('coinflip', 'coinflip', { root: true });

    api.commands.register({
      name: 'fakechat', root: true, usage: '<text>', description: 'Show a chat line only you can see (& colour codes)',
      handler(ctx) {
        const text = ctx.argv.join(' ');
        if (!text) return ctx.error('Usage: /fakechat <text>');
        api.chat(text.replace(/&([0-9a-fk-or])/gi, '§$1'));
      },
    });
    api.commands.quick('fakechat', 'fakechat', { root: true });

    return { calculate };
  },
};
