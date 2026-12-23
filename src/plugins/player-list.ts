import { BotControl, parseDuration, z } from '../lib/bot-control.js';
import { isSafePlayerName } from '../lib/player-name.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('player-list');
    const playersOnline = new Set<string>();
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
    let ignoredNames = new Set<string>();

    function parsePlayerNames(response: string): string[] {
        // Everything after the first colon. A name could contain a colon, so
        // do not cut the list short at the second one.
        const list = response.slice(response.indexOf(':') + 1);
        const names = list
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
        const unsafeNames = new Set(names.filter((p) => !isSafePlayerName(p)));

        for (const name of unsafeNames.difference(ignoredNames)) {
            console.warn(
                `Ignoring player with an unsafe name: ${JSON.stringify(name)}`,
            );
        }

        ignoredNames = unsafeNames;

        return names.filter(isSafePlayerName);
    }

    async function pollPlayerList(pollSession: number) {
        const response = await botControl.command('list').catch(() => null);

        if (pollSession !== session) {
            // Disconnected while waiting, so we should ignore this response
            return;
        }

        if (response === null || !response.includes(':')) {
            debug('Failed to get player list');
        } else {
            debug('Received player list response: %s', response);
            const newPlayersOnline = new Set(parsePlayerNames(response));
            let changed = false;

            for (const player of playersOnline.difference(newPlayersOnline)) {
                debug(`Player left: ${player}`);
                playersOnline.delete(player);
                botControl.emit('player-list:leave', { player });
                changed = true;
                console.log(`Player left: ${player}`);
            }

            for (const player of newPlayersOnline.difference(playersOnline)) {
                debug(`Player joined: ${player}`);
                playersOnline.add(player);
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
        pollPlayerList(++session);
        emitStats();
    });
    botControl.on('disconnected', () => {
        session++;

        if (pollTimeout) {
            clearTimeout(pollTimeout);
            pollTimeout = null;
        }

        for (const player of playersOnline) {
            botControl.emit('player-list:leave', { player });
        }

        playersOnline.clear();
        emitStats();
    });
}
