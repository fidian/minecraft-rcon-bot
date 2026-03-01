# ../plugins/afk-commands.js

Issues commands to control what happens when a player goes AFK.

## Requires

* `player-afk`.

## Listens To

* `connected` - Initializes the AFK command state.
* `player-list:join` - Resets a newly connected player.
* `player-afk:away` - Issues commands when the player is AFK.
* `player-afk:back` - Issues commands when the player is no longer AFK

## Emits

* Nothing.

## Configuration

For more information about the lists of commands, see the [README](../README.md). Commands support the following replacements:

* `{PLAYER}` - The player's name.

This configuration example shows how to make AFK players appear in gray in the player list (viewed by pressing Tab).

```yaml
- import: "../plugins/afk-commands.js"
  config:
      # Commands to initialize the server when it starts
      initCommands:
        - "team add AFK \"AFK Players\""
        - "team modify AFK color dark_gray"
      # Commands to reset a player when they join
      # Use {PLAYER} to include the player's name in the command.
      resetCommands:
        - "team leave {PLAYER}"
      # What commands to run when the player is AFK
      # Use {PLAYER} to include the player's name in the command.
      afkCommands:
        - "team join AFK {PLAYER}"
      # Use {PLAYER} to include the player's name in the command.
      backCommands:
        - "team leave {PLAYER}"
```
