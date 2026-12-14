'use strict';
// Emotes — type :shrug: and send ¯\_(ツ)_/¯ (the emotes Hypixel gives MVP++ players, plus a few
// kaomoji). Only your own messages are changed, before they leave your game. Whether Hypixel
// lets every rank send these characters is up to Hypixel; if a symbol gets removed, use a
// different emote.

const EMOTES = {
  '<3': '❤',
  ':star:': '✮',
  ':yes:': '✔',
  ':no:': '✖',
  ':java:': '☕',
  ':arrow:': '➜',
  ':shrug:': '¯\\_(ツ)_/¯',
  ':tableflip:': '(╯°□°）╯︵ ┻━┻',
  ':totem:': '☉_☉',
  ':typing:': '✎...',
  ':maths:': '√(π+x)=L',
  ':snail:': "@'-'",
  ':thinking:': '(0.o?)',
  ':gimme:': '༼つ◕_◕༽つ',
  ':wizard:': "('-')⊃━☆ﾟ.*･｡ﾟ",
  ':pvp:': '⚔',
  ':peace:': '✌',
  ':puffer:': "<('O')>",
  ':dog:': '(ᵔᴥᵔ)',
  ':cat:': '= ＾● ⋏ ●＾ =',
  ':cute:': '(✿◠‿◠)',
  ':yey:': 'ヽ (◕◡◕) ﾉ',
  ':snow:': '☃',
  ':dj:': 'ヽ(⌐■_■)ノ♬',
  ':sloth:': '(・⊝・)',
  ':lenny:': '( ͡° ͜ʖ ͡°)',
  ':flex:': 'ᕙ(⇀‸↼‶)ᕗ',
  ':sad:': '(╥﹏╥)',
};

// Chat commands whose text is a message to other players.
const CHAT_COMMANDS = /^\/(pc|ac|gc|oc|shout|msg|w|tell|r|reply|party chat|p chat|g chat|guild chat)\s/i;

module.exports = {
  meta: {
    name: 'emotes',
    displayName: 'Emotes',
    version: '1.0.0',
    author: 'Snully',
    description: 'Type :shrug:, :tableflip:, <3 and more in chat; Snully sends the symbols. /emotes lists them.',
    snully: '>=1.0.0',
    permissions: ['packets.modify', 'chat.server'],
  },

  config: [
    {
      title: 'Emotes',
      settings: [
        { key: 'enabled', type: 'toggle', label: 'Replace emote codes in my messages', default: true },
        { key: 'commands', type: 'toggle', label: 'Also in /pc, /gc, /msg and similar', default: true },
      ],
    },
  ],

  setup(api) {
    const { THEME, ChatBuilder, LINE, heading } = api.text;
    const cfg = (k) => api.config.get(k);
    const keys = Object.keys(EMOTES).sort((a, b) => b.length - a.length);
    const re = new RegExp(keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');

    function replace(text) {
      return text.replace(re, (m) => EMOTES[m.toLowerCase()] ?? m);
    }

    api.intercept('chat', (packet) => {
      if (!cfg('enabled')) return;
      const msg = packet.data.message;
      if (msg.startsWith('/') && !(cfg('commands') && CHAT_COMMANDS.test(msg))) return;
      const next = replace(msg);
      if (next !== msg && next.length <= 100) packet.setMessage(next);
    }, { direction: 'client' });

    api.commands.register({
      name: 'emotes', root: true, description: 'List the emotes you can type',
      handler(ctx) {
        const chat = new ChatBuilder().text(heading(`Emotes ${THEME.dim}(click one to type it)`)).newline();
        for (const [code, out] of Object.entries(EMOTES)) {
          chat.text(`  ${THEME.accent}${code} ${THEME.dim}→ ${THEME.text}${out}`, { suggest: code, hover: `${THEME.muted}Type ${code}` }).newline();
        }
        ctx.chat(chat.text(LINE).toJSON());
      },
    });
    api.commands.quick('emotes', 'emotes', { root: true });

    return { replace };
  },
};
