'use strict';
const { componentToLegacy, parseComponent, strip } = require('../core/text');

/**
 * Passive model of what the client currently knows, built from packets Hypixel sends.
 * Emits high-level events on the shared bus so plugins never parse raw packets for common needs.
 *
 * Events: world:change, player:join, player:leave, player:update, team:update, chat,
 *         entity:spawn, entity:move, entity:remove, entity:metadata, entity:animation,
 *         entity:equipment, block:change, self:move, self:held, self:use-item, self:slot
 */
class WorldState {
  constructor(bus) {
    this.bus = bus;
    this.reset();
  }

  reset() {
    this.self = { entityId: null, uuid: null, name: null, dimension: 0, gameMode: 0, x: 0, y: 0, z: 0, heldSlot: 0, inventory: new Array(45).fill(null) };
    /** uuid -> { uuid, name, properties, gamemode, ping, displayName } */
    this.tab = new Map();
    /** team name -> { name, prefix, suffix, color, players:Set<string> } */
    this.teams = new Map();
    /** player name -> team name */
    this.playerTeam = new Map();
    /** entityId -> tracked player entity */
    this.entities = new Map();
    this.worldId = 0;
  }

  /** Called with the Join Game packet; a new world starts and teams/entities are gone. */
  onJoinGame(packet, profile) {
    this.self.entityId = packet.entityId;
    this.self.dimension = packet.dimension;
    this.self.gameMode = packet.gameMode;
    if (profile) { this.self.uuid = profile.uuid; this.self.name = profile.name; }
    this.teams.clear();
    this.playerTeam.clear();
    this.entities.clear();
    this.worldId++;
    this.bus.emit('world:change', { reason: 'join', dimension: packet.dimension, worldId: this.worldId });
  }

  /** Observe a server→client packet (called before hooks may change it). */
  observeServer(name, d) {
    switch (name) {
      case 'respawn': {
        const changed = d.dimension !== this.self.dimension;
        this.self.dimension = d.dimension;
        this.self.gameMode = d.gamemode;
        this.entities.clear();
        if (changed) {
          // The 1.8 client builds a new world (and scoreboard) only when the dimension changes.
          this.teams.clear();
          this.playerTeam.clear();
        }
        this.worldId++;
        this.bus.emit('world:change', { reason: 'respawn', dimension: d.dimension, worldId: this.worldId });
        break;
      }
      case 'player_info': return this._playerInfo(d);
      case 'scoreboard_team': return this._team(d);
      case 'chat': {
        const component = parseComponent(d.message);
        const legacy = component ? componentToLegacy(component) : String(d.message);
        this.bus.emit('chat', { position: d.position, component, legacy, text: strip(legacy) });
        break;
      }
      case 'named_entity_spawn': {
        const e = {
          entityId: d.entityId, uuid: d.playerUUID,
          x: d.x / 32, y: d.y / 32, z: d.z / 32, yaw: d.yaw, pitch: d.pitch, onGround: true,
          flags: 0, heldItem: d.currentItem > 0 ? { blockId: d.currentItem } : null,
          spawnedAt: Date.now(),
        };
        for (const m of d.metadata || []) if (m.key === 0 && (m.type === 0 || m.type === 'byte')) e.flags = m.value;
        const info = this.tab.get(d.playerUUID);
        e.name = info ? info.name : null;
        this.entities.set(d.entityId, e);
        this.bus.emit('entity:spawn', e);
        break;
      }
      case 'rel_entity_move':
      case 'entity_move_look':
      case 'entity_look':
      case 'entity_teleport': {
        const e = this.entities.get(d.entityId);
        if (!e) return;
        const prev = { x: e.x, y: e.y, z: e.z };
        if (name === 'entity_teleport') { e.x = d.x / 32; e.y = d.y / 32; e.z = d.z / 32; }
        else if (name !== 'entity_look') { e.x += d.dX / 32; e.y += d.dY / 32; e.z += d.dZ / 32; }
        if (d.yaw !== undefined) { e.yaw = d.yaw; e.pitch = d.pitch; }
        e.onGround = d.onGround;
        this.bus.emit('entity:move', { entity: e, prev, teleport: name === 'entity_teleport', time: Date.now() });
        break;
      }
      case 'entity_metadata': {
        const e = this.entities.get(d.entityId);
        if (!e) return;
        for (const m of d.metadata) {
          // 1.8 metadata type 0 = byte. Index 0 flags: bit 4 = eating/drinking/blocking.
          if (m.key === 0 && (m.type === 0 || m.type === 'byte')) e.flags = m.value;
        }
        this.bus.emit('entity:metadata', { entity: e, metadata: d.metadata });
        break;
      }
      case 'entity_equipment': {
        const e = this.entities.get(d.entityId);
        if (!e) return;
        if (d.slot === 0) e.heldItem = d.item && d.item.blockId > 0 ? d.item : null;
        this.bus.emit('entity:equipment', { entity: e, slot: d.slot, item: d.item });
        break;
      }
      case 'animation': {
        const e = this.entities.get(d.entityId);
        if (e) this.bus.emit('entity:animation', { entity: e, animation: d.animation, time: Date.now() });
        break;
      }
      case 'entity_destroy':
        for (const id of d.entityIds) {
          const e = this.entities.get(id);
          if (e) { this.entities.delete(id); this.bus.emit('entity:remove', e); }
        }
        break;
      case 'block_change':
        this.bus.emit('block:change', { x: d.location.x, y: d.location.y, z: d.location.z, type: d.type, time: Date.now() });
        break;
      case 'position': {
        // Server teleport of the local player. flags bit set = relative.
        const s = this.self;
        s.x = d.flags & 0x01 ? s.x + d.x : d.x;
        s.y = d.flags & 0x02 ? s.y + d.y : d.y;
        s.z = d.flags & 0x04 ? s.z + d.z : d.z;
        this.bus.emit('self:move', { x: s.x, y: s.y, z: s.z, teleport: true });
        break;
      }
      case 'held_item_slot':
        this.self.heldSlot = d.slot;
        break;
      case 'set_slot':
        if (d.windowId === 0 && d.slot >= 0 && d.slot < 45) {
          const before = this.self.inventory[d.slot];
          this.self.inventory[d.slot] = d.item && d.item.blockId > 0 ? d.item : null;
          this.bus.emit('self:slot', { slot: d.slot, before, item: this.self.inventory[d.slot] });
        }
        break;
      case 'window_items':
        if (d.windowId === 0) {
          d.items.forEach((it, i) => { if (i < 45) this.self.inventory[i] = it && it.blockId > 0 ? it : null; });
        }
        break;
      default:
    }
  }

  /** Observe a client→server packet (only position / held item / item use are of interest). */
  observeClient(name, d) {
    switch (name) {
      case 'position':
      case 'position_look': {
        const s = this.self;
        s.x = d.x; s.y = d.y; s.z = d.z;
        this.bus.emit('self:move', { x: d.x, y: d.y, z: d.z, teleport: false });
        break;
      }
      case 'held_item_slot':
        this.self.heldSlot = d.slotId;
        this.bus.emit('self:held', { slot: d.slotId });
        break;
      case 'block_place':
        // direction -1 (255) with no target block = "use item in hand" (eat, drink, bow, block)
        this.bus.emit('self:use-item', {
          item: d.heldItem && d.heldItem.blockId > 0 ? d.heldItem : null,
          useInAir: d.direction === -1,
          location: d.location,
          direction: d.direction,
          time: Date.now(),
        });
        break;
      default:
    }
  }

  heldItem() {
    return this.self.inventory[36 + this.self.heldSlot] || null;
  }

  _playerInfo(d) {
    for (const p of d.data) {
      switch (d.action) {
        case 'add_player': {
          const entry = {
            uuid: p.uuid, name: p.name, properties: p.properties || [], gamemode: p.gamemode,
            ping: p.ping, displayName: p.displayName ?? null, addedAt: Date.now(),
          };
          const existed = this.tab.has(p.uuid);
          this.tab.set(p.uuid, entry);
          for (const e of this.entities.values()) if (e.uuid === p.uuid) e.name = p.name;
          if (!existed) this.bus.emit('player:join', entry);
          else this.bus.emit('player:update', { player: entry, field: 'readd' });
          break;
        }
        case 'update_game_mode': {
          const e = this.tab.get(p.uuid);
          if (e) e.gamemode = p.gamemode;
          break;
        }
        case 'update_latency': {
          const e = this.tab.get(p.uuid);
          if (e) { e.ping = p.ping; this.bus.emit('player:update', { player: e, field: 'ping' }); }
          break;
        }
        case 'update_display_name': {
          const e = this.tab.get(p.uuid);
          if (e) { e.displayName = p.displayName ?? null; this.bus.emit('player:update', { player: e, field: 'displayName' }); }
          break;
        }
        case 'remove_player': {
          const e = this.tab.get(p.uuid);
          if (e) { this.tab.delete(p.uuid); this.bus.emit('player:leave', e); }
          break;
        }
        default:
      }
    }
  }

  _team(d) {
    const changed = [];
    if (d.mode === 0) {
      const t = { name: d.team, displayName: d.name, prefix: d.prefix || '', suffix: d.suffix || '', color: d.color, players: new Set() };
      this.teams.set(d.team, t);
      for (const n of d.players || []) { t.players.add(n); this.playerTeam.set(n, d.team); changed.push(n); }
    } else if (d.mode === 1) {
      const t = this.teams.get(d.team);
      if (t) for (const n of t.players) { if (this.playerTeam.get(n) === d.team) this.playerTeam.delete(n); changed.push(n); }
      this.teams.delete(d.team);
    } else if (d.mode === 2) {
      const t = this.teams.get(d.team);
      if (t) { t.prefix = d.prefix || ''; t.suffix = d.suffix || ''; t.color = d.color; t.displayName = d.name; changed.push(...t.players); }
    } else if (d.mode === 3 || d.mode === 4) {
      const t = this.teams.get(d.team);
      if (!t) return;
      for (const n of d.players || []) {
        if (d.mode === 3) { t.players.add(n); this.playerTeam.set(n, d.team); }
        else { t.players.delete(n); if (this.playerTeam.get(n) === d.team) this.playerTeam.delete(n); }
        changed.push(n);
      }
    }
    if (changed.length) this.bus.emit('team:update', { team: d.team, mode: d.mode, players: changed });
  }

  /** Team prefix/suffix for a player name, as the client would render it. */
  teamOf(name) {
    const t = this.teams.get(this.playerTeam.get(name));
    return t || null;
  }

  formattedName(name) {
    const t = this.teamOf(name);
    return t ? `${t.prefix}${name}${t.suffix}` : name;
  }

  findPlayer(query) {
    if (!query) return null;
    const q = String(query).toLowerCase().replace(/-/g, '');
    for (const p of this.tab.values()) {
      if (p.name.toLowerCase() === q || p.uuid.replace(/-/g, '') === q) return p;
    }
    return null;
  }

  /** Players that are real accounts (excludes NPCs and Hypixel's fake tab entries). */
  realPlayers() {
    return [...this.tab.values()].filter((p) => isRealPlayer(p));
  }
}

/** UUID version nibble (character 14 of a dashed UUID). */
function uuidVersion(uuid) {
  return String(uuid).charAt(14);
}

/**
 * Real Mojang accounts have version-4 UUIDs. Hypixel uses version-2 UUIDs for NPCs
 * and version-1 UUIDs for nicked players.
 */
function isRealPlayer(p) {
  return uuidVersion(p.uuid) === '4' && /^[A-Za-z0-9_]{1,16}$/.test(p.name);
}

module.exports = { WorldState, uuidVersion, isRealPlayer };
