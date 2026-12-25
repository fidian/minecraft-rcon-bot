# ../plugins/bot-control.js

Configures the bot's behavior and general settings.

## Requires

* Nothing.

## Listens To

* `rcon:authenticate` - Emits `connected` to signal that the bot can start sending commands.
* `rcon:disconnect` - Emits `disconnected` to signal that the bot has lost a connection. Clears the command queue. New commands fail after a second until the next `rcon:authenticate`.

## Emits

* `connected` - No arguments. Emitted when the bot can start sending commands.
* `disconnected` - No arguments. Emitted when the bot has lost a connection. Commands that are queued will be cleared.
* `ready` - Technically, this is emitted by the bot itself after all plugins are loaded, but documenting here as this plugin controls bot behavior. No arguments. There is no connection to the server at this point; the bot is just ready to start working.

## Configuration

```yaml
- import: "../plugins/bot-control.js"
  config:
      # Default timeout for commands. Timer starts when the command enters
      # the queue, not when it is sent to the server.
      # commandTimeoutDuration: 10s
```
