# Snully Plugin API

A plugin is a folder containing an `index.js` (CommonJS). Put it in `~/.snully/plugins/<name>/` and
run `/snully reload`. It works the same with `Snully.exe` and with `npm start`. A plugin may `require` Node's
own modules and its own files; Snully's internals are reached through `api`. The complete, runnable example is
[examples/plugins/session-goals](../examples/plugins/session-goals/index.js).

```js
module.exports = {
  meta: { name: 'my-plugin', version: '1.0.0', snully: '>=1.0.0', permissions: [] },
  config: [ /* optional settings schema */ ],
  setup(api) {
    // register commands, listeners, panels…
    return { /* optional public interface, plus optional onDisable() */ };
  },
};
```

**Ground rules.** Plugins may only *display* information. The API gives you no way to send movement,
combat, inventory or other gameplay packets. Packet interception is limited to display packets, and
outgoing chat can only be cancelled, never rewritten. Hypixel commands (`/party`, `/play`, `/who`…)
can't be taken over.

---

## `meta`

| Field | Required | |
|---|---|---|
| `name` | yes | Unique id, lowercase. Also the command namespace and the event prefix. |
| `version` | yes | Semver (`1.2.0`). |
| `displayName`, `description`, `author` | | Shown in the Snully app. |
| `snully` | | Required Snully version range, e.g. `>=1.0.0`, `^1.0.0`, `~1.0.0`, `1.x`. |
| `permissions` | | Array of permission names (see below). Users can revoke any of them. |
| `dependencies` | | `{ other: '>=1.0.0' }`. Loaded first and enabled with your plugin. If one is missing or has the wrong version, the plugin errors out. |
| `optionalDependencies` | | Same format. Used for load order only, and never required. |

## Permissions

| Permission | Unlocks |
|---|---|
| `chat.server` | `api.sendCommand()` |
| `packets.modify` | `api.intercept()` |
| `hypixel.api` | `api.hypixel.player()`, `api.hypixel.lookup()` |
| `players.decorate` | `api.displayNames.set()`, `api.nametags.*`, `api.chatHover.provide()` |
| `network` | `api.http.getJson()` |
| `tags.lookup` | `api.cheaterTags.lookup()` |

Calling a method without its permission throws an error, and the player sees a message explaining which
permission is missing. Use `api.hasPermission(name)` to check ahead of time.

## Lifecycle and isolation

* `setup(api)` runs when the plugin is enabled. Whatever it returns becomes the plugin's public interface (`api.plugins.get(name)`).
* If the returned object has `onDisable()`, it's called when the plugin is disabled or reloaded.
* Snully cleans up everything you registered through `api` automatically: commands, listeners, intercepts, timers, panels, display names and hover providers.
* Errors thrown in your handlers are caught and logged, and never reach the proxy. A plugin that throws more than 10 errors in 60 seconds is disabled automatically.
* Always use `api.timers` instead of the global `setTimeout`/`setInterval` so your timers stop when the plugin does.

## Settings schema (`config`)

`config` is an array of sections. Each setting gets a control in the Snully app, and Snully validates
the value before saving it.

```js
config: [{
  title: 'Display',
  settings: [
    { key: 'enabled', type: 'toggle', label: 'Show it', default: true },
    { key: 'size', type: 'number', label: 'Size', default: 5, min: 1, max: 10 },
    { key: 'mode', type: 'select', label: 'Mode', default: 'a', options: ['a', { value: 'b', label: 'Bee' }] },
    { key: 'cols', type: 'multiselect', label: 'Columns', default: ['x'], options: ['x', 'y'] },
    { key: 'note', type: 'text', label: 'Note', default: '', maxLength: 100 },
  ],
}]
```

Keys may be dotted (`chat.hover`). Values are stored in `~/.snully/plugin-config/<name>.json`.

| | |
|---|---|
| `api.config.get(key)` | Current value |
| `api.config.set(key, value)` | Save a value |
| `api.config.all()` | Copy of all settings |
| `api.config.onChange((key, value) => …)` | Called for changes from the app or `set` |

## Storage

Persistent data lives in `~/.snully/data/<name>.json`. Saves are debounced and written atomically.

`api.storage.get(key, fallback)`, `set(key, value)`, `delete(key)`, `save()`, and `data` (the raw
object; call `save()` after changing it directly).

## Commands

```js
api.commands.register({
  name: 'show',              // /snully my-plugin show
  aliases: ['s'],
  usage: '<player> [mode]',  // each <required> argument is checked before your handler runs
  description: 'Shown in help and on hover',
  default: true,             // also runs for a bare /snully my-plugin
  root: false,               // true → /snully show (top level)
  hidden: false,
  complete: (argIndex, partial, argv) => ['options'],  // tab completion; <player> args get names automatically
  handler(ctx) { ctx.reply(`Hello ${ctx.argv[0]}`); },
});
api.commands.shortcut('mp');  // also makes /mp show … work
api.commands.quick('mpq', 'show');  // /mpq <args> runs /snully my-plugin show directly
api.commands.quick('sc2', 'stats', { root: true });  // or a top-level /snully command
```

Quick roots never shadow Hypixel commands (`/party`, `/play`, `/who`…), and the user can turn them all
off with `commands.quick: false`.

`ctx` contains `argv`, `reply(msg)`, `success(msg)`, `error(msg)`, `chat(component)`, `builder()`
(a `ChatBuilder`), `session` and `base` (the command prefix that was typed). Every plugin also gets
`/snully <name> help` automatically. Handlers may be `async`. If a handler throws, the player sees a
generic error unless the thrown error has a `userMessage`.

## Events

`api.on(event, fn)` returns an unsubscribe function. `api.emit('<your-name>:<event>', payload)` emits
your own events; the name must start with your plugin's name.

| Event | Payload |
|---|---|
| `session:join` / `session:leave` | `{ session, target }` |
| `world:change` | `{ reason: 'join' \| 'respawn' \| 'limbo', dimension }` |
| `locraw` | Hypixel `/locraw` object (`server`, `gametype`, `mode`, `map`, `lobbyname`) |
| `chat` | `{ position, component, legacy, text }`. `text` has formatting stripped. |
| `player:join` / `player:leave` / `player:update` | Tab entry: `{ uuid, name, properties, gamemode, ping, displayName }` |
| `team:update` | Scoreboard team |
| `entity:spawn` / `entity:move` / `entity:remove` / `entity:metadata` / `entity:equipment` / `entity:animation` | Entity info (read-only) |
| `self:move` / `self:held` / `self:slot` / `self:use-item` / `block:change` | Your own player and the world |
| `hypixel:key-changed` | The API key was changed |
| `tags:changed` | A cheater-list key or link was changed |
| `notification` | Every notification that was shown |
| `plugin:enabled` / `plugin:disabled` | `{ name }` |
| `bedwars:game-start` | `{ mode, map }` (BedWars plugin) |
| `bedwars:game-end` | `{ win, stats: { kills, finals, deaths, beds, … } }` (BedWars plugin) |
| `nicks:resolved` | `{ name, realName, realUuid, confidence }` (Nicks plugin) |
| `party:update` | `{ leader, moderators, members, … }` (Party plugin) |

Other plugins' public interfaces (`api.plugins.get(name)`) include `cheater-tags` → `tagsFor(name)`, `localTagsFor(name)`, `recapsLocal()`;
`queue-stats` → `evaluate()`; `player-stats` → `get(name)`, `card(stats, name)`; `bedwars` → `state()`, `matchStats()`.

## Talking to the player

| | |
|---|---|
| `api.toast({ icon, title, text?, lines?: [{ icon, text }] })` | A notification Snully draws in a corner of the game (Internal mode). Returns `false` when it cannot be shown (External mode, or the user turned them off): send your chat message then. `icon` is a tag icon name such as `cheater-blatant`, `sniper`, `caution`, `anticheat` or `info`. |
| `api.notify({ category, message, title?, sound?, hover?, component? })` | Recommended. `hover` is shown over the message (wrapped for 1.8); `component` is appended, e.g. buttons. Respects the user's notification routing (chat, title, action bar, sound). Categories: `general`, `blacklist`, `nicks`, `behavior` (anticheat), `tags`, `items`, `queue`, `party`, `bedwars`, `network`. |
| `api.notice(msg)` | Chat line with the Snully prefix |
| `api.chat(textOrComponent)` | Raw chat (string or JSON component) |
| `api.actionBar(text)` · `api.title(title, subtitle, times)` · `api.sound(name, { volume, pitch })` | |
| `api.sendCommand('/cmd')` | `chat.server`. Commands only, at most 1 per second. |

`api.text` contains helpers: `THEME` (colours), `PREFIX`, `ChatBuilder` (`.text(str, { hover, run, suggest, url })`,
`.newline()`, `.toJSON()`), `strip`, `formatDuration` and `formatNumber`. `api.bedwars` contains the stats helpers
(`extractBedwars`, `formatStar`, `ratioColor`, `fmtRatio`, `threatIndex`…).

## Players and session

* `api.players`: `list()`, `real()` (tab entries without NPCs), `get(nameOrUuid)`, `team(name)`, `teams()`, `formattedName(name)`, `self()`, `heldItem()`, `entity(id)`, `entities()`.
* `api.session`: `info()`, `isPlaying()`, `locraw()`.
* `api.network`: `target()`, `statusPing()`, `dns()`, `tcp()`.

## Hypixel and Mojang

* `api.hypixel.lookup(nameOrUuid, { force? })` → `{ uuid, name, player, stats }`. Needs `hypixel.api`; `stats` holds the BedWars stats.
* `api.hypixel.player(uuid)` returns the raw Hypixel player object (needs `hypixel.api`).
* `api.hypixel.cached(uuid)` / `cachedPlayer(uuid)` read the cache only; they never make a request.
* `api.hypixel.onlineStatus(uuid)` → `{ online, gameType?, mode?, map? }` from `/v2/status` (needs `hypixel.api`).
* `api.hypixel.status()` returns `'ok'`, `'missing'`, `'invalid'` or `'rate-limited'`.
* `api.mojang.lookup(name)` returns `{ uuid, name }` or `null`.

All lookups share Snully's cache, de-duplication, concurrency limit and rate-limit handling.

## Cheater lists

* `api.cheaterTags.lookup(uuid, { force? })` → `{ tags, errors }` (needs `tags.lookup`). It asks every enabled, connected source (Urchin, plus Xadia, Antisniper, Caramel, Winstreak, Celestia, Zumo and Seraph if the user turned them on) and combines the answers, worst first. Only version-4 (real account) UUIDs can be looked up.
* `api.cheaterTags.cached(uuid)` returns the cached tags, or `undefined` if the player hasn't been looked up. It never makes a request.
* `api.cheaterTags.status()` returns `{ urchin, xadia, antisniper, caramel, winstreak, celestia, zumo, seraph, urchinAuth, enabled }`. Each source is `'ok'`, `'no-auth'`, `'invalid'` or `'rate-limited'`; `urchinAuth` is `'key'`, `'minecraft'` or `null`.

A tag looks like this:

```js
{ source: 'urchin', type: 'blatant_cheater', label: 'Blatant Cheater', severity: 'cheater' /* sniper | caution | info */,
  reason: 'scaffold', addedAt: 1765000000000, addedBy: 'Staff' /* null if hidden */, expiresAt: null, verified: false }
```

Your plugin never sees the user's Microsoft session or keys. Snully performs the Urchin sign-in itself.

## Decorating names

```js
api.displayNames.set(uuid, { prefix: '§c! ', suffix: ' §7[5✫]', priority: 10 }); // tab list
api.displayNames.set(uuid, { name: 'Hidden', priority: 100 }); // replace the shown name, keeping team colours
api.displayNames.set(uuid, { rank: '§d[SNULLY]', priority: 50 }); // swap the Hypixel rank shown in tab
api.displayNames.clear(uuid);
api.nametags.enable('✫');        // one number under every nametag; only one plugin can own it
api.nametags.set('Name', 512);
api.chatHover.provide((name) => ({ hover: 'extra hover lines', prefix: '§6[5✫] ' }));
api.chatHover.addName('SomeNick'); // also match a name that isn't in the tab list
```

Decorations from different plugins are combined by priority (prefixes of higher priority come first).
The server's own team colours stay. `api.text.replaceRank(text, name, rank, { onlyChatLine })` does the
same rank swap on a legacy chat string.

## Packet interception (`packets.modify`)

```js
api.intercept('title', (packet) => {
  if (/* … */) packet.cancel();          // drop it
  packet.data.text = '…'; packet.markModified(); // or change it
}, { priority: 0 });
```

Allowed packets from the server: `chat`, `player_info`, `scoreboard_team`, `title`, `scoreboard_objective`,
`scoreboard_score`, `scoreboard_display_objective`, `tab_complete`, `playerlist_header`. From the
client: only `chat`; on it you can `packet.cancel()` or, with the `chat.server` permission,
`packet.setMessage(text)` (at most 100 characters, no `§` or control characters). Higher priority runs first. Prefer events
whenever you don't need to change anything.

## UI

```js
api.ui.status(() => [{ label: 'Progress', value: '3 / 10' }]);   // card on the plugin page
api.ui.panel({
  id: 'items', title: 'Items', description: '…',
  columns: ['Name', 'Note'],
  rows: () => [{ id: '1', cells: ['a', 'b'] }],
  rowActions: [{ id: 'remove', label: 'Remove', danger: true }],
  form: { submitLabel: 'Add', fields: [{ key: 'name', label: 'Name' }] },
  onAction(action, rowId, values) { /* 'remove' with a rowId, or 'submit' with form values */ },
});
```

Your config schema becomes settings automatically: a page in the Snully window (`/snully config <your-plugin>`), the in-game menu (`/snully gui <your-plugin>`, Internal mode)
and as chat messages (`/snully menu <your-plugin>`). Toggles become switches, short selects a row of choices and
longer ones cycle (left-click = next, right-click = previous), multiselects become chips, numbers get − and +
(shift = 10 steps; `step`, `min` and `max` are respected), and text fields are typed in place.

## Other plugins, timers, HTTP

* `api.plugins.get(name)` returns another plugin's public interface; `api.plugins.isEnabled(name)` tells you whether it's on.
* `api.timers.setTimeout`, `setInterval` and `clear`.
* `api.http.getJson(url, { headers, timeoutMs })` (needs `network`).
* `api.log.info/warn/error/debug(msg, data)` writes to the Snully console and log file.
* `api.meta` and `api.snullyVersion` are read-only.
