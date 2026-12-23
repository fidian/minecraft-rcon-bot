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

// One stay on the server. Each has its own polling loop, so a player who leaves
// and quickly rejoins does not end up with two.
interface Visit {
    timeout?: ReturnType<typeof setTimeout>;
}

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-death');
    const playersOnline = new Map<string, Visit>();
    const Config = z.object({
        updateIntervalDuration: z
            .string()
            .optional()
            .default('5s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    botControl.on('player-list:join', ({ player }) => {
        debug('Watching player for death detection: %s', player);
        const visit: Visit = {};
        playersOnline.set(player, visit);
        visit.timeout = setTimeout(() => update(player, visit, null, true));
    });
    botControl.on('player-list:leave', ({ player }) => {
        debug('Stopped watching player deaths: %s', player);
        clearTimeout(playersOnline.get(player)?.timeout);
        playersOnline.delete(player);
    });

    // Returns null when the player has never died.
    function parseDeathLocation(response: string): PlayerDeathLocation | null {
        if (response.startsWith('Found no elements matching')) {
            return null;
        }

        const { pos, dimension } = parseSnbtDataResponse(response).compound;
        const [x, y, z] = pos.intArray;

        return { dimension: dimension.string, x, y, z };
    }

    async function update(
        player: string,
        visit: Visit,
        lastDeath: PlayerDeathLocation | null,
        isInitialUpdate: boolean,
    ) {
        function again(death: PlayerDeathLocation | null, isInitial: boolean) {
            visit.timeout = setTimeout(
                () => update(player, visit, death, isInitial),
                config.updateIntervalDuration,
            );
        }

        // Sample result:
        // fidian has the following entity data: {pos: [I; 1170, 61, 47], dimension: "minecraft:overworld"}
        const location = await botControl
            .command(`data get entity ${player} LastDeathLocation`)
            .then(parseDeathLocation)
            .catch(() => undefined);

        if (playersOnline.get(player) !== visit) {
            // Stop updating
            return;
        }

        if (location === undefined) {
            // Nothing was learned. In particular, do not mistake an old death
            // for a new one when the initial update fails.
            debug('Failed to get death location for player %s', player);
            again(lastDeath, isInitialUpdate);
            return;
        }

        if (isInitialUpdate) {
            debug(
                'Obtained initial death location for player %s: %o',
                player,
                location,
            );
        } else if (
            location !== null &&
            (location.x !== lastDeath?.x ||
                location.y !== lastDeath.y ||
                location.z !== lastDeath.z ||
                location.dimension !== lastDeath.dimension)
        ) {
            debug(
                'Player %s has died at a new location (previous: %o, current: %o)',
                player,
                lastDeath,
                location,
            );
            botControl.emit('player-death', { ...location, player });
        }

        again(location, false);
    }
}
