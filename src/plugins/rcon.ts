import {
    BotControl,
    commandLengthProblem,
    parseDuration,
    z,
} from '../lib/bot-control.js';
import { Socket } from 'node:net';

enum PacketType {
    ERROR = -1,
    RESPONSE = 0,
    COMMAND = 2, // Also auth response
    LOGIN = 3,
}

// Minecraft uses this request ID to report a failed login.
const AUTH_FAILED_ID = -1;

// Request ID + type + two null terminators.
const MIN_PACKET_LENGTH = 10;

// Servers split responses into packets of about 4 KB, so this is generous. It
// stops a broken or hostile server from filling up memory.
const MAX_PACKET_LENGTH = 1024 * 1024;

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('rcon');
    const Config = z.object({
        host: z.string(),
        password: z.string(),
        port: z.number().optional().default(25575),
        reconnectDelayDuration: z
            .string()
            .optional()
            .default('15s')
            .transform(parseDuration),
        retryConnectionAttempts: z.number().optional().default(5),
        timeoutDuration: z
            .string()
            .optional()
            .default('5s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    let authenticated = false;
    let connected = false;
    let disconnected = true; // True once the current socket is finished
    let socket: Socket;
    let authRequestId: number | null = null;
    let packetsSent = 0;
    let packetsReceived = 0;
    let carryoverBuffer = Buffer.alloc(0);
    let retryConnectionAttempts = 0;
    let authTimeout: ReturnType<typeof setTimeout> | undefined;

    debug('Plugin loaded');

    function emitStatus() {
        botControl.emit('stats:update', {
            'rcon:authenticated': authenticated,
            'rcon:connected': connected,
            'rcon:packetsSent': packetsSent,
            'rcon:packetsReceived': packetsReceived,
        });
    }

    function sendPacket(
        requestId: number,
        type: PacketType,
        body: string,
        suppressLog = false,
    ) {
        // Packet:
        //     4 bytes: length of the packet (excluding these 4 bytes)
        //     4 bytes: request ID (client-generated, can be used to match responses)
        //     4 bytes: packet type (2 for command, 3 for login, 0 for response, -1 for error)
        //     N bytes: body (UTF-8 encoded string)
        //     2 bytes: null terminators (0x00 0x00)
        const bodyBuffer = Buffer.from(body, 'utf8');

        // requestId + type + body (null terminated string) + extra null
        const packetLength = 4 + 4 + bodyBuffer.length + 2;
        const buffer = Buffer.alloc(4 + packetLength);
        buffer.writeInt32LE(packetLength, 0);
        buffer.writeInt32LE(requestId, 4);
        buffer.writeInt32LE(type, 8);
        bodyBuffer.copy(buffer, 12);
        buffer.writeInt16LE(0, 12 + bodyBuffer.length); // Null terminators

        if (!suppressLog) {
            debug(`Send packet (${type}) [${requestId}]: ${body}`);
        }

        socket.write(buffer);
        packetsSent++;
        emitStatus();

        return requestId;
    }

    function disconnect() {
        if (disconnected) {
            // Several socket events can report the same lost connection.
            return;
        }

        console.log('Disconnecting from server');
        disconnected = true;
        connected = false;
        authenticated = false;
        carryoverBuffer = Buffer.alloc(0);
        clearTimeout(authTimeout);
        socket.destroy();
        emitStatus();
        botControl.emit('rcon:disconnect');
    }

    function parsePacket(buffer: Buffer): number {
        if (buffer.length < 4) {
            return 0; // Not enough data to read packet length
        }

        const packetLength = buffer.readInt32LE(0);

        if (
            packetLength < MIN_PACKET_LENGTH ||
            packetLength > MAX_PACKET_LENGTH
        ) {
            botControl.emit(
                'rcon:error',
                new Error(`Received invalid packet length ${packetLength}`),
            );
            disconnect();
            return 0;
        }

        if (buffer.length < 4 + packetLength) {
            return 0; // Not enough data to read the full packet
        }

        const requestId = buffer.readInt32LE(4);
        const type = buffer.readInt32LE(8);
        const body = buffer.subarray(12, 4 + packetLength - 2).toString('utf8');
        debug(`Receive packet (${type}) [${requestId}]: ${body}`);
        packetsReceived++;
        emitStatus();

        switch (type) {
            case PacketType.COMMAND:
                // Server only sends "command" as a response to login
                if (authRequestId !== null && requestId === AUTH_FAILED_ID) {
                    botControl.emit(
                        'rcon:error',
                        new Error('Authentication failed - invalid password'),
                    );
                    disconnect();
                } else if (authRequestId !== requestId) {
                    botControl.emit(
                        'rcon:error',
                        new Error(
                            'Received command packet with unexpected requestId',
                        ),
                    );
                    disconnect();
                } else {
                    console.log('Authentication successful');
                    debug('Authentication successful');
                    authenticated = true;
                    authRequestId = null;
                    retryConnectionAttempts = 0;
                    clearTimeout(authTimeout);
                    emitStatus();
                    botControl.emit('rcon:authenticate');
                }
                break;

            case PacketType.ERROR:
                if (authRequestId === requestId) {
                    botControl.emit(
                        'rcon:error',
                        new Error('Authentication failed - invalid password'),
                    );
                    disconnect();
                } else {
                    botControl.emit(
                        'rcon:error',
                        new Error(
                            `Received error packet with requestId ${requestId}: ${body}`,
                        ),
                    );
                    disconnect();
                }

                break;

            case PacketType.RESPONSE:
                botControl.emit('rcon:response', { requestId, body });
                break;

            default:
                botControl.emit(
                    'rcon:error',
                    new Error(`Received packet with unknown type ${type}`),
                );
                disconnect();
                break;
        }

        return packetLength + 4; // Total bytes consumed (length field + packet)
    }

    botControl.on('rcon:error', (err) => {
        console.error('RCON error:', err);
    });
    botControl.on('rcon:connect', () => {
        console.log('Connected to server, authenticating...');
        debug(
            'Setting up timeout for authentication: %d',
            config.timeoutDuration,
        );
        authTimeout = setTimeout(() => {
            debug('Authentication timeout elapsed');
            botControl.emit('rcon:error', new Error('Authentication timeout'));
            disconnect();
        }, config.timeoutDuration);
    });
    botControl.on('rcon:disconnect', () => {
        debug('Disconnected from server');
        if (retryConnectionAttempts < config.retryConnectionAttempts) {
            console.log(
                'Disconnected from server, will reconnect in %d seconds...',
                config.reconnectDelayDuration / 1000,
            );
            retryConnectionAttempts++;

            setTimeout(() => {
                console.log(
                    `Reconnecting attempt ${retryConnectionAttempts} of ${config.retryConnectionAttempts}...`,
                );
                debug('Attempting to reconnect...');
                botControl.emit('rcon:start');
            }, config.reconnectDelayDuration);
        } else {
            console.log(
                'Disconnected from server and retries exhausted. Shutdown.',
            );
            botControl.emit('shutdown');
        }
    });
    botControl.on('rcon:request', (payload) => {
        if (!connected) {
            botControl.emit(
                'rcon:error',
                new Error('Cannot send body: not connected'),
            );
            return;
        }
        if (!authenticated) {
            botControl.emit(
                'rcon:error',
                new Error('Cannot send body: not authenticated'),
            );
            return;
        }

        // For plugins that do not use botControl.command(). Sending it would
        // end the connection.
        const problem = commandLengthProblem(payload.body);

        if (problem) {
            botControl.emit('rcon:error', new Error(problem));
            return;
        }

        sendPacket(payload.requestId, PacketType.COMMAND, payload.body);
    });
    botControl.on('ready', () => {
        emitStatus();
        botControl.emit('rcon:start');
    });
    botControl.on('rcon:start', () => {
        console.log(`Connecting to server ${config.host}:${config.port}...`);
        debug('Connecting to server: %s:%d', config.host, config.port);
        const thisSocket = new Socket();
        socket = thisSocket;
        disconnected = false;
        // Events from an old socket must not affect a newer connection.
        const isCurrent = () => socket === thisSocket && !disconnected;
        socket.on('connect', () => {
            connected = true;
            emitStatus();
            debug('Connected to server, sending authentication packet');
            botControl.emit('rcon:connect');
            authRequestId = botControl.requestId();
            sendPacket(authRequestId, PacketType.LOGIN, config.password, true);
        });
        socket.on('data', (buffer: Buffer) => {
            let fullBuffer = Buffer.concat([carryoverBuffer, buffer]);
            let consumedByteLength: number;

            while (
                isCurrent() &&
                (consumedByteLength = parsePacket(fullBuffer))
            ) {
                fullBuffer = fullBuffer.subarray(consumedByteLength);
            }

            if (isCurrent()) {
                carryoverBuffer = fullBuffer;
            }
        });
        socket.on('end', () => {
            botControl.emit('rcon:end');

            if (isCurrent()) {
                disconnect();
            }
        });
        socket.on('error', (err) => {
            botControl.emit('rcon:error', err);

            if (isCurrent()) {
                disconnect();
            }
        });
        socket.on('close', () => {
            botControl.emit('rcon:close');

            if (isCurrent()) {
                disconnect();
            }
        });
        socket.connect({
            host: config.host,
            port: config.port,
        });
    });
}
