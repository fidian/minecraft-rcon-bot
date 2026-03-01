import { BotControl, CommandSequenceSchema, z } from '../lib/bot-control.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('afk-commands');
    const Config = z.object({
        afkCommands: CommandSequenceSchema,
        backCommands: CommandSequenceSchema,
        initCommands: CommandSequenceSchema,
        resetCommands: CommandSequenceSchema,
    });
    const config = Config.parse(configUntrusted);

    botControl.on('connected', () => {
        debug('Connected, intialize AFK module');
        botControl
            .commandSequence(config.initCommands, {
                debug: botControl.debugLogger('afk-commands:init'),
            })
            .catch(() => {});
    });
    botControl.on('player-list:join', ({ player }) => {
        debug('Resetting player for AFK detection');
        botControl
            .commandSequence(config.resetCommands, {
                debug: botControl.debugLogger(`afk-commands:${player}:reset`),
                parameters: {
                    PLAYER: player,
                },
            })
            .catch(() => {});
    });
    botControl.on('player-afk:away', ({ player }) => {
        debug('Player %s is AFK', player);
        botControl
            .commandSequence(config.afkCommands, {
                debug: botControl.debugLogger(`afk-commands:${player}:afk`),
                parameters: {
                    PLAYER: player,
                },
            })
            .catch(() => {});
    });
    botControl.on('player-afk:back', ({ player }) => {
        debug('Player %s is back from AFK', player);
        botControl
            .commandSequence(config.backCommands, {
                debug: botControl.debugLogger(`afk-commands:${player}:back`),
                parameters: {
                    PLAYER: player,
                },
            })
            .catch(() => {});
    });
}
