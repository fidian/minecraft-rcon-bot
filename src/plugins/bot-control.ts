/**
 * Expose configuration for the BotControl object.
 */

import { BotControl, parseDuration, z } from '../lib/bot-control.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('bot-control');
    const Config = z.object({
        commandTimeoutDuration: z
            .string()
            .optional()
            .default('10s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    if (typeof config.commandTimeoutDuration === 'number') {
        debug(
            'Setting command timeout to %d ms',
            config.commandTimeoutDuration,
        );
        botControl.commandTimeoutMs = config.commandTimeoutDuration;
    }

    botControl.on('rcon:authenticate', () => {
        botControl.emit('connected');
    });
    botControl.on('rcon:disconnect', () => {
        botControl.clearCommandQueue();
        botControl.emit('disconnected');
    });
}
