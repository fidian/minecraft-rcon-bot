# ../plugins/player-greeting.js

Sends commands when a player joins the server.

## Requires

* `player-list`.

## Listens To

* `player-list:join` - A player joined and should be greeted.

## Emits

* Nothing.

## Configuration

For more information about the lists of commands, see the [README](../README.md). Commands support the following replacements:

* `{PLAYER}` - The player's name.

```yaml
- import: "../plugins/player-greeting.js"
  config:
    commands:
      # The messages to send when a player joins the server, or the delay to wait.
      # Use {PLAYER} to include the player's name in the message.
      - "recipe give {PLAYER} *"
      - 2000
      - "tellraw {PLAYER} {text:\"Welcome to the server!\",color:\"green\"}"
      - 1000
      - "tellraw {PLAYER} {text:\"Click here for more info and a map\",underlined:true,color:\"blue\",click_event:{action:\"open_url\",url:\"https://minecraft.example.com\"}}"
```
