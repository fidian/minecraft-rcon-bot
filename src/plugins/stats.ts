import { BotControl, parseDuration, z } from '../lib/bot-control.js';

export default function register(
    botControl: BotControl,
    configUntrusted: any,
): void {
    const debug = botControl.debugLogger('stats');
    const Config = z.object({
        updateIntervalDuration: z
            .string()
            .optional()
            .default('15m')
            .transform(parseDuration),
    });
    const config = Config.parse(configUntrusted);

    const accumulatedStats: Record<string, any> = {};
    botControl.on('stats:update', (stats) => {
        debug('Received stats update: %o', stats);
        Object.assign(accumulatedStats, stats);
    });
    let interval: NodeJS.Timeout | null = null;
    botControl.on('ready', () => {
        interval = setInterval(() => {
            console.log(`${new Date().toISOString()} Stats:`, accumulatedStats);
        }, config.updateIntervalDuration);
    });
    botControl.on('shutdown', () => {
        if (interval) {
            clearInterval(interval);
            interval = null;
        }
    });
}
