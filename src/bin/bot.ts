#!/usr/bin/env node

// How long plugins may take to finish after the bot gave up.
const SHUTDOWN_GRACE_MS = 2000;

// A stop on request is not a failure, unless the bot already gave up. Without a
// handler, the signal would end the process with another code, or be ignored as
// the first process in a container.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        console.log(`Received ${signal}. Shutdown.`);
        process.exit();
    });
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});

async function main() {
    if (process.argv.length < 3) {
        console.error('Usage: minecraft-rcon-bot <CONFIG_JSON_OR_YAML>');
        process.exit(1);
    }

    // Static imports would load before the signal handlers are in place.
    const { BotControl } = await import('../lib/bot-control.js');
    const { loadConfig } = await import('../lib/load-config.js');
    const { loadPlugin } = await import('../lib/load-plugin.js');

    const botControl = new BotControl();
    // Emitted when the bot gives up. Tell service managers that this was a
    // failure. The process ends by itself when the plugins are finished, but a
    // forgotten timer must not keep it alive.
    botControl.on('shutdown', () => {
        process.exitCode = 1;
        setTimeout(() => process.exit(), SHUTDOWN_GRACE_MS).unref();
    });
    const config = await loadConfig(botControl, process.argv[2]);

    for (const pluginDef of config) {
        await loadPlugin(botControl, pluginDef);
    }

    botControl.emit('ready');
}
