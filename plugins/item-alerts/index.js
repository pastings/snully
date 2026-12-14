'use strict';
// Item Alerts — BedWars: tells you when an enemy is seen with a notable item or armor
// (from the equipment Hypixel sends for players near you), and when one turns invisible.

// 1.8 item ids. Slot 0 = held item, slot 2 = leggings (BedWars armor upgrades change leggings and boots).
const ITEMS = {
  'diamond-sword': { ids: [276], slot: 0, label: 'Diamond Sword', color: '§b' },
  'iron-sword': { ids: [267], slot: 0, label: 'Iron Sword', color: '§f' },
  bow: { ids: [261], slot: 0, label: 'Bow', color: '§6' },
  pearl: { ids: [368], slot: 0, label: 'Ender Pearl', color: '§3' },
  fireball: { ids: [385], slot: 0, label: 'Fireball', color: '§6' },
  tnt: { ids: [46], slot: 0, label: 'TNT', color: '§c' },
  'kb-stick': { ids: [280], slot: 0, label: 'Knockback Stick', color: '§e' },
  obsidian: { ids: [49], slot: 0, label: 'Obsidian', color: '§5' },
  'diamond-armor': { ids: [312], slot: 2, label: 'Diamond Armor', color: '§b' },
  'iron-armor': { ids: [308], slot: 2, label: 'Iron Armor', color: '§f' },
  'chain-armor': { ids: [304], slot: 2, label: 'Chainmail Armor', color: '§7' },
};

module.exports = {
  meta: {
    name: 'item-alerts',
    displayName: 'Item Alerts',
    version: '1.0.0',
    author: 'Snully',
    description: 'BedWars: alerts when an enemy has a notable item or armor, or turns invisible.',
    snully: '>=1.0.0',
    permissions: [],
    optionalDependencies: { bedwars: '>=1.0.0', party: '>=1.0.0' },
  },

  config: [
    {
      title: 'Alerts',
      description: 'Only for players on other teams, once per player and item each game.',
      settings: [
        {
          key: 'items', type: 'multiselect', label: 'Items',
          default: ['diamond-sword', 'bow', 'pearl', 'fireball', 'tnt', 'kb-stick', 'obsidian', 'diamond-armor', 'iron-armor'],
          options: Object.entries(ITEMS).map(([value, i]) => ({ value, label: i.label })),
        },
        { key: 'invisibility', type: 'toggle', label: 'Enemy turns invisible', default: true },
      ],
    },
  ],

  setup(api) {
    const seen = new Set();
    const invisible = new Map(); // entityId -> bool
    let alerts = 0;

    function inGame() {
      const game = api.plugins.get('bedwars');
      if (game) return game.state().phase === 'game';
      const loc = api.session.locraw();
      return !!(loc && loc.gametype === 'BEDWARS' && loc.mode);
    }

    /** Your own party isn't a threat: no warnings about its members (Party module setting). */
    const inMyParty = (name) => { const pt = api.plugins.get('party'); return !!(pt && pt.ignores && pt.ignores(name)); };

    function isEnemy(name) {
      const me = api.session.info().username;
      if (!name || name === me || inMyParty(name)) return false;
      const mine = api.players.team(me);
      const theirs = api.players.team(name);
      if (!mine || !theirs) return true;
      return mine.name !== theirs.name;
    }

    function shown(name) { return api.players.formattedName(name) || name; }

    function alert(key, message) {
      if (seen.has(key)) return;
      seen.add(key);
      alerts++;
      api.notify({ category: 'items', message });
    }

    api.on('entity:equipment', ({ entity, slot, item }) => {
      if (!inGame() || !item || !(item.blockId > 0) || !isEnemy(entity.name)) return;
      const wanted = api.config.get('items') || [];
      for (const key of wanted) {
        const def = ITEMS[key];
        if (!def || def.slot !== slot || !def.ids.includes(item.blockId)) continue;
        alert(`${entity.uuid}:${key}`, `§r${shown(entity.name)} §7has ${def.color}${def.label}`);
      }
    });

    api.on('entity:metadata', ({ entity }) => {
      if (!api.config.get('invisibility') || !inGame() || !isEnemy(entity.name)) return;
      const now = !!(entity.flags & 0x20); // 1.8 entity flag 0x20 = invisible
      const before = invisible.get(entity.entityId) || false;
      invisible.set(entity.entityId, now);
      if (now && !before) {
        seen.delete(`${entity.uuid}:invis`);
        alert(`${entity.uuid}:invis`, `§r${shown(entity.name)} §7is §finvisible`);
      }
    });

    api.on('entity:remove', (e) => invisible.delete(e.entityId));
    api.on('world:change', () => { seen.clear(); invisible.clear(); });

    api.ui.status(() => [{ label: 'Alerts this session', value: alerts }]);
    return {};
  },
};
