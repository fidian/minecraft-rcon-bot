import { BotControl, parseDuration, z } from '../lib/bot-control.js';
import { parsePlayerIds, playerCount } from '../lib/player-ids.js';
import { isSafePlayerName, printable } from '../lib/player-name.js';

// Shows nicknames and team prefixes, so it is only the last resort.
const LIST_WITHOUT_IDS = 'list';

// In order of preference. Plugins such as EssentialsX replace "list" with their
// own. The prefix gets the original on servers that support plugins.
const LISTS_WITH_IDS = ['list uuids', 'minecraft:list uuids'];

// While using the last resort, how often to check if there are IDs after all.
const POLLS_BETWEEN_ID_CHECKS = 30;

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
    let pollsWithoutIds = 0;
    let warnedAboutMissingIds = false;
    let ignoredNames = new Set<string>();

    function warnAboutIgnored(ignored: Map<string, string>) {
        const names = new Set(ignored.keys());

        for (const name of names.difference(ignoredNames)) {
            console.warn(
                `Ignoring player ${printable(name)}: ${ignored.get(name)}`,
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
        async function send(command: string): Promise<string> {
            const response = await botControl.command(command);

            if (pollSession !== session) {
                throw new Error('Disconnected');
            }

            debug('Received response to "%s": %s', command, response);
            return response;
        }

        // The list without IDs, if it is the same as the one with IDs.
        let identicalList: string | undefined;
        // It is not certain yet that the server has no IDs.
        let checkAgain = false;

        if (
            listCommand !== LIST_WITHOUT_IDS ||
            ++pollsWithoutIds % POLLS_BETWEEN_ID_CHECKS === 0
        ) {
            // Start with the one that worked last time.
            const commands = LISTS_WITH_IDS.toSorted(
                (a, b) => Number(b === listCommand) - Number(a === listCommand),
            );

            for (const command of commands) {
                const response = await send(command);
                const result = parsePlayerIds(response);

                const isLocked = command === listCommand;

                if (result?.complete) {
                    // An empty list does not show if there would be IDs.
                    const isEmpty =
                        !result.players.size && !result.ignored.size;

                    if (isEmpty || (isLocked && !result.joined)) {
                        warnAboutIgnored(result.ignored);
                        return result.players;
                    }
                } else if (!isLocked || playerCount(response) === null) {
                    continue;
                }

                // Servers can ignore "uuids", and a nickname can contain an ID.
                // Then the list is the same without "uuids". Ask again to be
                // sure that nothing changed meanwhile.
                const plain = await send(command.replace(' uuids', ''));

                if (playerCount(plain) === null) {
                    checkAgain = true;
                    continue;
                }

                if (
                    playerCount(plain) !== playerCount(response) ||
                    (await send(command)) !== response
                ) {
                    return null;
                }

                if (plain === response) {
                    identicalList ??= plain;

                    if (isLocked) {
                        // A nickname changed at the wrong moment and made it
                        // look like there were IDs.
                        listCommand = null;
                    }
                } else if (result?.complete) {
                    // From now on, never go back to a list without IDs, unless
                    // it turns out that "uuids" makes no difference.
                    listCommand = command;
                    warnAboutIgnored(result.ignored);
                    return result.players;
                }
            }

            if (listCommand && listCommand !== LIST_WITHOUT_IDS) {
                return null;
            }

            // Names without IDs can not be trusted until that is certain.
            if (checkAgain && !identicalList) {
                return null;
            }
        }

        // Do not ask again when there is an answer already. Nicknames could have
        // changed since it was compared.
        const names = parsePlayerNames(
            identicalList ?? (await send(LIST_WITHOUT_IDS)),
        );

        if (names && !identicalList) {
            listCommand = LIST_WITHOUT_IDS;
        }

        if (names && !warnedAboutMissingIds) {
            warnedAboutMissingIds = true;
            console.warn(
                'Warning: the server does not list unique IDs of players. A player whose nickname is the name of another player can not be detected.',
            );
        }

        return names;
    }

    async function pollPlayerList(pollSession: number) {
        // A failure says nothing about what the server supports.
        const newPlayersOnline = await fetchPlayers(pollSession).catch(
            () => null,
        );

        if (pollSession !== session) {
            // Disconnected while waiting, so we should ignore this response
            return;
        }

        if (newPlayersOnline === null) {
            debug('Failed to get player list');
        } else {
            let changed = false;

            for (const [player, id] of playersOnline) {
                const newId = newPlayersOnline.get(player);

                if (newId === id) {
                    continue;
                }

                if (newId && !id) {
                    // Same player, but now the server lists IDs.
                    playersOnline.set(player, newId);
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
        pollsWithoutIds = 0;
        warnedAboutMissingIds = false;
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
