# claimed-chunks

Shows a boss bar to any player who is standing in a claimed chunk, and hides it
again when they leave. Claimed chunks are read from the BlueMap `markers.json`
files produced by the server's sign-scanning cron job, and are reloaded
automatically whenever those files change.

The boss bar is created once when the bot is ready and persists on the server.
Players are added to / removed from the bar only when they cross a chunk
boundary into or out of a claim, so it costs one command per crossing rather
than a steady stream of updates.

## Events

Listens for:

- `ready` — (re)creates and configures the boss bar.
- `disconnected` — clears tracked state so stale viewers do not linger after a
  reconnect.
- `player-list:join` / `player-list:leave` — resets per-player state.
- `player-position:update` — the heart of the plugin: when a player's chunk (or
  dimension) changes, it checks whether the new chunk is claimed and shows or
  hides the boss bar accordingly.
- `shutdown` — closes the filesystem watchers.

Emits:

- `stats:update` with `claimed-chunks:playersInClaim` (the number of players
  currently seeing the boss bar).

Requires the `player-list` and `player-position` plugins to be loaded so that
join/leave and position events are produced.

## Data source

Each dimension points at the `markers.json` that the cron job regenerates every
run (see `/zpool1/Minecraft/cron-job` → `build-markers` → `accumulate-signs.ts`).
Claimed chunks are taken from the marker keys, which look like `Chunk -32, -1`.

Rather than polling on a timer, the plugin watches each file's **directory** with
`fs.watch` (inotify) and reloads on change, de-duplicating via the file's mtime.
Watching the directory (not the file) means it keeps working when the cron
rewrites the file in place and when the weekly world-erase deletes and recreates
it. If a file is temporarily missing, that dimension is treated as having no
claims until it reappears. When the claim set changes, every tracked player is
re-evaluated, so a chunk that becomes (un)claimed updates players who have not
moved.

## Configuration

```yaml
- import: "../plugins/claimed-chunks.js"
  config:
      # The bossbar's resource-location id. Must be unique on the server.
      # bossbarId: "minecraft:claimed_chunks"
      # The label shown on the bar.
      # text: "Chunk claimed"
      # Color of the label text (a text-component color name or #hex).
      # textColor: "gray"
      # Fill color of the bar. One of: blue, green, pink, purple, red, white,
      # yellow.
      # barColor: "white"
      # Map of dimension id -> absolute path to that dimension's markers.json.
      # The defaults below match the NAS deployment.
      # claimFiles:
      #     "minecraft:overworld": "/zpool1/Minecraft/www/live/overworld/live/markers.json"
      #     "minecraft:the_nether": "/zpool1/Minecraft/www/live/the_nether/live/markers.json"
      #     "minecraft:the_end": "/zpool1/Minecraft/www/live/the_end/live/markers.json"
```

There are no replacement variables for this plugin.

## Notes

- Vanilla boss bars only come in the seven colors listed above; there is no gray
  bar, so the bar defaults to `white` while the **label text** is gray.
- A boss bar is the only built-in, persistent, server-controlled HUD element.
  Vanilla cannot draw a custom icon or image on a player's screen without a
  resource pack.
