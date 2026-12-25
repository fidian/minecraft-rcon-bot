import { BotControl } from './bot-control.js';
import { open } from 'node:fs/promises';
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
    const content = await readConfig(path);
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

async function readConfig(path: string): Promise<string> {
    // Checking the open file follows symbolic links and guarantees that this is
    // the same file that is read.
    const file = await open(path);

    try {
        if (isReadableByOthers(await file.stat(), process.getuid?.())) {
            console.warn(
                `Warning: other users can read ${path}, which can contain the RCON password. Make it readable only by the user that runs the bot.`,
            );
        }

        return await file.readFile('utf-8');
    } finally {
        await file.close();
    }
}

/**
 * Tells whether users other than the one running the bot can read a file.
 *
 * @param stats The file's mode and owner.
 * @param uid The user running the bot, undefined on Windows, where the mode
 * says nothing about who can read the file.
 */
export function isReadableByOthers(
    { mode, uid: owner }: { mode: number; uid: number },
    uid: number | undefined,
): boolean {
    if (uid === undefined) {
        return false;
    }

    // When somebody else owns the file, such as root, the group is probably how
    // the bot gets access. That is a normal, safe setup.
    return (mode & 0o004) !== 0 || ((mode & 0o040) !== 0 && owner === uid);
}

function parseYaml(content: string): unknown {
    try {
        return load(content, { schema: YAML_SCHEMA });
    } catch (err) {
        // Never include the original error, its reason, or a cause. They can
        // quote the config file, which includes the RCON password.
        const mark = err instanceof YAMLException ? err.mark : undefined;
        const where = mark
            ? ` at line ${mark.line + 1}, column ${mark.column + 1}`
            : '';
        throw new Error(
            `Invalid YAML in config${where}; quote values that start with special characters`,
        );
    }
}
