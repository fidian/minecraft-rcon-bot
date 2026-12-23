import { mock } from 'node:test';
import { BotControl } from '../../dist/lib/bot-control.js';

// Keep test output readable and let tests inspect what was written.
export const logs = [];
for (const method of ['log', 'warn', 'error']) {
    mock.method(console, method, (...args) => logs.push(args));
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(check, message = 'condition', ms = 2000) {
    const end = Date.now() + ms;

    while (!check()) {
        if (Date.now() > end) {
            throw new Error(`Timed out waiting for ${message}`);
        }

        await sleep(5);
    }
}

/** Load plugins by name, like the configuration file does. */
export async function makeBot(plugins) {
    const bot = new BotControl();

    for (const [name, config] of Object.entries(plugins)) {
        const module = await import(`../../dist/plugins/${name}.js`);
        await module.default(bot, config);
    }

    return bot;
}

/** Record every payload for an event. */
export function record(bot, event) {
    const seen = [];
    bot.on(event, (payload) => seen.push(payload));
    return seen;
}

/** Replace the RCON connection with a function that answers commands. */
export function answer(bot, reply) {
    const commands = [];
    bot.command = async (command) => {
        commands.push(command);
        return reply(command);
    };
    return commands;
}
