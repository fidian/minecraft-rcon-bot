import {
    BotControl,
    parseDuration,
    parseSnbtDataResponse,
    z,
} from '../lib/bot-control.js';

export interface PlayerPositionUpdate {
    player: string;
    x: number;
    y: number;
    z: number;
    dimension: string;
}

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-position');
    // The value identifies one visit, so that a player who leaves and quickly
    // rejoins does not end up with two polling loops.
    const playersOnline = new Map<string, symbol>();
    const Config = z.object({
        updateIntervalDuration: z
            .string()
            .optional()
            .default('2s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-list:join', ({ player }) => {
        const visit = Symbol(player);
        playersOnline.set(player, visit);
        debug('Watching player location: %s', player);
        watchPlayerLocation(player, visit);
    });
    botControl.on('player-list:leave', ({ player }) => {
        debug('Stopped watching player location: %s', player);
        playersOnline.delete(player);
    });

    function watchPlayerLocationAgain(
        player: string,
        visit: symbol,
        lastPosUpdate?: PlayerPositionUpdate,
    ) {
        setTimeout(
            () => watchPlayerLocation(player, visit, lastPosUpdate),
            config.updateIntervalDuration,
        );
    }

    async function watchPlayerLocation(
        player: string,
        visit: symbol,
        lastPosUpdate?: PlayerPositionUpdate,
    ) {
        if (playersOnline.get(player) !== visit) {
            // Stop updating
            return;
        }

        // Sample result:
        // fidian has the following entity data: [633.6739165809912d, 64.0d, -20.024974548393814d]
        const pos = await botControl
            .command(`data get entity ${player} Pos`)
            .then(parseSnbtDataResponse)
            .then((res) => {
                // Only capture integers
                const [x, y, z] = res.list.map((item: { double: number }) =>
                    Math.floor(item.double),
                );

                return [x, y, z].every(Number.isFinite) ? { x, y, z } : null;
            })
            .catch(() => null);

        if (playersOnline.get(player) !== visit) {
            // Stop updating
            return;
        }

        // Sample result:
        // fidian has the following entity data: "minecraft:overworld"
        const dimension = await botControl
            .command(`data get entity ${player} Dimension`)
            .then(parseSnbtDataResponse)
            .then((res) => res.string)
            .catch(() => null);

        if (playersOnline.get(player) !== visit) {
            // Stop updating
            return;
        }

        if (!pos || !dimension) {
            debug('Failed to get position or dimension for player %s', player);
            watchPlayerLocationAgain(player, visit, lastPosUpdate);
            return;
        }

        const { x, y, z } = pos;

        if (
            lastPosUpdate?.x === x &&
            lastPosUpdate?.y === y &&
            lastPosUpdate?.z === z &&
            lastPosUpdate?.dimension === dimension
        ) {
            debug('Player %s position unchanged, skipping update', player);
        } else {
            debug(
                'Player %s position: x=%d, y=%d, z=%d, dimension=%s',
                player,
                x,
                y,
                z,
                dimension,
            );
            lastPosUpdate = {
                player,
                x,
                y,
                z,
                dimension,
            };
            botControl.emit('player-position:update', lastPosUpdate);
        }

        watchPlayerLocationAgain(player, visit, lastPosUpdate);
    }
}
