# minecraft-rcon-bot

A bot for Minecraft servers. It connects over RCON, watches players by polling the server, and sends commands when something happens, such as a player joining, dying, or going AFK. It works with any server, including vanilla, and needs no mods.

## Setup

Requires Node.js 22 or newer.

1. Turn on RCON in the server's `server.properties`: set `enable-rcon=true`, `rcon.port`, and a strong `rcon.password`.
2. Install the bot: `npm install -g minecraft-rcon-bot`
3. Write a `config.yaml`, described below.

RCON gives full control of the server and is not encrypted, password included. Keep the port off the internet by running the bot on the same machine or a trusted network. The configuration file contains the password, so make it readable only by you: `chmod 600 config.yaml`

The bot warns at the start when other users can read the file, but keeps running. It does not check this on Windows. If root owns the file and the bot reads it through its group (`chmod 640`), there is no warning.

Files mounted into a container, such as Kubernetes secrets and config maps, are often readable by everyone inside it. The warning is harmless when nothing else runs in the container. To avoid it, mount the file with a stricter mode, such as `defaultMode: 0400` for a Kubernetes secret, and make sure the bot's user can still read it.

## Running

```
minecraft-rcon-bot config.yaml
```

When the connection drops, the bot tries again (`retryConnectionAttempts` times, waiting `reconnectDelayDuration` between attempts) and then exits. Set `DEBUG=*` to see everything it does. That output includes every command and response.

## Configuration

The file is YAML or JSON and lists the plugins to load, in any order, with their settings. This example uses most of the built-in plugins. Commented settings show the defaults. Durations are strings such as `1h`, `2.5m`, or `1 hour 15 seconds`.

```yaml
- import: "../plugins/bot-control.js"
  config:
      # Default timeout for commands. Timer starts when the command enters
      # the queue, not when it is sent to the server.
      # commandTimeoutDuration: 10s

- import: "../plugins/rcon.js"
  config:
      host: minecraft.example.com
      # port: 25575
      password: Super_Secret_Password
      # timeoutDuration: 5s
      # reconnectDelayDuration: 15s
      # retryConnectionAttempts: 5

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

- import: "../plugins/death-commands.js"
  config:
      # Commands to issue when a player dies. Can use {DIMENSION}, {PLAYER},
      # {X}, {Y}, and {Z} in the commands.
      deathCommands:
        - "tellraw {PLAYER} {text:\"You last died at [{X}, {Y}, {Z}] in {DIMENSION}\", color: red}"

- import: "../plugins/initialize-commands.js"
  config:
      # Commands to issue when connected to a server.
      initializeCommands:
        - "gamerule playersSleepingPercentage 1"
        - "scoreboard objectives add Health health"
        - "scoreboard objectives setdisplay list Health"

- import: "../plugins/player-afk.js"
  config:
      # afkTimeoutDuration: 5m

- import: "../plugins/player-death.js"
  config:
      # How often to check for player deaths. It's often unnecessary to poll
      # rapidly.
      # updateIntervalDuration: 5s

- import: "../plugins/player-greeting.js"
  config:
    commands:
      # The messages to send when a player joins the server, or the delay to wait.
      # Use {PLAYER} to include the player's name in the message.
      - "recipe give {PLAYER} *"
      - 2000
      - "tellraw {PLAYER} {text:\"Welcome to the server!\",color:\"green\"}"
      - 1000
      - "tellraw {PLAYER} {text:\"Click here for more info and a map\",underlined:true,color:\"blue\",click_event:{action:\"open_url\",url:\"https://minecraft.rumkin.com\"}}"

- import: "../plugins/player-list.js"
  config:
      # The interval at which to update the player list.
      # updateIntervalDuration: 2s

- import: "../plugins/player-position.js"
  config:
      # The interval at which to update the player positions.
      # updateIntervalDuration: 2s

- import: "../plugins/stats.js"
  config:
      # The interval at which to update the stats.
      # updateIntervalDuration: 15m
```

### Command Lists

Strings are sent as commands and numbers are delays in milliseconds. Placeholders such as `{PLAYER}` are replaced; each plugin's documentation lists the ones it supports.

```yaml
- "tellraw {PLAYER} {text:\"You are now AFK!\"}"
- 5000
- "tellraw {PLAYER} {text:\"You are still AFK!\"}"
```

## Plugins

* [afk-commands](docs/afk-commands.md): When a player is considered AFK, run a set of commands.
* [bot-control](docs/bot-control.md): Ties the plugins together and configures the timeout for commands.
* [claimed-chunks](docs/claimed-chunks.md): Flashes an action-bar message when a player enters or leaves a claimed chunk, read from the sign-scanning cron's markers files.
* [death-commands](docs/death-commands.md): When a player dies, run a set of commands.
* [initialize-commands](docs/initialize-commands.md): When the bot has connected to a server, run a set of commands.
* [player-afk](docs/player-afk.md): Tracks the player positions and considers them AFK if they haven't moved for a configurable amount of time.
* [player-death](docs/player-death.md): Tracks player death location and emits an event when it changes.
* [player-greeting](docs/player-greeting.md): When a player joins the server, greet them with a message in chat.
* [player-list](docs/player-list.md): Lists the currently connected players and emits events when players join or leave the server.
* [player-position](docs/player-position.md): Tracks player positions and emits events when they change.
* [rcon](docs/rcon.md): Connects to the Minecraft server using rcon and executes commands.
* [stats](docs/stats.md): Logs statistics about the bot at a configurable interval.

Player names are placed into commands, so the bot ignores players whose listed name is not 1 to 16 letters, numbers, `_`, `.`, `+`, or `-`. This stops a player on an offline-mode server from being called `@a`, for example. Team prefixes and nicknames with other characters also cause a player to be ignored, and the bot logs a warning.

### Writing a Plugin

A plugin is a JavaScript module whose default export receives the bot and the plugin's settings.

```js
export default function (bot, config) {
    bot.on('player-list:join', ({ player }) => {
        bot.command(`tellraw ${player} {text:"Hello"}`).catch(console.error);
    });
}
```

Set `import` to the absolute path of the file. Relative paths start from the bot's own `dist/lib` directory, which is why the built-in plugins use `../plugins/`. Plugins run with the same access as the bot, so only load ones you trust.

## Development

```
npm install
npm test            # Build and run the tests against a fake RCON server
npm run coverage    # The same, with a coverage report
npm start -- config.yaml
```

## License

[MIT](LICENSE.md)
