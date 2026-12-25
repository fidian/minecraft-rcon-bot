# ../plugins/player-list.js

Scans the list of connected players and emits events when players join or leave the server.

## Names and Nicknames

The plain `list` command shows display names, which can include team prefixes and nicknames. The bot therefore uses `list uuids`, which shows account names and unique IDs. If a plugin such as EssentialsX has replaced the command, the bot uses `minecraft:list uuids`. A player is ignored, with a warning, when

* the name is not a valid account name: 1 to 16 letters, numbers, or `_`. The first character can also be `.`, `+`, or `-`, for the prefix that Floodgate gives to Bedrock Edition players,
* players with different IDs have the same name, even if only the case is different. All of them are ignored,
* the ID was made from another name. Only the IDs of servers in offline mode allow this check.

If the list shows more names than there are players, everyone is ignored, because one of the names is forged. If a part of the list can not be read, the bot does not use it and keeps the players it knows until the next update. A list with fewer names than players is fine, because some plugins hide players. One gap remains: a few plugins allow account names with spaces, commas, and brackets. While a player is hidden, an account named `Admin (<unique ID>), x` then counts as two players, and one of them is `Admin`. The same can happen when an account named `Admin, x` is alone on the server and has its own name and unique ID as nickname.

This is not proof of who a player is. With an online-mode server, only Mojang can tell which name belongs to an ID, and the bot does not ask. With an offline-mode server, anyone can join under any name. A plugin that changes the account name itself, not only the displayed one, can still pass a player off as somebody who is not online. If that somebody is online, both are ignored.

To find out if the server supports `list uuids`, the bot compares it with the same command without `uuids` after each connection, and again when the list looks odd. If both are the same, the server has no unique IDs. Servers that do not support it, such as those before Minecraft 1.8.1, still work. The bot prints a warning, checks for unique IDs again every 30 updates, and meanwhile uses `list`, where it can not detect a nickname that is the name of another player. In that list, names can be 1 to 16 letters, numbers, `_`, `.`, `+`, or `-`.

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
