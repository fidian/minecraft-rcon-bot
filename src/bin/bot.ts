#!/usr/bin/env node

import { BotControl } from '../lib/bot-control.js';
import { loadConfig } from '../lib/load-config.js';
import { loadPlugin } from '../lib/load-plugin.js';

main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});

async function main() {
    if (process.argv.length < 3) {
        console.error('Usage: minecraft-rcon-bot <CONFIG_JSON_OR_YAML>');
        process.exit(1);
    }

    const botControl = new BotControl();
    const config = await loadConfig(botControl, process.argv[2]);

    for (const pluginDef of config) {
        await loadPlugin(botControl, pluginDef);
    }

    botControl.emit('ready');
}
