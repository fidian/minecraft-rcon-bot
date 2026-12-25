import { createHash } from 'node:crypto';
import { isAccountName } from './player-name.js';

export interface PlayerIds {
    players: Map<string, string>; // Account name to unique ID
    ignored: Map<string, string>; // Listed name to the reason it is ignored
    complete: boolean; // False when only a part of the list could be read
    // True when an entry looks like several. That is a strange name, or a name
    // without an ID in front of one that contains an ID.
    joined: boolean;
}

// Minecraft 1.8 to 1.12: There are 1/20 players online:
// 1.13 and newer: There are 1 of a max of 20 players online:
// Some of the newer versions do not have the second "of". Servers with plugins
// can end every message with a line break. Nothing else may be removed, or
// a strange name could turn into a valid one.
const LIST_RESPONSE =
    /^There are (\d+)(?:\/\d+ players online:\n?| of a max(?: of)? \d+ players online: ?)(.*?)\n?$/s;

// "name (unique ID)", up to a comma or the end. Names are never split at a
// comma, so a strange name with one is ignored as a whole. The text before it
// must not be able to pass off the rest as a separate player. The "y" flag stops
// the search at the first failure, or long lists without IDs would take ages.
const ENTRY =
    /(.*?) \(([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)(?:, |$)/gsy;

/**
 * Returns the number of players in the response to any of the original list
 * commands, or null when it is something else, such as an error.
 */
export function playerCount(response: string): number | null {
    const match = LIST_RESPONSE.exec(response);

    return match && Number(match[1]);
}

/**
 * Parses the response to "list uuids".
 *
 * @returns The players that can be trusted to have the listed name and those
 * that cannot, or null when the response is not a list with unique IDs.
 */
export function parsePlayerIds(response: string): PlayerIds | null {
    const match = LIST_RESPONSE.exec(response);

    if (!match) {
        return null;
    }

    const count = Number(match[1]);
    const list = match[2];
    const entries = [...list.matchAll(ENTRY)];

    if (list && !entries.length) {
        // Names without IDs: a server that does not know about "uuids".
        return null;
    }

    // Everything must have been read, without a separator at the end. The count
    // can be higher than the number of entries because plugins hide players.
    const length = entries.reduce((sum, [text]) => sum + text.length, 0);
    const complete = length === list.length && !list.endsWith(', ');
    const players = new Map<string, string>();
    const ignored = new Map<string, string>();
    // The server looks up names without regard to case.
    const idsByName = new Map<string, Set<string>>();

    for (const [, name, id] of entries) {
        const key = name.toLowerCase();
        idsByName.set(key, (idsByName.get(key) ?? new Set()).add(id));
    }

    for (const [, name, id] of entries) {
        if (entries.length > count) {
            // A name contained a whole entry. There's no telling which.
            ignored.set(name, 'the list has more names than players');
        } else if (!isAccountName(name)) {
            ignored.set(name, 'not a valid account name');
        } else if (idsByName.get(name.toLowerCase())!.size > 1) {
            ignored.set(name, 'several players have this name');
        } else if (isOfflineId(id) && id !== offlineId(name)) {
            ignored.set(name, 'the unique ID belongs to another name');
        } else {
            players.set(name, id);
        }
    }

    return {
        players,
        ignored,
        complete,
        joined: entries.some(([, name]) => name.includes(', ')),
    };
}

// Servers in offline mode make version 3 IDs out of the name. Mojang's IDs are
// version 4 and Floodgate's are version 0. Those say nothing about the name.
function isOfflineId(id: string): boolean {
    return id[14] === '3';
}

function offlineId(name: string): string {
    const hash = createHash('md5').update(`OfflinePlayer:${name}`).digest();
    hash[6] = (hash[6] & 0x0f) | 0x30; // Version 3
    hash[8] = (hash[8] & 0x3f) | 0x80; // Variant
    return hash
        .toString('hex')
        .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
