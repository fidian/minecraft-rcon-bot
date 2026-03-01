# ../plugins/initialize-commands.js

Issues initialization commands when the bot starts up.

## Requires

* Nothing.

## Listens To

* `connected` - Issues commands when initially connected to a server.

## Emits

* Nothing.

## Configuration

For more information about the lists of commands, see the [README](../README.md). Commands support no replacements.

```yaml
- import: "../plugins/initialize-commands.js"
  config:
      # Commands to issue when connected to a server.
      initializeCommands:
        # Let anyone sleep to pass the night
        - "gamerule playersSleepingPercentage 1"
        # Commands to show the player health in the player list.
        # This gets updated when players get hurt or heal.
        - "scoreboard objectives add Health health"
        - "scoreboard objectives setdisplay list Health"
```
