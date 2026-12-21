# claimed-chunks

Flashes a brief action-bar message (the text just above the hotbar) when a
player crosses into or out of a claimed chunk:

- Entering a claimed chunk shows the "entered" message once.
- Leaving a claimed chunk shows the "left" message once.
- Moving between two claimed chunks, or between two unclaimed chunks, shows
  nothing.

The action bar fades on its own after a couple of seconds; there is no
persistent refresh, so it stays unobtrusive. Claimed chunks are read from the
BlueMap `markers.json` files produced by the server's sign-scanning cron job
and are reloaded automatically whenever those files change.

## Events

Listens for:

- `disconnected` — clears tracked state so the next position update
  re-establishes it after a reconnect.
- `player-list:join` / `player-list:leave` — forgets per-player state. A player
  who logs in while standing inside a claim sees the "entered" message once.
- `player-position:update` — the heart of the plugin: when a player's chunk (or
  dimension) changes, it checks whether the new chunk is claimed and, if that
  flips the player's claimed/unclaimed state, flashes the matching message.
- `shutdown` — closes the filesystem watchers.

Emits:

- `stats:update` with `claimed-chunks:playersInClaim` (the number of tracked
  players currently standing in a claimed chunk).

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
re-evaluated, so a chunk that just became claimed or unclaimed flashes the
matching message to a player standing in it even if they have not moved.

## Configuration

```yaml
- import: "../plugins/claimed-chunks.js"
  config:
      # Action-bar text shown once when entering a claimed chunk.
      # enterText: "Chunk claimed"
      # Color of the enter message (a text-component color name or #hex).
      # enterColor: "dark_green"
      # Action-bar text shown once when leaving a claimed chunk.
      # leaveText: "Chunk unclaimed"
      # Color of the leave message (a text-component color name or #hex).
      # leaveColor: "#8a6d3b"
      # Map of dimension id -> absolute path to that dimension's markers.json.
      # The defaults below match the NAS deployment.
      # claimFiles:
      #     "minecraft:overworld": "/zpool1/Minecraft/www/live/overworld/live/markers.json"
      #     "minecraft:the_nether": "/zpool1/Minecraft/www/live/the_nether/live/markers.json"
      #     "minecraft:the_end": "/zpool1/Minecraft/www/live/the_end/live/markers.json"
```

There are no replacement variables for this plugin.

## Notes

- The action bar ignores `/title times`; a message always fades after ~2–3
  seconds regardless. That is why this plugin only flashes on transitions rather
  than trying to keep a message pinned (which would require re-sending it every
  second and would fight any other action-bar usage, such as a durability
  readout).
- Colors accept either a vanilla text-component color name (`dark_green`,
  `gold`, `gray`, …) or a `#rrggbb` hex value.
