# Snully

**A lightweight Minecraft 1.8.9 proxy for Hypixel.** You join `localhost` in any 1.8.9 client and Snully
connects you to Hypixel. On the way it adds player stats, tags, nick detection, BedWars tools and more.
You don't need Forge, and it works with whatever client you already use.

Snully only shows you information. It never moves, attacks, clicks or uses items for you. It doesn't
change combat or movement packets, and its plugin API won't let plugins do that either.

---

## Features

| Module | What you get |
|---|---|
| **Player Stats** | Stats in tab for the game you are in: **BedWars** (star and FKDR), **SkyWars** (level and KDR) and **Duels** (wins and WLR), plus winstreaks. BedWars stats in tab with a **custom layout**: type the columns you want, in order, e.g. `star rank player fkdr wlr ping` (available: star, rank, player, fkdr, fk, fd, wlr, wins, losses, kdr, bblr, ws, games, threat, ping). You also get the star under nametags, stats cards when you hover a name in chat, `/snully stats <player> [mode]` and `/snully who`. |
| **Cheater Tags** | **Urchin** cheater tags (Blatant Cheater, Closet Cheater, Confirmed Cheater, Sniper, Replays Needed…) shown as an icon in tab and in chat hover cards. When tagged players are in your lobby you get a **recap** (example below). `/snully check <player>` shows every tag with reason, who added it and when. **Callouts**: in a party, Snully posts `/pc [ ! ] Player(s) tagged for cheating | names` once per lobby so your party knows; outside a party you get the line yourself (`/callout` sends it on demand). |
| **Queue Stats** | In the BedWars pre-game lobby: a summary of the strongest players, and a **dodge warning** with a clickable **[Requeue]** button when someone passes your FKDR/star limits or has a cheater tag. The button runs `/play` only when you click it. **Autododge** (off by default, `/autododge`) leaves and requeues the same mode for you when a dodge rule matches; `/nododge <player> [time]` exempts a friend, `/nrq` cancels a pending requeue, `/rq` requeues by hand, and you can add player and map dodge lists. |
| **Item Alerts** | BedWars: an alert when an enemy is seen with a Diamond Sword, Bow, Ender Pearl, Fireball, TNT, Knockback Stick, Obsidian or better armor, or turns invisible. Teammates are ignored; each item is reported once per player per game. |
| **Streamer Mode** | Hides your name (and your party members' names) in chat, titles and tab, on your screen only. `/streamer` toggles it. |
| **Blacklist** | Tag players (Suspicious, Known Cheater, Previous Teammate, Avoid, or your own tags) and keep notes. Tags show in tab and on chat hover, and tagged players in your lobby are listed in the tag recap. You can export your list and import a friend's; imported entries are marked *community, unverified* and never overwrite your own. |
| **Nick Detection** | Spots nicked players and names who they probably are, with a confidence level (*probably* / *possibly* / *unknown*). Each result has a "why" explanation and confirm/reject buttons, and results are cached. |
| **BedWars Utilities** | Game state from `/locraw`, a live match tracker (finals, kills, beds, deaths), a team overview with bed status and a win/loss summary with session totals. Also a Magic Milk timer, a height-limit indicator and detection of parties joining the pre-game lobby together. |
| **Anticheat** | Starfish-style checks on the players around you: **AutoBlock**, **NoSlow**, **Eagle** (diagonal shift-scaffold), **Tower**, and **Scaffold** (off by default). Each check builds a violation level and alerts with one line: `AC Name flagged AutoBlock (VL 6) [WDR]`. Hover explains what was seen; [WDR] only types `/wdr Name` for you. `/flags` lists everyone flagged this session. |
| **Encounters** | Anti-snipe: remembers who was in your games (locally, a few days) and warns when someone keeps landing in your lobbies: `Snury was in 3 of your games in 2h`. They also get a `[3×]` in tab, and queue stats counts it as a dodge reason. `/seen [player]` shows the history. Your party is never counted. |
| **Progress** | When you join a pre-game lobby, one line per game shows how far you are from your next prestige or title, only to you: BedWars stars to the next prestige, SkyWars levels to the next prestige, Duels wins to the next overall title and to the title for the mode you queued. Hover for exact XP or wins. `/progress [bw\|sw\|duels]` shows it any time. |
| **Overlay** | `/overlay` (or the Overlay button in the Snully window) opens a small see-through player table that stays on top of other windows, to keep beside the game (hover it for an opacity slider, also in Settings): level, rank, name, the main ratio for the mode, winstreak, tag badges, sniper counts and anticheat flags, flagged players first. On Windows it is kept above other windows; elsewhere it is a normal window. |
| **Party** | Leader, moderators and members from Hypixel's party messages. You get change notifications, `/party list` read silently on request and stats for the whole party. Your party is never treated as a threat: no recap, callout, queue warning, autododge, anticheat flag, blacklist or item alert about party members (setting: *No warnings about party members*). |
| **Custom Rank** | Shows your rank as anything you like (`/lrank set [SNULLY]`, `/lrank color &d`) in chat and tab, on your screen only. Off by default. |
| **Emotes** | `<3`, `:shrug:`, `:tableflip:` and friends become symbols in what you send. `/emotes` lists them. |
| **Utilities** | `/status <player>` (online, game, mode), `/whoami`, `/calc <expr>`, `/coinflip`, `/fakechat <text>` (shows only to you). |
| **Network** | Your latency as Hypixel measures it, lag-spike alerts, `/snully ping`, connection diagnostics (DNS, TCP, server ping, traffic) and a latency graph. |

The core gives you:

* **Seamless sessions.** Microsoft sign-in, connection failures and kicks put you in a quiet *limbo* world instead of the main menu. From there you reconnect, or switch servers, without relogging.
* **The Snully window.** A black-and-white desktop window that opens when you start Snully.exe (and with `/snully config` in game). It has three pages:
  * **Home**: you (stats and prestige progress), a summary of your lobby, the most dangerous players and recent alerts
  * **Players**: look anyone up by name, plus a live table of everyone in your lobby with Minecraft-coloured stars, ranks, ratios, threat and tag icons
  * **Settings**: feature switches, your Hypixel API key, the overlay, and *More settings* (connection, tag sources, every module, notifications, shortcuts, performance, logs)

  It behaves like an app, not a web page: it has its own title and icon, with no tabs or address bar, no text selection,
  right-click menu or dev tools. It is drawn by the Microsoft Edge engine built into Windows 10/11 (Chrome or Brave work
  too), using a separate profile folder (`~/.snully/app-window`) that shares nothing with your normal browsing.
  Closing the window quits Snully (turn this off in Settings → App to keep it running with only the overlay), and
  closing Snully closes its windows.
* **Tag icons.** Tags are shown with Snully's own flat icons: red for cheaters, orange for snipers, yellow for caution,
  grey for info. They are drawn in `assets/tags/icons.js`; `npm run icons` exports them as SVG and transparent PNG
  (64 px and 128 px) to `assets/tags/`.
* **In-game menu (Internal mode).** Right Shift, or `/snully gui`, opens the Snully window's own pages inside
  Minecraft (Home, Players, Settings), drawn by Snully with its own fonts and icons. `/snully menu` shows the
  settings as clickable chat messages in either mode.
* **A plugin system.** It has dependencies, versions, permissions and error isolation, plus a documented JavaScript API ([docs/PLUGIN_API.md](docs/PLUGIN_API.md)).

## The tag recap

When players with cheater tags are in your lobby, Snully sends one message listing them:

```
[ ! ] Player(s) found with tags
-------------------------
[BC] Snury - Blatant Cheater: "scaffold, speed" (Urchin · 3d ago)
[S] Someone - Sniper: "follows parties" (Urchin · 12d ago)
⚑ Rival - Known Cheater: "aimbot in mid" (Your blacklist · 1d ago)
-------------------------
```

Hover a line to see every tag with its full reason, who added it, when it was added and when it expires; click it for `/snully check`.
Tagged players also get the badge **in front of their name in tab**, before their rank and stats:

```
[CCC] [MVP+] Snury | 1.40 FKDR
```

The badges are Urchin's own, in Urchin's colours, as urchin.gg shows them:
* `[CCC]` Confirmed Cheater (dark purple)
* `[BC]` Blatant Cheater (gold)
* `[CC]` Closet Cheater (gold)
* `[S]` Sniper (red)
* `[RN]` Replays Needed (gray)

Seraph's matching tags use the same badges. When a player has several tags, tab shows the most serious one.
You can change the badges, or move them after the name (`/snully config cheater-tags` → Badges; `&` colour codes work).
The rank comes from the `rank` layout column. Snully leaves it out where Hypixel already shows the rank, and adds it in
games, where Hypixel shows only team colours. Your own blacklist is
included unless you turn that off. Tags are community reports, not proof.

## Install and run

1. Run **`Snully.exe`** (in `dist/`). It's a single file with everything inside: no Node.js and no installer.
   The launcher asks how Snully should run: **Internal** (inside Minecraft, experimental, see below) or **External**
   (the Snully window and overlay). A small console window shows that Snully is running; closing it stops Snully.
   In External mode, closing the Snully window stops it too.
2. In Minecraft **1.8.9**, add the server **`localhost`** and join it.
3. **The first time only**, Snully shows a Microsoft code in chat while you wait in a quiet limbo world.
   The same code shows big in the Snully window, with a copy button (the window opens by itself if it was closed).
   You type your password on Microsoft's own site, never into Snully. Snully sends you on to Hypixel
   as soon as you're done, and remembers the sign-in from then on (in `~/.snully/auth`).
4. For player stats, add your Hypixel API key (from the [Hypixel Developer Dashboard](https://developer.hypixel.net/)).
   Paste it into the **Get set up** card on Home (or Settings): Snully checks it with Hypixel straight away. In game,
   `/snully apikey <key>` works too. Development keys expire after 3 days; when yours does, the card comes back
   and says so.
5. The **Get set up** card on Home walks you through steps 2 to 4 and disappears once all three are done.
6. Everything else is in the Snully window (`/snully config` brings it back) or, in Internal mode, in game with Right Shift.

**Why one Microsoft sign-in is needed.** Hypixel only lets in real accounts, and a proxy has to connect to Hypixel
*as you*. Your Minecraft launcher never shares its login with a server (not even `localhost`), so Snully needs its
own sign-in once. Tools that skip this, such as Starfish, are injected into the game instead of running as a proxy.

**Cheater lists.** Urchin works without any key: Snully signs in to Urchin with your Minecraft account (Urchin's
documented Minecraft sign-in). If you have an Urchin API key from their Discord, `/snully urchinkey <key>` uses it instead.
More lists can be turned on under **Settings → Cheater tags** (or `/snully config general` in game):

* **Xadia**: get a key with `/key generate` from the Xadia bot in its Discord, then `/snully xadiakey <key>` or paste it
  in the window. "Verified tags only" hides reports Xadia has not verified.
* **Antisniper, Caramel, Winstreak, Celestia and Zumo**: each gives you a personal link for Cubelify overlays (usually from
  its Discord bot). Paste it in the window, or `/snully taglink <list> <link>`. Snully calls it the same way Cubelify does.
  The link holds your key, so Snully treats it like one: it is masked in the window, never logged, never shared.

Their tags show in tab, the recap and `/snully check` next to Urchin's, with the same badges.

Seraph support exists too, but **Seraph announced in 2026 that it has shut down and erased its data**, and its API
no longer responds. So it is off by default.

**Building Snully.exe yourself** (needs Node.js 18.17+, and a JDK 11+ for the Internal mode module):

```powershell
npm install
```
```powershell
npm run build
```

**A zip for friends:** `npm run release` writes `release/Snully-<version>.zip` with `Snully.exe`, a
`READ ME FIRST.txt` guide and `Uninstall Snully.bat`. It builds into `release/`, so a running `dist/Snully.exe` is left alone.

**Starting Snully:** running Snully.exe again while it is already running just brings back its window,
so there is never a second copy fighting over the port. If port 25565 is taken by another program, Snully
uses the next free one for that run and shows the address to join (`localhost:25566`). Settings →
**Shortcuts and start-up** makes a desktop shortcut, a Start menu entry, or starts Snully with Windows
(quietly in the background, without opening the window).

**Making it yours:** Settings → **Overlay and widgets** has every in-game overlay, widget, notification and
key setting in the window too (click a key, then press the new one). Settings → **Appearance** changes the
window itself: text size, compact spacing, and animations on or off.

**Sharing your setup:** Settings → Share settings (in the window or the in-game menu) gives a short
code like `SNULLY1-…` or a `snully-settings.json` file. It holds your overlay and widget layout, keys,
notifications, plugins and their settings, shortcuts and game detection, never your API keys, servers,
sign-in, plugin permissions or dodge list. Importing shows every change first, lets you pick which parts
to take, checks each value like the settings pages do, and can be undone. In chat: `/snully share` copies
the code, `/snully import` reads one from your clipboard.

**Removing Snully:** `Snully.exe --uninstall` (or `Uninstall Snully.bat`) takes Snully back out of Lunar's JVM
arguments and removes its in-game file; delete `~/.snully` too to remove settings and sign-ins. Switching to
External mode also takes Snully out of Lunar's JVM arguments.

You can also run it without building: `npm start`. Options: `--port <n>`, `--target <host[:port]>`, `--home <dir>`, `--no-ui`, `--internal`, `--external`, `--debug`
(`Snully.exe --help`).

## Commands

| Command | |
|---|---|
| `/snully help` · `help all` | A short overview · every command (clickable) |
| `/snully info` | Version, location, session, API status |
| `/snully config [page]` | Opens the Snully window at a page (`general`, `notifications`, `keys` or a plugin name); in Internal mode, the in-game menu |
| `/snully gui [page]` | The in-game menu (Internal mode); otherwise the Snully window |
| `/snully menu [page]` | The same settings as clickable chat messages |
| `/snully stats [player] [mode]` | BedWars stats (`overall solo doubles threes fours 4v4`) |
| `/snully who` | Everyone in your lobby, strongest first |
| `/snully recap` · `/snully check <player>` | Tagged players in your lobby · every tag of one player |
| `/snully queue` (`/snully q`) | BedWars queue summary with dodge warning |
| `/snully urchinkey [key]` · `/snully xadiakey [key]` · `/snully seraphkey [key]` | Cheater-list keys (empty = remove) |
| `/snully taglink <list> [link]` | The Cubelify link for Antisniper, Caramel, Winstreak, Celestia or Zumo (empty = remove) |
| `/streamer` | Streamer mode on/off |
| `/snully blacklist [player] [tag] [note]` | Tag a player; no arguments lists your blacklist |
| `/snully unblacklist <player>` · `tag` · `untag` · `note` · `tags` | Manage tags, notes and tag categories |
| `/snully ping` | Latency plus a fresh server ping |
| `/snully network` | Connection diagnostics (`history` shows a latency graph) |
| `/snully server [name\|host:port]` | List or switch servers, in place (`addserver`, `delserver`) |
| `/snully reconnect` · `reauth` | Reconnect · sign in to Microsoft again |
| `/snully plugins` · `plugin enable\|disable <name>` · `reload` | Plugin management |
| `/snully alias <shortcut> [command]` | Create shortcuts such as `/st` → `/snully stats` |
| `/bw` (or `/snully bedwars`) `match · teams · parties · height [y] · session` | BedWars tools |
| `/snully nicks [list · confirm · reject · skin]` | Nick detection |
| `/snully party [info · refresh · stats]` | Party |
| `/anticheat [checks · clear]` | Anticheat checks, forget flags |

**Quick commands** (no `/snully` needed; turn off with `commands.quick: false`):

| Command | |
|---|---|
| `/sc <player> [mode]` | Stats check; follows the game you are in (`sw` and `duels` work too) |
| `/overlay` | Open the always-on-top overlay |
| `/progress [game]` | Your progress to the next prestige or title |
| `/seen [player]` | Who keeps showing up in your games, or one player's history |
| `/flags` | Players the anticheat flagged this session |
| `/session` | BedWars session totals |
| `/callout` | Call out tagged players in your lobby (party chat, or just you) |
| `/autododge [on\|off]` · `/nododge [player] [time]` · `/nrq` · `/rq` | Autododge controls · requeue |
| `/status <player>` · `/whoami` · `/calc <expr>` · `/coinflip` · `/fakechat <text>` | Utilities |
| `/emotes` · `/lrank [set\|color\|toggle]` · `/resetauth` | Emotes · custom rank · sign in again |

Tab completion works for every Snully command. Plugins can never take over Hypixel commands such as
`/party`, `/who` or `/play`, so those always reach Hypixel.

## How it gets its information

Snully doesn't rely on undocumented APIs. Everything comes from:

* **Packets Hypixel already sends to your client**: the tab list, team prefixes, skins, chat, entity movement and your ping.
* **`/locraw`**: Snully sends it once after each world change and hides only the reply it asked for.
* **The official Hypixel API** (`/v2/player`) with *your* key. Lookups are cached, de-duplicated and rate-limit aware.
* **Mojang's public profile API**, to turn a name into a UUID.
* **Urchin's API** (`api.urchin.gg/v3`, [documented](https://urchin.gg/docs)): batched tag lookups (`POST /v3/players`), authenticated with its Minecraft sign-in or your key. Nicked players (version-1 UUIDs) can't be looked up; if Nick Detection is confident who they are, Snully checks that account.
* **Xadia** (`xadia.club/v1/players`, only if you turn it on): batched tag lookups with your key.
* **Antisniper, Caramel, Winstreak, Celestia, Zumo** (only the ones you turn on): the Cubelify link you pasted, called once per player with its UUID and name.

## Internal mode (experimental)

Pick **Internal** in the launcher (or start with `Snully.exe --internal`) and Snully loads a small module into
Minecraft 1.8.9 as soon as the game is running: **vanilla, Forge and Lunar** are supported. Then:

* **An in-game HUD** shows the lobby lineup (the same as the overlay) in a corner of the screen. It hides with
  F1 and F3 and while a menu is open. Corner and size: Settings → How Snully runs.
* **Tag icons in tab and chat** are real icons instead of text badges. Snully adds them to the game's own font
  (the unused character page U+EB00–U+EBFF), so they sit in the tab list, chat and anywhere else names appear.
* **No proxy needed.** Join Hypixel straight from your client (`mc.hypixel.net`). The module reads what the game
  already knows (server, the tab list, chat) and hands it to Snully, which runs the same modules as through the
  proxy. What they produce goes back into the game: tab names, chat lines and hover cards, hidden `/locraw`
  replies, titles and sounds. Snully's commands (`/snully`, `/bw`, …) stay in the game and never reach the
  server. Joining through `localhost` still works too; Snully then uses the proxy as before.
* **No extra windows.** **Right Shift** opens Snully's in-game menu: the same Home, Players and Settings pages as
  the Snully window, drawn in the game with Snully's own fonts and icons. Switches, choices and steppers work
  with the mouse (right-click steps back, Shift-click takes bigger steps); fields such as your API key or a
  player lookup are typed in place (Ctrl+V pastes, Enter submits). Esc or Right Shift closes it.
* **Notifications, not chat spam.** Alerts that would go to chat (item alerts, tag recaps, the queue summary,
  match summaries and so on) appear as Snully notifications in a corner of the game instead, with their icons.
  Turn this off under Settings → Notifications to get them in chat again.
* **Your layout.** Settings → Overlay and widgets → **Move and resize** opens a layout editor: drag the lobby
  overlay, the notifications and every widget anywhere, scroll over one to resize it, right-click to put it back.
  The same page sets when the overlay shows (always, while you hold a key, toggled with a key, or only before
  the game starts), its background, columns and heading, how long notifications stay and how many at once,
  and your keys (the menu key and the show key: click, then press the key).
* **Widgets.** Small panels you can turn on and place: Session (games, wins, finals, beds), Location
  (game, mode, map, server), Party, FPS, CPS and a clock.

The module talks only to Snully's local app server (127.0.0.1, same token as the window). It does not touch
movement, combat or the packets the game sends; without the proxy, things that need packets the game never keeps
(for example server tab completion for Snully's commands) are not available.

**Lunar Client.** Lunar starts the game with loading into it switched off (`-XX:+DisableAttachMechanism`), and
Snully respects that. Instead, when Snully starts in Internal mode it adds itself to Lunar's own **JVM Arguments**
setting (`settings.jvmArgs` in `~/.lunarclient/settings/launcher.json`; your other arguments stay, and the file is
backed up once to `launcher.json.before-snully`). Every Lunar game started after that loads Snully. If Lunar was
already open, close the game and the Lunar launcher once and launch again; Snully says so in the console and in chat.
Snully finds itself from inside the game whether it is started before or after Lunar. Outside Internal mode the
module stays idle. To take it out, delete the `-javaagent:…snully-agent.jar` part in Lunar → Settings → JVM Arguments.

**Needs a Java JDK 11 or newer** for vanilla and Forge (for example Temurin or Oracle JDK 21) to load the module into the game. The game's own
Java isn't enough, because it lacks Java's attach module. Snully looks in the usual install folders and `JAVA_HOME`.

**Risk.** Loading code into a game client may be against that client's rules, and an antivirus may notice it.
External mode loads nothing into the game. If something goes wrong in game, close Snully and restart Minecraft:
the module is gone after a restart.

Developers: the module's source is in `agent/src` (Java 8, no libraries). `npm run agent` builds
`agent/dist/snully-agent.jar` (`npm run build` does it too, and embeds it in Snully.exe). It hooks LWJGL's
`Display.update()`, the same in every 1.8.9 client, so drawing needs no Minecraft names. For the font icons it
finds Minecraft's objects by type, which works with vanilla's obfuscated names as well as Forge's and Lunar's.

## Honest limits

* **Nametags.** In 1.8 a nametag can only be extended through team prefixes (shared by a whole team, 16 characters) or the single "below name" line. Snully uses the below-name line for the star and steps aside whenever Hypixel uses it itself (for example, health during a game).
* **Hover in the tab list** isn't possible in 1.8, so hover cards are in chat.
* **Key binds.** Minecraft never sends your key presses to a server, so no proxy can read them. Use shortcuts (`/snully alias`) and bind them with your client's macro feature.
* **Nick detection** can only name a player who kept their own skin. Skins that appear on several nicks are recognised as Hypixel's shared nick skins and ignored. Snully always shows how sure it is.
* **The height limit** is learned per map from placements the server rejects, or you can set it with `/bw height <y>`.
* **Party data** comes from chat because Hypixel has no party API.
* **Anticheat flags and blacklist tags** are evidence and personal notes, not proof. Lag can cause false flags, so watch a player before you report.
* **Item alerts** only see what Hypixel sends: equipment of players near you. Armor is detected from leggings, which is what BedWars armor upgrades change.
* **Streamer mode** can't rename nametags above other players' heads (1.8 ties them to team data), so it covers chat, titles and tab.
* **Queue stats** are for BedWars, the mode Snully has stats for.

### Lilith features Snully leaves out

Snully covers Lilith's tags, callouts, queue stats, autododge, custom rank, emotes and quick commands. It leaves out on purpose:
mod-blocking bypass, 1.7 hit registration and the limbo trick (they get around Hypixel or client restrictions),
name history (Mojang removed that API in 2022) and key-less stats (they need Lilith's own servers).

## Privacy and security

* The proxy listens on `127.0.0.1` only. The Snully window's page is served on `127.0.0.1` too. It needs a per-install token, which is passed in the URL's `#` part, so it is never sent over the network or written to logs. It also rejects foreign `Host`/`Origin` headers.
* The window shows player heads from `mc-heads.net` (only the UUIDs of players you see), and falls back to initials if that site is unreachable.
* Your Microsoft session is used only to join servers and, for Urchin's Minecraft sign-in, to prove to Mojang that you are you. It is never given to plugins.
* Microsoft tokens are cached by `prismarine-auth` in `~/.snully/auth/<name>`. The Hypixel key lives in `~/.snully/config.json`. Logs redact keys and tokens.
* Plugins run inside Snully. Permissions keep honest plugins to what they declare, but they aren't a sandbox, so only install plugins you trust.

## Data

Everything lives in `~/.snully`, or wherever `SNULLY_HOME` or `--home` points:

```
config.json          settings
plugin-config/*.json per-plugin settings
data/*.json          per-plugin data (blacklist, nick cache, height limits…)
plugins/             your own plugins
auth/                Microsoft sign-in cache
logs/snully.log      JSON-lines log (rotates at 5 MB)
```

## Development

```powershell
npm test
```

The tests include end-to-end runs. Each one starts a real 1.8.9 protocol server as a stand-in for
Hypixel, runs Snully, and connects a real 1.8.9 protocol client through it. They cover forwarding,
commands, tab completion, limbo and in-place reconnects, online-mode encryption, `/locraw`, the in-game
settings, the Snully window (launch, page routing, lobby and lookup data, API security), and every built-in plugin. The Hypixel API is mocked, and Urchin,
Seraph and Mojang's session server are local fakes that follow their documented formats.

**Publishing the source:** `npm run export-src` writes `src-release/`, a copy of the source with no logs, no
built files and nothing local, plus a `.gitignore` and the MIT `LICENSE`. Every file is scanned first: a
secret (a GitHub or Discord token, a private key), your user name, your home folder or one of your Snully
keys stops the export. `src-release/.git` survives a re-export, so `src-release` can be its own public
repository: export, then commit and push from there.

* Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
* Plugin API: [docs/PLUGIN_API.md](docs/PLUGIN_API.md)
* Example plugin: [examples/plugins/session-goals](examples/plugins/session-goals/index.js)
