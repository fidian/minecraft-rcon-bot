import {
    BotControl,
    parseDuration,
    parseSnbtDataResponse,
    z,
} from '../lib/bot-control.js';

interface PlayerDeathLocation {
    dimension: string;
    x: number;
    y: number;
    z: number;
}

type Timeout = ReturnType<typeof setTimeout>;

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-death');
    const playersOnline = new Map<string, Timeout>();
    const Config = z.object({
        updateIntervalDuration: z
            .string()
            .optional()
            .default('5s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-list:join', async ({ player }) => {
        debug('Watching player for death detection: %s', player);
        playersOnline.set(
            player,
            setTimeout(() => update(player, null, true)),
        );
    });
    botControl.on('player-list:leave', ({ player }) => {
        debug('Stopped watching player deaths: %s', player);

        if (playersOnline.has(player)) {
            clearTimeout(playersOnline.get(player));
            playersOnline.delete(player);
        }
    });

    function watchPlayerDeathAgain(
        player: string,
        lastDeath: PlayerDeathLocation | null,
    ) {
        if (!playersOnline.has(player)) {
            // Stop updating
            return;
        }

        playersOnline.set(
            player,
            setTimeout(
                () => update(player, lastDeath, false),
                config.updateIntervalDuration,
            ),
        );
    }

    async function update(
        player: string,
        lastDeath: PlayerDeathLocation | null,
        isInitialUpdate: boolean,
    ) {
        // Get current death count
        // Sample result:
        // fidian has the following entity data: {pos: [I; 1170, 61, 47], dimension: "minecraft:overworld"}
        const result = await botControl
            .command(`data get entity "${player}" LastDeathLocation`)
            .then(parseSnbtDataResponse)
            .catch(() => null);

        if (!result) {
            debug('Failed to get death location for player %s', player);
            watchPlayerDeathAgain(player, lastDeath);
            return;
        }

        const intArray = result.compound.pos.intArray;
        const playerDeathLocation = {
            dimension: result.compound.dimension.string,
            x: intArray[0],
            y: intArray[1],
            z: intArray[2],
        };

        if (isInitialUpdate) {
            debug(
                'Obtained initial death location for player %s: %o',
                player,
                playerDeathLocation,
            );
            watchPlayerDeathAgain(player, playerDeathLocation);
            return;
        }

        if (
            lastDeath === null ||
            playerDeathLocation.x !== lastDeath.x ||
            playerDeathLocation.y !== lastDeath.y ||
            playerDeathLocation.z !== lastDeath.z ||
            playerDeathLocation.dimension !== lastDeath.dimension
        ) {
            debug(
                'Player %s has died at a new location (previous: %o, current: %o)',
                player,
                lastDeath,
                playerDeathLocation,
            );
            botControl.emit('player-death', {
                ...playerDeathLocation,
                player,
            });
            watchPlayerDeathAgain(player, playerDeathLocation);
            return;
        }

        watchPlayerDeathAgain(player, lastDeath);
    }
}
