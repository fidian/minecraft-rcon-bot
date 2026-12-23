import { BotControl } from './bot-control.js';
import { readFile } from 'node:fs/promises';
import { CORE_SCHEMA, load, mergeTag, YAMLException } from 'js-yaml';
import z from 'zod';

export type PluginDefinition = z.infer<typeof PluginDefinitionSchema>;

const PluginDefinitionSchema = z.object({
    import: z.string(),
    config: z
        .union([z.record(z.string(), z.unknown()), z.null()])
        .optional()
        .transform((val) => val ?? {}),
});

// Allow "<<" merge keys in addition to the standard YAML types.
const YAML_SCHEMA = CORE_SCHEMA.withTags(mergeTag);

const BotConfigSchema = z.array(PluginDefinitionSchema);

export async function loadConfig(
    botControl: BotControl,
    path: string,
): Promise<PluginDefinition[]> {
    const debug = botControl.debugLogger('lib:load-config');
    debug('Loading config from: %s', path);
    const content = await readFile(path, 'utf-8');
    debug('Loaded %d bytes of config', content.length);
    const config = parseYaml(content);
    debug('Parsed config');

    try {
        return BotConfigSchema.parse(config);
    } catch (err) {
        console.error('Invalid config:', err);
        throw new Error('Invalid config');
    }
}

function parseYaml(content: string): unknown {
    try {
        return load(content, { schema: YAML_SCHEMA });
    } catch (err) {
        if (err instanceof YAMLException) {
            // The original error contains the text of the config file, which
            // includes the RCON password. Do not expose it, even as a cause.
            const where = err.mark
                ? ` at line ${err.mark.line + 1}, column ${err.mark.column + 1}`
                : '';
            throw new Error(`Invalid YAML in config: ${err.reason}${where}`);
        }

        throw err;
    }
}
