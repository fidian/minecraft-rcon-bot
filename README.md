# minecraft-rcon-bot

A bot for Minecraft servers. It connects over RCON, watches players by polling the server, and sends commands when something happens, such as a player joining, dying, or going AFK. It works with any server, including vanilla, and needs no mods.

## Setup

Requires Node.js 22 or newer.

1. Turn on RCON in the server's `server.properties`: set `enable-rcon=true`, `rcon.port`, and a strong `rcon.password`.
2. Install the bot: `npm install -g minecraft-rcon-bot`
3. Write a `config.yaml`, described below.

RCON gives full control of the server and is not encrypted, password included. Keep the port off the internet by running the bot on the same machine or a trusted network. The configuration file contains the password, so make it readable only by you: `chmod 600 config.yaml`

The configuration also decides what code the bot runs, so nobody else may change it. Keep it in a folder that only you can write to, because anyone who can write to the folder can replace the file.

The bot warns at the start when other users can read or write the file, but keeps running. It does not check the folder, and checks nothing on Windows. If root owns the file and the bot reads it through its group (`chmod 640`), there is no warning. If the file belongs to a user other than root or the one that runs the bot, there is always a warning. In a container, this can be your own user outside of it.

Files mounted into a container, such as Kubernetes secrets and config maps, are often readable by everyone inside it. The warning is harmless when nothing else runs in the container. To avoid it in Kubernetes, set `defaultMode: 0400` for the volume. Its files belong to root, so if the bot runs as another user, also set `fsGroup` in the pod's `securityContext` to let the bot read them.

## Running

```
minecraft-rcon-bot config.yaml
```

When the connection drops, the bot tries again (`retryConnectionAttempts` times, waiting `reconnectDelayDuration` between attempts) and then exits with code 1. A wrong password counts as a failed attempt. Set `DEBUG=*` to see everything it does. That output includes every command and response.

The exit code is 1 when the bot gives up or can't start, for example because of a mistake in the configuration. It is 0 when you stop it with Ctrl-C or SIGTERM, unless it had already given up. Service managers that restart on failure, such as systemd with `Restart=on-failure` or Docker with `--restart on-failure`, therefore start the bot again after it gives up, and keep doing so while the Minecraft server is off. With systemd, `RestartSec=60` adds a pause. With Docker, `--restart on-failure:10` limits the number of restarts.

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

Minecraft accepts at most 1,446 bytes per command and closes the connection when it gets more. Most characters take 1 byte, but `é` takes 2 and an emoji takes 4. The bot does not send longer commands. It prints an error and skips the rest of that list, as it does when any command in a list fails. Commands in the configuration that are too long even without their placeholders are also reported at the start.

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

Player names are placed into commands, so the bot asks the server for account names with `list uuids` and ignores players whose name could be false or unsafe. See [player-list](docs/player-list.md) for the rules and for what a nickname plugin can still do.

If you use Floodgate, keep its `username-prefix`. With an empty prefix, a Bedrock Edition player can have the same name as a Java Edition player, and the bot would treat one as the other.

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

`bot.command()` returns a promise, which fails when the command does. Always handle that with `.catch()`, or the bot crashes. While there is no connection, commands fail after a second with the code `BOT_CONTROL_NOT_CONNECTED`. Better wait for the `connected` event before trying again.

When the bot gives up, it emits `shutdown`. Clear your timers and close your files then. Whatever is still running after 2 seconds is cut off.

## Upgrading to 2.0

* The exit code is 1 after the bot gives up. It was 0, so a service manager that restarts on failure now starts the bot again. See [Running](#running).
* The exit code is 0 after Ctrl-C or SIGTERM. Before, the signal ended the process, which shells report as 130 or 143.
* Players are listed by account name instead of by the name shown in the game. Players with a nickname or a team prefix, who may have been ignored before, now get commands.
* Players whose account name has unusual characters are ignored, such as `foo-bar` on an offline-mode server. See [player-list](docs/player-list.md) for the rules.
* For plugins: commands fail after a second while there is no connection. Before, they waited for the timeout and could hold up other commands after a reconnect.

## Development

```
npm install
npm test            # Build and run the tests against a fake RCON server
npm run coverage    # The same, with a coverage report
npm start -- config.yaml
```

## License

[MIT](LICENSE.md)
