// Characters that Minecraft accepts in an unquoted player argument. Servers in
// offline mode, nickname plugins, and team prefixes can all produce other
// characters, such as "@a", quotes, or braces.
const SAFE_PLAYER_NAME = /^[\w.+-]{1,16}$/;

/**
 * Player names are placed directly into commands, so a name must never be able
 * to act as a target selector or break out of a string.
 */
export function isSafePlayerName(name: string): boolean {
    return SAFE_PLAYER_NAME.test(name);
}

// Java Edition names, optionally after the prefix that Floodgate gives to
// Bedrock Edition players. The prefix counts toward the length.
const ACCOUNT_NAME = /^(?=.{1,16}$)[.+-]?\w+$/;

/**
 * Stricter than isSafePlayerName(), for lists that show account names instead
 * of nicknames.
 */
export function isAccountName(name: string): boolean {
    return ACCOUNT_NAME.test(name);
}

/**
 * Quotes a name for the log. Escapes everything outside of printable ASCII, so
 * a name can not control the terminal or look like another one.
 */
export function printable(name: string): string {
    return JSON.stringify(name).replace(
        /[^\x20-\x7e]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}
