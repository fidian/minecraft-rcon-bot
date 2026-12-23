# ../plugins/player-list.js

Scans the list of connected players and emits events when players join or leave the server.

Names that are not safe to use in commands are ignored with a warning. A name must be 1 to 16 letters, numbers, `_`, `.`, `+`, or `-`.

## Requires

* `rcon` or similar connection to the server.

## Listens To

* `connected` - Starts the process of periodically updating the player list.
* `disconnected` - Stops the process of updating the player list and clears the current player list.

## Emits

* `player-list:join` - A player joined. The argument is an object with the following properties.
    * `player` - string, the player's name.
* `player-list:leave` - A player left. On disconnect, each player will have this event fired. The argument is an object with the following properties.
    * `player` - string, the player's name.
* `stats:update` - Sends information about the number of players online. The argument is an object with the following properties.
    * `player-list:online` - number, the count of players currently online.

## Configuration

```yaml
- import: "../plugins/player-list.js"
  config:
      # The interval at which to update the player list.
      # updateIntervalDuration: 2s
```
