import { BotControl, CommandSequenceSchema, z } from '../lib/bot-control.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('initialize-commands');
    const Config = z.object({
        initializeCommands: CommandSequenceSchema,
    });
    const config = Config.parse(configUntrusted);

    botControl.on('connected', () => {
        debug('Issuing initialization commands');
        botControl
            .commandSequence(config.initializeCommands, {
                debug,
            })
            .catch(() => {});
    });
}
