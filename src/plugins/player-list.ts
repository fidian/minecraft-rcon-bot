import { BotControl, parseDuration, z } from '../lib/bot-control.js';
import { parsePlayerIds } from '../lib/player-ids.js';
import { isSafePlayerName } from '../lib/player-name.js';

// Shows nicknames and team prefixes, so it is only the last resort.
const LIST_WITHOUT_IDS = 'list';

// In order of preference. Plugins such as EssentialsX replace "list" with their
// own. The prefix gets the original on servers that support plugins.
const LIST_COMMANDS = ['list uuids', 'minecraft:list uuids', LIST_WITHOUT_IDS];

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-list');
    // Name to unique ID. The ID is empty when the server does not list them.
    const playersOnline = new Map<string, string>();
    const Config = z.object({
        updateIntervalDuration: z
            .string()
            .optional()
            .default('2s')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);
    let pollTimeout: ReturnType<typeof setTimeout> | null = null;
    // Identifies the current connection so responses from old ones are ignored.
    let session = 0;
    // The command that works on this connection, once that is known.
    let listCommand: string | null = null;
    let ignoredNames = new Set<string>();

    function warnAboutIgnored(ignored: Map<string, string>) {
        const names = new Set(ignored.keys());

        for (const name of names.difference(ignoredNames)) {
            console.warn(
                `Ignoring player ${JSON.stringify(name)}: ${ignored.get(name)}`,
            );
        }

        ignoredNames = names;
    }

    function parsePlayerNames(response: string): Map<string, string> | null {
        if (!response.includes(':')) {
            return null;
        }

        // Everything after the first colon. A name could contain a colon, so
        // do not cut the list short at the second one.
        const list = response.slice(response.indexOf(':') + 1);
        const names = list
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
        warnAboutIgnored(
            new Map(
                names
                    .filter((p) => !isSafePlayerName(p))
                    .map((p) => [p, 'unsafe name']),
            ),
        );

        return new Map(names.filter(isSafePlayerName).map((p) => [p, '']));
    }

    // Returns the players by name, or null when nothing was learned.
    async function fetchPlayers(
        pollSession: number,
    ): Promise<Map<string, string> | null> {
        for (const command of listCommand ? [listCommand] : LIST_COMMANDS) {
            const response = await botControl
                .command(command)
                .catch(() => null);

            if (response === null || pollSession !== session) {
                // A failure says nothing about what the server supports.
                return null;
            }

            debug('Received response to "%s": %s', command, response);

            if (command === LIST_WITHOUT_IDS) {
                const names = parsePlayerNames(response);

                if (names && !listCommand) {
                    listCommand = command;
                    console.warn(
                        'Warning: the server does not list unique IDs of players. A player whose nickname is the name of another player can not be detected.',
                    );
                }

                return names;
            }

            const result = parsePlayerIds(response);

            if (result) {
                if (result.players.size || result.ignored.size) {
                    // An empty list does not show if there would be IDs. Once
                    // there are, never go back to a list without them.
                    listCommand = command;
                }

                warnAboutIgnored(result.ignored);
                return result.players;
            }
        }

        return null;
    }

    async function pollPlayerList(pollSession: number) {
        const newPlayersOnline = await fetchPlayers(pollSession);

        if (pollSession !== session) {
            // Disconnected while waiting, so we should ignore this response
            return;
        }

        if (newPlayersOnline === null) {
            debug('Failed to get player list');
        } else {
            let changed = false;

            for (const [player, id] of playersOnline) {
                if (newPlayersOnline.get(player) === id) {
                    continue;
                }

                debug(`Player left: ${player}`);
                playersOnline.delete(player);
                botControl.emit('player-list:leave', { player });
                changed = true;
                console.log(`Player left: ${player}`);
            }

            for (const [player, id] of newPlayersOnline) {
                if (playersOnline.has(player)) {
                    continue;
                }

                debug(`Player joined: ${player}`);
                playersOnline.set(player, id);
                botControl.emit('player-list:join', { player });
                changed = true;
                console.log(`Player joined: ${player}`);
            }

            if (changed) {
                emitStats();
            }
        }

        pollTimeout = setTimeout(
            () => pollPlayerList(pollSession),
            config.updateIntervalDuration,
        );
    }

    function emitStats() {
        botControl.emit('stats:update', {
            'player-list:online': playersOnline.size,
        });
    }

    botControl.on('connected', () => {
        listCommand = null;
        pollPlayerList(++session);
        emitStats();
    });
    botControl.on('disconnected', () => {
        session++;

        if (pollTimeout) {
            clearTimeout(pollTimeout);
            pollTimeout = null;
        }

        for (const player of playersOnline.keys()) {
            botControl.emit('player-list:leave', { player });
        }

        playersOnline.clear();
        emitStats();
    });
}
