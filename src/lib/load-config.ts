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
        const access = accessByOthers(await file.stat(), process.getuid?.());

        if (access) {
            console.warn(
                `Warning: other users can ${access} ${path}. It can contain the RCON password and decides what code the bot runs. Only the user that runs the bot should have access.`,
            );
        }

        return await file.readFile('utf-8');
    } finally {
        await file.close();
    }
}

/**
 * Tells what users other than the one running the bot can do with a file.
 *
 * @param stats The file's mode and owner.
 * @param uid The user running the bot, undefined on Windows, where the mode
 * says nothing about who has access.
 * @returns "read", "write", "read and write", or an empty string.
 */
export function accessByOthers(
    { mode, uid: owner }: { mode: number; uid: number },
    uid: number | undefined,
): string {
    if (uid === undefined) {
        return '';
    }

    if (owner !== uid && owner !== 0) {
        // The owner can change the mode at any time.
        return 'read and write';
    }

    // When root owns the file, the group is how the bot gets to read it. That
    // is a normal, safe setup. The bot never needs to write.
    const groupIsForBot = owner === 0 && uid !== 0;
    const read = mode & (groupIsForBot ? 0o004 : 0o044);
    const write = mode & 0o022;

    return [read && 'read', write && 'write'].filter(Boolean).join(' and ');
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
