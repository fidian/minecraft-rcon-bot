import { BotControl, CommandSequenceSchema, z } from '../lib/bot-control.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-greeting');
    const Config = z.object({
        commands: CommandSequenceSchema,
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-list:join', ({ player }) => {
        debug('Greeting player: %s', player);
        botControl
            .commandSequence(config.commands, {
                debug: botControl.debugLogger(`player-greeting:${player}`),
                parameters: {
                    PLAYER: player,
                },
            })
            .catch(() => {});
    });
}
