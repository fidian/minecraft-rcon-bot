#!/usr/bin/env node

import { BotControl } from '../lib/bot-control.js';
import { loadConfig } from '../lib/load-config.js';
import { loadPlugin } from '../lib/load-plugin.js';

main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});

// A stop on request is not a failure. Without a handler, the signal would end
// the process with another code, or be ignored as the first process in a
// container.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        console.log(`Received ${signal}. Shutdown.`);
        process.exit(0);
    });
}

async function main() {
    if (process.argv.length < 3) {
        console.error('Usage: minecraft-rcon-bot <CONFIG_JSON_OR_YAML>');
        process.exit(1);
    }

    const botControl = new BotControl();
    // Emitted when the bot gives up. Let the plugins finish, and then tell
    // service managers that this was a failure.
    botControl.on('shutdown', () => {
        process.exitCode = 1;
    });
    const config = await loadConfig(botControl, process.argv[2]);

    for (const pluginDef of config) {
        await loadPlugin(botControl, pluginDef);
    }

    botControl.emit('ready');
}
