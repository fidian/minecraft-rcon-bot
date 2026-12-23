import { BotControl, parseDuration, z } from '../lib/bot-control.js';
import { PlayerPositionUpdate } from './player-position.js';

type Timeout = ReturnType<typeof setTimeout>;

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-afk');
    const playersOnline = new Map<string, Timeout>();
    const playersAfk = new Set<string>();
    const Config = z.object({
        afkTimeoutDuration: z
            .string()
            .optional()
            .default('5m')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-list:leave', ({ player }) => {
        debug('Stopped watching player location: %s', player);

        if (playersOnline.has(player)) {
            clearTimeout(playersOnline.get(player));
            playersOnline.delete(player);
        }

        if (playersAfk.delete(player)) {
            updateStats();
        }
    });
    botControl.on(
        'player-position:update',
        (playerPositionUpdate: PlayerPositionUpdate) => {
            const player = playerPositionUpdate.player;
            const timeoutOrNull = playersOnline.get(player);

            if (timeoutOrNull) {
                clearTimeout(playersOnline.get(player));
            }

            if (playersAfk.has(player)) {
                debug('Player %s is back from AFK', player);
                botControl.emit('player-afk:back', { player });
                playersAfk.delete(player);
                updateStats();
            }

            playersOnline.set(
                player,
                setTimeout(() => {
                    console.log(`${player} is AFK`);
                    playersAfk.add(player);
                    debug('Player %s is AFK (no movement detected)', {
                        player: playerPositionUpdate.player,
                    });
                    botControl.emit('player-afk:away', {
                        player,
                    });
                    updateStats();
                }, config.afkTimeoutDuration),
            );
        },
    );

    function updateStats() {
        botControl.emit('stats:update', {
            'player-afk:afkPlayers': playersAfk.size,
        });
    }
}
