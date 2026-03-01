# ../plugins/player-death.js

Checks when players die. This is determined by seeing when their `LastDeathLocation` changes.

## Requires

* `player-list`.

## Listens To

* `player-list:join` - Starts monitoring the player's death location.
* `player-list:leave` - Stops monitoring the player's death location.

## Emits

* `player-death` - A player died. The argument is an object with the following properties.
    * `dimension` string, the player's current dimension. One of `minecraft:overworld`, `minecraft:the_nether`, or `minecraft:the_end`.
    * `player` - string, the player's name.
    * `x` - number, the player's x coordinate at the time of death.
    * `y` - number, the player's y coordinate at the time of death.
    * `z` - number, the player's z coordinate at the time of death.

## Configuration

```yaml
- import: "../plugins/player-death.js"
  config:
      # How often to check for player deaths. It's often unnecessary to poll
      # rapidly.
      # updateIntervalDuration: 5s
```
