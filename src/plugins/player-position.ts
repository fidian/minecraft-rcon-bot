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
    const playersOnline = new Set<string>();
    const Config = z.object({
        updateIntervalDuration: z
            .string()
            .optional()
            .default('2s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-list:join', ({ player }) => {
        playersOnline.add(player);
        debug('Watching player location: %s', player);
        watchPlayerLocation(player);
    });
    botControl.on('player-list:leave', ({ player }) => {
        debug('Stopped watching player location: %s', player);
        playersOnline.delete(player);
    });

    function watchPlayerLocationAgain(
        player: string,
        lastPosUpdate?: PlayerPositionUpdate,
    ) {
        setTimeout(
            () => watchPlayerLocation(player, lastPosUpdate),
            config.updateIntervalDuration,
        );
    }

    async function watchPlayerLocation(
        player: string,
        lastPosUpdate?: PlayerPositionUpdate,
    ) {
        if (!playersOnline.has(player)) {
            // Stop updating
            return;
        }

        // Sample result:
        // fidian has the following entity data: [633.6739165809912d, 64.0d, -20.024974548393814d]
        const pos = await botControl
            .command(`data get entity ${player} Pos`)
            .then(parseSnbtDataResponse)
            .catch(() => null);

        if (!playersOnline.has(player)) {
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

        if (!pos || !dimension) {
            debug('Failed to get position or dimension for player %s', player);
            watchPlayerLocationAgain(player, lastPosUpdate);
            return;
        }

        // Only capture integers
        const x = Math.floor(pos.list[0].double);
        const y = Math.floor(pos.list[1].double);
        const z = Math.floor(pos.list[2].double);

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

        watchPlayerLocationAgain(player, lastPosUpdate);
    }
}
