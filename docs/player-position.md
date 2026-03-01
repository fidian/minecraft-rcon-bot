# ../plugins/player-position.js

Scans the list of connected players and emits events when players join or leave the server.

## Requires

* `player-list`.

## Listens To

* `player-list:join` - Starts monitoring the player's position.
* `player-list:leave` - Stops monitoring the player's position.

## Emits

* `player-position:update` - A player's position was updated. The argument is an object with the following properties.
    * `dimension` string, the player's current dimension. One of `minecraft:overworld`, `minecraft:the_nether`, or `minecraft:the_end`.
    * `player` - string, the player's name.
    * `x` - number, the player's x coordinate.
    * `y` - number, the player's y coordinate.
    * `z` - number, the player's z coordinate.

## Configuration

```yaml
- import: "../plugins/player-position.js"
  config:
      # The interval at which to update the player positions.
      # updateIntervalDuration: 2s
```
