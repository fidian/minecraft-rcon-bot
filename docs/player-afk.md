# ../plugins/player-afk.js

Watches for when players go AFK. This is determined by their location.

## Requires

* `player-position`.

## Listens To

* `player-list:leave` - Stops monitoring the player.
* `player-position:update` - Starts or continues monitoring the player for AFK.

## Emits

* `player-afk:away` - A player is AFK. The argument is an object with the following properties.
    * `player` - string, the player's name.
* `player-afk:back` - A player is no longer AFK. The argument is an object with the following properties.
* `stats:update` - Sends the number of AFK players. Emits an object as the only argument with the following properties:
    * `player-afk:afkPlayers` - number, the count of the players currently AFK.

## Configuration

```yaml
- import: "../plugins/player-afk.js"
  config:
      # afkTimeoutDuration: 5m
```
