# ../plugins/rcon.js

Defines how to connect to the Minecraft server and coordinates commands sent to the server and the responses received from the server.

## Requires

* Nothing.

## Listens To

* `rcon:connect` - Starts to authenticate with the server when a connection is established.
* `rcon:disconnect` - Resets the client state when the connection is lost for any reason. Initiates a reconnect after a delay.
* `rcon:error` - Unexpected protocol errors will trigger console errors.
* `rcon:request` - This is how other plugins send commands to the server. Commands longer than 1,446 bytes cause an `rcon:error` instead of being sent. The argument is an object with the following properties.
    * `body` - string, the command to send to the server.
    * `requestId` - number, a unique identifier for the command. Use `botControl.command()` or `botControl.commandSequence()` to ensure this is unique and to get a Promise interface for the command.
* `ready` - Starts the connection process to the server when the client is ready.

## Emits

* `rcon:authenticate` - Authentication was successful and the connection to the server is established.
* `rcon:close` - No arguments. Emitted when the client intentionally closes the connection to the server.
* `rcon:connect` - The client connected to the server but has not yet authenticated. No arguments.
* `rcon:disconnect` - No arguments. Emitted when the client loses connection to the server for any reason.
* `rcon:end` - No arguments. Emitted when the client intentionally closes the connection to the server.
* `rcon:error` - Unexpected protocol errors. Emits the Error object as an argument.
* `rcon:response` - A response packet was received from the server. This might be the first packet of a multi-packet response, so do not automatically assume the command is complete. The argument is an object with the following properties.
    * `requestId` - number, the request ID of the packet received from the server.
    * `body` - string, the body of the packet received from the server.
* `shutdown` - No arguments. The last retry failed. The bot stops with exit code 1.
* `rcon:start` - No arguments. Start the connection or reconnection process.
* `stats:update` - Updates the status of the connection to the server. Sends an object with the following properties.
    * `rcon:authenticated` - boolean, true if the client has successfully authenticated with the server.
    * `rcon:connected` - boolean, true if the client is connected to the server.
    * `rcon:packetsSent` - number, count of packets sent to the server since the client started.
    * `rcon:packetsReceived` - number, count of packets received from the server since the client started.

## Configuration

```yaml
- import: "../plugins/rcon.js"
  config:
      host: localhost
      # port: 25575
      password: TopSecretPassword
      # How long to wait before connecting again
      # reconnectDelayDuration: 15s
      # Connection attempts after a failure before the bot shuts down. A
      # successful login resets the count.
      # retryConnectionAttempts: 5
      # timeoutDuration: 5s
```
