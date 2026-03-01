import { BotControl, CommandSequenceSchema, z } from '../lib/bot-control.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('death-commands');
    const Config = z.object({
        deathCommands: CommandSequenceSchema,
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-death', ({ dimension, player, x, y, z }) => {
        debug('Issuing commands for player death: %s', player);
        botControl
            .commandSequence(config.deathCommands, {
                debug: botControl.debugLogger(`death-commands:${player}:death`),
                parameters: {
                    DIMENSION: dimension,
                    PLAYER: player,
                    X: x,
                    Y: y,
                    Z: z,
                },
            })
            .catch(() => {});
    });
}
