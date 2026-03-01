import { BotControl, parseDuration, z } from '../lib/bot-control.js';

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

    async function pollPlayerList() {
        const oldTimeoutValue = pollTimeout;
        const response = await botControl.command('list').catch(() => null);

        if (oldTimeoutValue !== pollTimeout) {
            // A new poll has started, so we should ignore this response
            return;
        }

        if (response === null) {
            debug('Failed to get player list');
        } else {
            debug('Received player list response:', response);
            const players = response
                .split(':')[1]
                .split(',')
                .map((p) => p.trim())
                .filter((p) => p.length > 0);
            const newPlayersOnline = new Set(players);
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

        pollTimeout = setTimeout(pollPlayerList, config.updateIntervalDuration);
    }

    function emitStats() {
        botControl.emit('stats:update', {
            'player-list:online': playersOnline.size,
        });
    }

    botControl.on('connected', () => {
        pollPlayerList();
        emitStats();
    });
    botControl.on('disconnected', () => {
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
