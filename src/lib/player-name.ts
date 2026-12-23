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
