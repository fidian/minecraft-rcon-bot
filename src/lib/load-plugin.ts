import { BotControl } from './bot-control.js';
import { PluginDefinition } from './load-config.js';

export async function loadPlugin(
    botControl: BotControl,
    pluginDef: PluginDefinition,
): Promise<void> {
    const debug = botControl.debugLogger('lib:load-plugin');
    debug('Loading plugin: %s', pluginDef.import);
    let module;

    try {
        module = await import(pluginDef.import);
    } catch (err) {
        console.error(`Error importing plugin ${pluginDef.import}:`, err);
        throw new Error(
            `Error importing plugin ${pluginDef.import}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }

    debug(
        `Checking for functions: module ${typeof module}, default export ${typeof module.default}`,
    );
    const pluginFunc = typeof module === 'object' ? module.default : module;

    if (typeof pluginFunc !== 'function') {
        throw new Error(
            `Plugin module ${pluginDef.import} does not export a function`,
        );
    }

    try {
        await pluginFunc(botControl, pluginDef.config);
    } catch (err) {
        console.error(`Error initializing plugin ${pluginDef.import}:`, err);
        throw new Error(
            `Error initializing plugin ${pluginDef.import}: ${err instanceof Error ? err.message : String(err)}`,
        );
    }
}
