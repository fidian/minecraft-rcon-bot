import { BotControl } from './bot-control.js';
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';
import z from 'zod';

export type PluginDefinition = z.infer<typeof PluginDefinitionSchema>;

const PluginDefinitionSchema = z.object({
    import: z.string(),
    config: z
        .union([z.record(z.string(), z.unknown()), z.null()])
        .optional()
        .transform((val) => val ?? {}),
});

const BotConfigSchema = z.array(PluginDefinitionSchema);

export async function loadConfig(
    botControl: BotControl,
    path: string,
): Promise<PluginDefinition[]> {
    const debug = botControl.debugLogger('lib:load-config');
    debug('Loading config from: %s', path);
    const content = await readFile(path, 'utf-8');
    debug('Loaded %d bytes of config', content.length);
    const config = yaml.load(content);
    debug('Parsed config');

    try {
        return BotConfigSchema.parse(config);
    } catch (err) {
        console.error('Invalid config:', err);
        throw new Error('Invalid config');
    }
}
