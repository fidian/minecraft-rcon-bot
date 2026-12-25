import { BotEvents } from './bot-events.js';
import { EventEmitter } from 'node:events';
import debug from 'debug';
import z from 'zod';
import parseDurationReal from 'parse-duration-ms';
import { Nbt } from 'mca-json';
import TypedEmitter from 'typed-emitter';

const parseDurationDebug = debug('parseDuration');
function parseDuration(durationStr: string): number {
    const duration = parseDurationReal(durationStr);
    parseDurationDebug('Parsed duration: %o', {
        input: durationStr,
        result: duration,
    });

    if (typeof duration !== 'number' || isNaN(duration) || duration < 0) {
        throw new Error(`Invalid duration string: ${durationStr}`);
    }

    return duration;
}

const parseSnbtDataDebug = debug('parseSnbtDataResponse');
function parseSnbtDataResponse(snbt: string) {
    // Look for and remove any text before ": ", which is supplied by commands
    // like "data get".
    //
    // Examples:
    // X has the following entity data: "..."
    // X has the following entyty data: {...}
    const noPrefix = snbt.replace(/^[^:]+:\s+/, '');
    parseSnbtDataDebug('%o', { snbt, noPrefix });

    try {
        const nbt = Nbt.fromSnbt(noPrefix);
        const obj = nbt.toObject();
        parseSnbtDataDebug('Parsed SNBT data: %o', obj);
        return obj;
    } catch (err) {
        parseSnbtDataDebug('Error parsing SNBT data: %o', { snbt, error: err });
        throw new Error(`Failed to parse SNBT data: ${snbt}`, { cause: err });
    }
}

// The server reads a request into a buffer of 1460 bytes and closes the
// connection when it does not fit. The length, request ID, and type take 4
// bytes each, and there are 2 null terminators.
export const MAX_COMMAND_BYTES = 1460 - 4 - 4 - 4 - 2;

const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * Describes why a command is too long to send, or returns null if it is not.
 */
export function commandLengthProblem(command: string): string | null {
    const bytes = Buffer.byteLength(command, 'utf8');

    if (bytes <= MAX_COMMAND_BYTES) {
        return null;
    }

    return `Command is too long: ${bytes} bytes, but Minecraft accepts at most ${MAX_COMMAND_BYTES}. It starts with: ${command.slice(0, 40)}`;
}

export { parseDuration, parseSnbtDataResponse, z };

export type CommandSequence = z.output<typeof CommandSequenceSchema>;

export const CommandSequenceSchema = z
    .array(z.union([z.string(), z.number(), z.function()]))
    .transform((items) => {
        // Tell about hopeless commands at the start instead of when they are
        // used. Placeholders are left out as their values are not known yet.
        for (const item of items) {
            if (typeof item === 'string') {
                const problem = commandLengthProblem(
                    item.replace(PLACEHOLDER, ''),
                );

                if (problem) {
                    console.error(`Error in config: ${problem}`);
                }
            }
        }

        return items;
    });

interface CommandSequenceOptions {
    debug: debug.Debugger;
    parameters: Record<string, string | number>;
    guard: () => boolean | Promise<boolean>;
}

interface CommandInfo {
    command: string; // The command sent to the server
    reject: (reason?: any) => void; // On error, reject this promise
    requestId: number; // The unique request ID for this command
    resolve: (value: string) => void; // On success, resolve this promise with the response
    response: string; // Accumulated response from the server
    singlePacket: boolean; // True if it's certain that the response will be a single packet
    timeout: NodeJS.Timeout | null; // Timeout handle for the command, null if it elapsed
    timeoutMs: number; // Timeout duration in milliseconds
}

interface CommandOptions {
    singlePacket: boolean;
    timeoutMs: number;
}

export class BotControl {
    commandTimeoutMs = 10000;
    refusalDelayMs = 1000; // Before the promise of a command that can not be sent rejects
    private activeListeners = 0;
    private connected = false; // Logged in and able to send commands
    private debug = this.debugLogger('bot-control');
    private events = new EventEmitter() as TypedEmitter.default<BotEvents>;
    private inFlightCommand: CommandInfo | null = null; // Sent but not received any response
    private lastCommand: CommandInfo | null = null; // Received at least one packet but not yet resolved
    private lastRequestId = 0;
    private queuedCommands: CommandInfo[] = [];
    private refusals = new Set<NodeJS.Timeout>(); // Rejections that are waiting
    private stopping = false;

    constructor() {
        this.on('ready', () => {
            this.initialize();
        });
        // These come before the listeners of any plugin, so plugins always see
        // the right state.
        this.on('rcon:authenticate', () => {
            this.connected = true;
        });
        this.on('rcon:disconnect', () => {
            this.connected = false;
        });
        // From now on, refused commands must not keep the process alive.
        this.on('shutdown', () => {
            this.stopping = true;
            this.refusals.forEach((timer) => timer.unref());
        });
    }

    /**
     * Clears the command queue and rejects all pending commands with a cancellation error.
     */
    clearCommandQueue() {
        this.debug(
            'Clearing command queue with %d pending commands',
            this.queuedCommands.length,
        );
        const pending = new Set(this.queuedCommands);

        // Commands already sent will never get a response on a new connection.
        for (const commandInfo of [this.lastCommand, this.inFlightCommand]) {
            if (commandInfo) {
                pending.add(commandInfo);
            }
        }

        for (const commandInfo of pending) {
            const err: NodeJS.ErrnoException = new Error(
                'Command cancelled due to disconnection',
            );
            err.code = 'BOT_CONTROL_COMMAND_CANCELLED';
            err.cause = commandInfo;
            commandInfo.reject(err);
            if (commandInfo.timeout) {
                clearTimeout(commandInfo.timeout);
            }
        }
        this.queuedCommands = [];
        this.inFlightCommand = null;
        this.lastCommand = null;
    }

    /**
     * Issue a command and wait for the whole response from the server or until
     * the timeout expires.
     * @param command The command to execute on the server.
     * @param options Command options.
     * @returns A promise that resolves with the server's response or rejects
     * if the timeout expires. Commands that are too long for the server are
     * rejected without sending them, and so are all commands while there is no
     * connection. These rejections come after a short delay.
     */
    command(
        command: string,
        options?: Partial<CommandOptions>,
    ): Promise<string> {
        const singlePacket = options?.singlePacket ?? false;
        const timeoutMs = options?.timeoutMs ?? this.commandTimeoutMs;

        if (!this.connected) {
            // Not an error in the log, as this can happen many times in a row.
            this.debug('Not connected, rejecting command: %s', command);
            return this.refuse(
                'BOT_CONTROL_NOT_CONNECTED',
                'Command rejected: not connected',
            );
        }

        const problem = commandLengthProblem(command);

        if (problem) {
            // Log it here because the plugins ignore failed commands.
            console.error(`${problem}. Not sent.`);
            return this.refuse('BOT_CONTROL_COMMAND_TOO_LONG', problem);
        }

        return new Promise<string>((resolve, reject) => {
            const commandInfo: CommandInfo = {
                command,
                reject,
                requestId: this.requestId(),
                resolve,
                response: '',
                singlePacket,
                timeout: setTimeout(() => {
                    const err: NodeJS.ErrnoException = new Error('timeout');
                    err.code = 'BOT_CONTROL_TIMEOUT';
                    err.cause = commandInfo;
                    reject(err);
                    this.commandDone(commandInfo);
                }, timeoutMs),
                timeoutMs,
            };
            this.queuedCommands.push(commandInfo);
            this.processQueue();
        });
    }

    /**
     * Runs a list of commands or waits for a specified delay sequentially.
     *
     * Commands never have options
     *
     * @param items An array containing commands, delays, or callbacks.
     * @param parameters Optional string or string-able replacements commands
     * @param guard Optional callback to run before commands. If it returns
     * false, the sequence will stop.
     * @return A promise that resolves when all commands have been processed or
     * rejects if any command fails. If the guard callback returns false, the
     * promise will be resolved.
     */
    async commandSequence(
        items: CommandSequence,
        options: Partial<CommandSequenceOptions> = {},
    ): Promise<void> {
        const debug = options.debug ?? this.debug;
        // Do not modify the original array
        const itemsCopy = [...items];
        debug('Starting command sequence with %d items', itemsCopy.length);

        const runItem = async (): Promise<any> => {
            const thisItem = itemsCopy.shift();

            if (typeof thisItem === 'number') {
                debug('Delaying: %d', thisItem);
                await new Promise((resolve) => setTimeout(resolve, thisItem));
            } else if (typeof thisItem === 'function') {
                debug('Running callback item');
                await thisItem();
            } else if (typeof thisItem === 'string') {
                const command = this.commandTemplate(
                    thisItem,
                    options.parameters || {},
                );
                debug('Running command item: %s', command);

                if (options.guard && !(await options.guard())) {
                    debug('Guard condition failed, stopping command sequence');
                    return;
                }

                await this.command(command);
            } else {
                debug('Unknown item type, skipping: %o', thisItem);
            }

            if (itemsCopy.length) {
                return runItem();
            }
        };

        return runItem();
    }

    /**
     * Swap parameters in a command string. Does not issue the command.
     *
     * @param command The command string with placeholders in the form {key}.
     * @param parameters An object mapping keys to their replacement values.
     * @returns The command string with placeholders replaced by their corresponding values.
     */
    commandTemplate(
        command: string,
        parameters: Record<string, string | number>,
    ): string {
        return command.replace(PLACEHOLDER, (match, key) => {
            key = key.trim();

            return Object.hasOwn(parameters, key)
                ? `${parameters[key]}`
                : match;
        });
    }

    /**
     * Returns a debug logger for the given namespace.
     * @param namespace The namespace for the debug logger (e.g.,
     * 'lib:load-config' or 'plugin:connect-to-server').
     * @returns A debug logger instance.
     */
    debugLogger(namespace: string): debug.Debugger {
        this.debug?.('Creating debug logger for namespace: %s', namespace);
        return debug(`${namespace}`);
    }

    /**
     * Emits an event with the specified name and arguments.
     * @param event The name of the event to emit.
     * @param args The arguments to pass to the event listeners.
     */
    emit<T extends keyof BotEvents>(
        event: T,
        ...args: Parameters<BotEvents[T]>
    ): void {
        this.debug('Emitting event: %s, %o', event, args);
        this.events.emit(event, ...args);
    }

    /**
     * Removes an event listener for the specified event.
     * @param event The name of the event to stop listening for.
     * @param listener The callback function that was previously attached as a
     * listener for the event.
     */
    off<T extends keyof BotEvents>(event: T, listener: BotEvents[T]): void {
        this.debug('Removing listener for event: %s', event);
        this.events.off(event, listener);
        this.updateStats();
    }

    /**
     * Attach an event listener and return a function to remove it.
     * @param event The name of the event to listen for.
     * @param listener The callback function to invoke when the event is emitted.
     * @returns A function that, when called, will remove the attached event listener.
     */
    on<T extends keyof BotEvents>(event: T, listener: BotEvents[T]) {
        this.debug('Attaching listener for event: %s', event);
        this.events.on(event, listener);
        this.updateStats();

        return () => this.off(event, listener);
    }

    requestId(): number {
        this.lastRequestId = (this.lastRequestId + 1) % 2147483648;

        return this.lastRequestId;
    }

    processQueue() {
        while (!this.inFlightCommand && this.queuedCommands.length > 0) {
            const commandInfo = this.queuedCommands.shift()!;
            this.inFlightCommand = commandInfo;
            this.emit('rcon:request', {
                requestId: commandInfo.requestId,
                body: commandInfo.command,
            });
        }
    }

    /**
     * Rejects after a delay. A plugin that tries again right after a failure
     * would otherwise never let the bot do anything else, such as connecting.
     */
    private refuse(code: string, message: string): Promise<never> {
        const err: NodeJS.ErrnoException = new Error(message);
        err.code = code;

        return new Promise((_, reject) => {
            const timer = setTimeout(() => {
                this.refusals.delete(timer);
                reject(err);
            }, this.refusalDelayMs);
            this.refusals.add(timer);

            // Before that, a plugin can wait for this while it is set up, when
            // nothing else keeps the process alive yet.
            if (this.stopping) {
                timer.unref();
            }
        });
    }

    // Call this after a command is done (either resolved or rejected)
    private commandDone(commandInfo: CommandInfo) {
        if (commandInfo.timeout) {
            clearTimeout(commandInfo.timeout);
        }

        commandInfo.timeout = null;
        this.queuedCommands = this.queuedCommands.filter(
            (cmd) => cmd !== commandInfo,
        );

        if (this.inFlightCommand === commandInfo) {
            this.inFlightCommand = null;
        }

        if (this.lastCommand === commandInfo) {
            this.lastCommand = null;
        }

        this.processQueue();
    }

    private initialize() {
        this.updateStats();
        this.on(
            `rcon:response`,
            (response: { requestId: number; body: string }) => {
                if (!this.inFlightCommand) {
                    this.debug(
                        'Received response for requestId %d but no command is in flight',
                        response.requestId,
                    );
                    return;
                }

                if (response.requestId === this.lastCommand?.requestId) {
                    this.debug(
                        'Continuing last response for requestId %d: %s',
                        response.requestId,
                        response.body,
                    );
                    this.lastCommand.response += response.body;
                    return;
                }

                if (response.requestId === this.inFlightCommand.requestId) {
                    this.debug('Marking last packet as complete');

                    if (this.lastCommand) {
                        this.lastCommand.resolve(this.lastCommand.response);
                        this.commandDone(this.lastCommand);
                    }

                    this.lastCommand = this.inFlightCommand;
                    this.inFlightCommand = null;
                    this.processQueue();

                    if (
                        !this.inFlightCommand &&
                        !this.lastCommand.singlePacket
                    ) {
                        // In order to guarantee that we know the end of the response,
                        // send another command that's guaranteed to have a
                        // single-packet response.
                        this.debug(
                            'Issuing follow-up single-packet command for requestId %d',
                            response.requestId,
                        );

                        // Remember which command this is for. By the time
                        // this fails, lastCommand may have changed.
                        const waiting = this.lastCommand;
                        this.command('seed', { singlePacket: true }).catch(
                            () => {
                                const err: NodeJS.ErrnoException = new Error(
                                    'Failed to execute follow-up command',
                                );
                                err.code = 'BOT_CONTROL_FOLLOW_UP_FAILED';
                                err.cause = waiting;
                                waiting.reject(err);
                                this.commandDone(waiting);
                            },
                        );
                    }
                }

                if (this.lastCommand?.requestId === response.requestId) {
                    if (this.lastCommand.singlePacket) {
                        this.debug(
                            'Received single-packet response for requestId %d: %s',
                            response.requestId,
                            response.body,
                        );
                        this.lastCommand.resolve(response.body);
                        this.commandDone(this.lastCommand);
                    } else {
                        this.debug(
                            'First packet of response for requestId %d: %s',
                            response.requestId,
                            response.body,
                        );
                        this.lastCommand.response += response.body;
                    }
                }
            },
        );
    }

    private updateStats() {
        this.activeListeners = 0;
        for (const eventName of this.events.eventNames() as (keyof BotEvents)[]) {
            this.activeListeners += this.events.listenerCount(eventName);
        }
        this.debug('Updated active listeners count: %d', this.activeListeners);
        this.emit('stats:update', {
            'bot-control:activeListeners': this.activeListeners,
        });
    }
}
