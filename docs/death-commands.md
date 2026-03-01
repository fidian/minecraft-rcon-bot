# ../plugins/death-commands.js

Issues commands to control what happens when a player dies.

## Requires

* `player-death`.

## Listens To

* `player-death` - Issues commands when a player dies.

## Emits

* Nothing.

## Configuration

For more information about the lists of commands, see the [README](../README.md). Commands support the following replacements:

* `{DIMENSION}` - The player's death location dimension. One of `minecraft:overworld`, `minecraft:the_nether`, or `minecraft:the_end`.
* `{PLAYER}` - The player's name.
* `{X}` - The x coordinate of the player's death location.
* `{Y}` - The y coordinate of the player's death location.
* `{Z}` - The z coordinate of the player's death location.

```yaml
- import: "../plugins/death-commands.js"
  config:
      # Commands to issue when a player dies. Can use {DIMENSION}, {PLAYER},
      # {X}, {Y}, and {Z} in the commands.
      deathCommands:
        - "tellraw {PLAYER} {text:\"You last died at [{X}, {Y}, {Z}] in {DIMENSION}\", color: red}"
```
