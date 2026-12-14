# Snully — Technical Architecture

## 1. What we learned from Starfish (legacy proxy)

Starfish-Proxy (Node.js, `minecraft-protocol` + `prismarine-auth`) proved the basic model works:
a local 1.8.9 server on `localhost`, an upstream Microsoft-authenticated client to Hypixel, and
JS plugins that listen to packet-derived events. Its repository is `UNLICENSED`, so Snully reuses
**no code** from it — only the general idea, which is common to every Minecraft proxy.

Limitations we deliberately fix:

| Starfish legacy | Snully |
|---|---|
| Every packet is parsed, then **re-serialized** on forward. Packet processing is `async`, so packets with interceptors can be reordered. | Pipeline is fully **synchronous**. Unmodified packets are forwarded as their **original bytes** (`writeRaw(fullBuffer)`); only packets a hook actually changes are re-encoded. Order is always preserved. |
| Listens on all interfaces (`host` undefined), so anyone on the LAN can reach the proxy. | Binds to `127.0.0.1` by default; online-mode login on the local side is kept. |
| After Microsoft sign-in or a connection failure the player must disconnect and reconnect. | Uses the 1.8 client's support for a second `Join Game` packet: the player waits in a **limbo** world during sign-in / failures, then is moved onto Hypixel in the same session (`/snully reconnect`). |
| Plugin API exposes raw packet sending (movement, inventory). | Plugins may only modify an allow-list of **display** packets and may never send gameplay packets. |
| In-game chat config only. | In-game commands **and** a local web configuration app (dark/purple, token-protected). |

## 2. Stack

* **Node.js ≥ 18** (built-in `fetch`, `node:test`), plain CommonJS JavaScript, JSDoc types. No build step to run it.
* **Snully.exe** (`npm run build`, `scripts/build-exe.js`): esbuild bundles everything (keeping only Minecraft 1.8
  protocol data and embedding the Snully window's page files), and Node's single-executable support plus postject
  put it into a copy of Node. Built-in plugins are required statically (`src/plugins/builtin.js`) so they're
  in the bundle; user plugins load from disk through `createRequire`. esbuild and postject are build-only.
* Runtime dependencies: `minecraft-protocol` (1.8.9 codec, encryption, compression, online-mode) and
  `prismarine-auth` (Microsoft device-code sign-in, token cache). Nothing else.
* Data lives in `~/.snully` (override with `SNULLY_HOME`).

## 3. Layers

```
bin/snully.js ── src/app.js (App)
                    │
   ┌────────────────┼─────────────────────────────────────────────┐
   │ core/          │ logger · config store · event bus · text/chat helpers · semver
   │ proxy/         │ ProxyServer (local listener) → Session (one player)
   │                │   ├ AuthManager (prismarine-auth, per-account cache)
   │                │   ├ Pipeline (sync hooks per packet, raw passthrough)
   │                │   └ Limbo (void world, keep-alives, reconnect)
   │ state/         │ WorldState: tab list, teams, players/entities, self, locraw
   │ services/      │ HypixelApi (key, rate-limit, cache) · Mojang · BedWars stats math
   │                │ DisplayNames (tab decoration composer) · Notifications · ChatHover
   │                │ CheaterTags (Urchin + Minecraft sign-in, Xadia, Cubelify links, Seraph)
   │ commands/      │ CommandManager (/snully …, plugin commands, tab completion)
   │                │ Settings menu (/snully config → window, /snully gui → in-game menu,
   │                │   /snully menu, /snully set — clickable chat menus)
   │ plugins/       │ PluginManager (discover, deps, versions, enable/disable, isolation)
   │                │ PluginAPI (scoped, permission-checked facade)
   │ ui/            │ UiServer (127.0.0.1 page + token API: state, lobby, lookup, config)
   │                │ AppWindow (Edge/Chrome --app window, own profile, closed on stop)
   └────────────────┴─────────────────────────────────────────────┘
plugins/ (built-in, each uses only the public PluginAPI)
   player-stats · cheater-tags · blacklist · nicks · bedwars · queue-stats · item-alerts
   behavior · party · network · streamer-mode
```

### Packet flow
`upstream 'packet' (data, meta, buffer, fullBuffer)` → `WorldState.observe()` → hooks for that
packet name (core first, then plugins, each wrapped in try/catch) → if any hook returned new data
`client.write(name, data)` else `client.writeRaw(fullBuffer)`. Hooks may `cancel`. The same path runs
client→server, where `/snully` and plugin commands are consumed before reaching Hypixel.

### Plugin isolation
Every listener/hook/command a plugin registers is recorded against that plugin, so disabling it
removes everything it added. Exceptions are caught per call; a plugin that throws repeatedly
(10 errors / 60 s) is disabled automatically and the user is told why. Plugins run in-process —
permissions are a **contract and guard against mistakes**, not a sandbox; only install plugins you trust.

## 4. Data sources (verified, nothing assumed)

| Data | Source |
|---|---|
| Player list, ping, skins, team prefixes | Packets Hypixel already sends (`player_info`, `scoreboard_team`) |
| Server / mode / map | Hypixel's `/locraw` command reply (JSON in chat), sent once per world change, reply hidden |
| BedWars stats | `GET https://api.hypixel.net/v2/player?uuid=` with the **user's own** API key (`API-Key` header). Rate-limit headers honoured. No key → stats are off and the UI says so. |
| Name → UUID | `GET https://api.mojang.com/users/profiles/minecraft/<name>` |
| Party | Hypixel party chat messages and `/party list` output (there is no party API) |
| Nicks | v1 UUIDs used by Hypixel for nicked players + the Mojang-signed skin texture's `profileName`/`timestamp`. Always shown with a confidence level. |
| Latency | Hypixel's own tab-list ping for you + on-demand server-list ping |
| Cheater tags | Urchin (`https://api.urchin.gg/v3`, OpenAPI spec at `/openapi.json`): `POST /v3/players` (≤100 UUIDs) with `X-API-Key`, or a Bearer token from its Minecraft sign-in (challenge → Mojang `joinServer` → `POST /v3/auth/minecraft`). Xadia (`POST https://xadia.club/v1/players` {players ≤100, verified_only}, `X-API-Key`; as the open-source Mellow mod calls it). Antisniper, Caramel, Winstreak, Celestia, Zumo: the user's personal Cubelify custom anti-sniper link (GET, `{{id}}`/`{{name}}`/`{{sources}}` or `id`/`name` query fields → `{tags: [{icon, text, tooltip, color}]}`); the link holds the key and is stored and masked like one. Seraph (`GET /blacklist/<uuid>`, `seraph-api-key` header, from Seraph's official wrapper) announced its shutdown in 2026 and is off by default. All off by default except Urchin. |
| Enemy items | `entity_equipment` (held item, armor) and the `entity_metadata` invisibility flag Hypixel sends for nearby players |

## 5. Roadmap (implemented in this order)
1. Foundation: logger, config, pipeline, session, auth, limbo, commands, plugin manager.
2. Features: the seven built-in plugins.
3. Interface: web config app, notifications, keybind-style shortcuts (command aliases — a proxy
   never sees key presses, see `docs/PLUGIN_API.md`).
4. Tests: unit tests per module + an end-to-end test that runs a real 1.8.9 protocol server as
   "upstream" and a real 1.8.9 protocol client through Snully.
