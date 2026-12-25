import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { parsePlayerIds } from '../dist/lib/player-ids.js';
import { printable } from '../dist/lib/player-name.js';
import {
    answer,
    logs,
    makeBot as makeBotUntracked,
    record,
    sleep,
    waitFor,
} from './helpers/util.js';

// Stop polling even when a test fails, or the run would never end.
const bots = [];
afterEach(() => bots.splice(0).forEach((bot) => bot.emit('disconnected')));

async function makeBot(plugins) {
    const bot = await makeBotUntracked(plugins);
    bots.push(bot);
    return bot;
}

const FAST = { updateIntervalDuration: '10ms' };
const online = (names) => `There are 1 of a max of 20 players online: ${names}`;
const ID = 'c06f8906-4c8a-4911-9c29-ea1dbd1aab82';
const ID2 = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const BEDROCK_ID = '00000000-0000-0000-0009-01f1b2c3d4e5';
// What offline-mode servers use for "Steve".
const STEVE_ID = '5627dd98-e6be-3c21-b8a8-e92344183641';
const list = (...players) =>
    `There are ${players.length} of a max of 20 players online: ${players
        .map(([name, id]) => `${name} (${id})`)
        .join(', ')}`;
const death = (x, dimension = 'minecraft:overworld') =>
    `p has the following entity data: {pos: [I; ${x}, 2, 3], dimension: "${dimension}"}`;
const names = (seen) => seen.map((e) => e.player);

/** Answers like a server that knows "uuids", where everybody has a nickname. */
const withIds = (reply) => (command) => {
    const response = reply(command);
    return command.endsWith(' uuids')
        ? response
        : response.replace(/\w+( \([0-9a-f-]{36}\))?(?=, |$)/g, 'Nickname');
};
// What the bot sends to find out that the server really lists IDs.
const PROBE = ['list uuids', 'list', 'list uuids'];

const parsed = (response) => {
    const result = parsePlayerIds(response);
    return result && { ...result, players: [...result.players] };
};

for (const [version, header] of [
    ['1.8 to 1.12', 'There are 2/20 players online:'],
    ['1.13 to 1.15', 'There are 2 of a max 20 players online: '],
    ['newer', 'There are 2 of a max of 20 players online: '],
]) {
    test(`parsePlayerIds understands Minecraft ${version}`, () => {
        const text = `${header}Notch (${ID}), .Bedrock_1 (${BEDROCK_ID})`;
        assert.deepEqual(parsed(text), {
            players: [
                ['Notch', ID],
                ['.Bedrock_1', BEDROCK_ID],
            ],
            ignored: new Map(),
            complete: true,
            joined: false,
        });
        // Some servers end each message with a line break.
        assert.deepEqual(parsed(`${text}\n`), parsed(text));
        assert.deepEqual(parsed(header), {
            players: [],
            ignored: new Map(),
            complete: true,
            joined: false,
        });
    });
}

test('parsePlayerIds rejects responses without unique IDs', () => {
    for (const response of [
        '',
        'Unknown or incomplete command',
        online('Notch'),
        online(`Notch (${ID.slice(1)})`),
        `Hello: Notch (${ID})`,
        // EssentialsX
        "There are 1 out of maximum 20 players online.Error: There's no one online in this group!",
    ]) {
        assert.equal(parsePlayerIds(response), null, response);
    }
});

for (const [title, players, accepted] of [
    [
        'same name, other ID',
        [
            ['Notch', ID],
            ['Notch', ID2],
        ],
        [],
    ],
    [
        'same name, other case',
        [
            ['Notch', ID],
            ['nOTCH', ID2],
        ],
        [],
    ],
    [
        'only the disputed name',
        [
            ['Notch', ID],
            ['Notch', ID2],
            ['ok', ID],
        ],
        ['ok'],
    ],
    [
        'a comma',
        [
            ['x, Notch', ID],
            ['ok', ID2],
        ],
        ['ok'],
    ],
    ['a bracket', [['Notch (', ID]], []],
    ['a color code', [['§cNotch', ID]], []],
    ['a rank', [['[Admin] Notch', ID]], []],
    ['a selector', [['@a', ID]], []],
    ['a line break', [['Notch\n', ID]], []],
    ['a leading space', [[' Notch', ID]], []],
    ['a leading line break', [['\nNotch', ID]], []],
    ['a leading no-break space', [['\u00a0Notch', ID]], []],
    ['a leading byte order mark', [['\ufeffNotch', ID]], []],
    ['a letter that looks the same', [['Nоtch', ID]], []],
    ['16 characters', [['a'.repeat(16), ID]], ['a'.repeat(16)]],
    ['17 characters', [['.' + 'a'.repeat(16), ID]], []],
    ['a prefix without a name', [['.', ID]], []],
    ['a prefix in the middle', [['a.b', ID]], []],
    ['an offline ID', [['Steve', STEVE_ID]], ['Steve']],
    ["somebody else's offline ID", [['Notch', STEVE_ID]], []],
]) {
    test(`parsePlayerIds with ${title}`, () => {
        const result = parsePlayerIds(list(...players));
        assert.deepEqual([...result.players.keys()], accepted);
        assert.equal(
            result.ignored.size,
            new Set(players.map(([name]) => name)).size - accepted.length,
        );
    });
}

test('parsePlayerIds rejects an entry hidden in a name', () => {
    const result = parsePlayerIds(list([`Notch (${ID}), x`, ID2]));
    assert.equal(result.players.size, 0);
    assert.deepEqual([...result.ignored.keys()], ['Notch', 'x']);
});

test('parsePlayerIds reads the header of a server with line breaks', () => {
    const text = `There are 1/20 players online:\nNotch (${ID})\n`;
    assert.deepEqual(parsed(text).players, [['Notch', ID]]);
});

test('parsePlayerIds accepts fewer entries than the count', () => {
    // Plugins hide players. The rest of the list is still good.
    const text = `There are 3 of a max of 20 players online: Notch (${ID})`;
    assert.deepEqual(parsed(text), {
        players: [['Notch', ID]],
        ignored: new Map(),
        complete: true,
        joined: false,
    });
});

for (const [title, rest] of [
    ['a separator', ', '],
    ['half an entry', `, ok (${ID2.slice(1)}`],
    ['a name without ID', ', ok'],
    ['text after an ID', `, ok (${ID2})x`],
]) {
    test(`parsePlayerIds notices a list that ends with ${title}`, () => {
        const text = online(`Notch (${ID})${rest}`).replace('1', '2');
        assert.equal(parsePlayerIds(text).complete, false);
    });
}

test('parsePlayerIds does not find a player inside of an entry', () => {
    // Without ID, "x" must not become a separate player or lend its place.
    const text = online(`x, Notch (${ID})`).replace('1', '2');
    assert.deepEqual(parsed(text).players, []);
});

test('printable escapes everything outside of printable ASCII', () => {
    assert.equal(
        printable('a\u009b\u007f\u202e\n"é'),
        '"a\\u009b\\u007f\\u202e\\n\\"\\u00e9"',
    );
});

test('player-list reports players joining and leaving', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let players = [
        ['fidian', ID],
        ['.Bedrock_1', BEDROCK_ID],
    ];
    const commands = answer(
        bot,
        withIds(() => list(...players)),
    );
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    logs.length = 0;
    bot.emit('connected');
    await waitFor(() => join.length === 2);
    assert.deepEqual(names(join), ['fidian', '.Bedrock_1']);
    players = [['fidian', ID]];
    await waitFor(() => leave.length === 1);
    assert.deepEqual(names(leave), ['.Bedrock_1']);
    bot.emit('disconnected');
    assert.deepEqual(names(leave), ['.Bedrock_1', 'fidian']);
    assert.deepEqual(commands.slice(0, 3), PROBE);
    assert.deepEqual(new Set(commands.slice(3)), new Set(['list uuids']));
    assert.ok(!logs.some(([m]) => /Warning|Ignoring/.test(m)));
});

test('player-list treats a new ID as another player', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let id = ID;
    const commands = answer(
        bot,
        withIds(() => list(['fidian', id])),
    );
    const events = [];
    bot.on('player-list:join', () => events.push('join'));
    bot.on('player-list:leave', () => events.push('leave'));
    bot.emit('connected');
    await waitFor(() => commands.length > 2);
    assert.deepEqual(events, ['join']);
    id = ID2;
    await waitFor(() => events.length > 1);
    bot.emit('disconnected');
    assert.deepEqual(events, ['join', 'leave', 'join', 'leave']);
});

for (const [title, without, hostile] of [
    [
        'with IDs',
        false,
        list(
            ['@a', ID],
            ['"},{text:"x"', ID],
            ['admin:x', ID],
            ['ok_1', ID2],
            ['\u009b', ID],
        ),
    ],
    [
        'without IDs',
        true,
        online('@a, @e[type=cow], "},{text:"x", admin:x, *, a b, ok_1'),
    ],
]) {
    test(`player-list keeps hostile names out of commands ${title}`, async () => {
        const bot = await makeBot({
            'player-list': FAST,
            'player-greeting': { commands: ['recipe give {PLAYER} *'] },
        });
        const commands = answer(
            bot,
            without ? () => hostile : withIds(() => hostile),
        );
        const isList = (c) => /^(minecraft:)?list( uuids)?$/.test(c);
        logs.length = 0;
        bot.emit('connected');
        await waitFor(() => commands.filter(isList).length > 5);
        bot.emit('disconnected');
        assert.deepEqual(
            commands.filter((c) => !isList(c)),
            ['recipe give ok_1 *'],
        );
        const count = (pattern) => logs.filter(([m]) => pattern.test(m)).length;
        assert.equal(count(/^Ignoring player "@a"/), 1, 'warns only once');
        assert.equal(count(/[^\x20-\x7e]/), 0, 'escapes names in the log');
        assert.equal(count(/does not list unique IDs/), without ? 1 : 0);
    });
}

test('player-list uses the original command when a plugin replaces it', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const commands = answer(bot, (c) =>
        c.startsWith('minecraft:')
            ? withIds(() => list(['fidian', ID]))(c)
            : 'There are 1 out of maximum 20 players online.default: Notch',
    );
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => commands.length > 4);
    bot.emit('disconnected');
    assert.deepEqual(names(join), ['fidian']);
    assert.deepEqual(commands.slice(0, 5), [
        'list uuids',
        'minecraft:list uuids',
        'minecraft:list',
        'minecraft:list uuids',
        'minecraft:list uuids',
    ]);
});

for (const [title, first, joined] of [
    ['players', list(['fidian', ID]), ['fidian']],
    ['only ignored players', list(['@a', ID]), []],
]) {
    test(`player-list never falls back after an ID list with ${title}`, async () => {
        const bot = await makeBot({ 'player-list': FAST });
        let response = first;
        const commands = answer(
            bot,
            withIds(() => response),
        );
        const join = record(bot, 'player-list:join');
        const leave = record(bot, 'player-list:leave');
        bot.emit('connected');
        await waitFor(() => commands.length > 4);
        response = online('Notch');
        const n = commands.length;
        await waitFor(() => commands.length > n + 5);
        assert.deepEqual([names(join), leave], [joined, []]);
        // It tries both, because the one that worked could be replaced.
        assert.ok(commands.slice(n).includes('list uuids'));
        assert.ok(commands.slice(n).includes('minecraft:list uuids'));
    });
}

test('player-list moves on when the command that worked is replaced', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let working = 'list';
    const commands = answer(bot, (c) =>
        c.startsWith(working)
            ? withIds(() => list(['fidian', ID]))(c)
            : 'Unknown command',
    );
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    working = 'minecraft:list';
    await waitFor(
        () => commands.filter((c) => c.startsWith(working)).length > 5,
    );
    assert.equal(commands.at(-1), 'minecraft:list uuids');
    assert.deepEqual([names(join), leave], [['fidian'], []]);
});

test('player-list goes back to IDs after an odd answer', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let id = ID;
    const commands = answer(bot, (c) => {
        if (c === 'list') {
            return online('fidian, Notch');
        }
        return commands.length < 3 ? 'Error' : list(['fidian', id]);
    });
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => leave.length === 1);
    const n = commands.length;
    await waitFor(() => commands.length > n + 3);
    assert.deepEqual(new Set(commands.slice(n)), new Set(['list uuids']));
    // The first poll, 29 more without IDs, and then the check.
    const again = commands.indexOf('list uuids', 1);
    assert.deepEqual(commands.slice(0, again), [
        'list uuids',
        'minecraft:list uuids',
        ...Array(30).fill('list'),
    ]);
    // The real player stays, without being greeted again.
    assert.deepEqual(names(join), ['fidian', 'Notch']);
    assert.deepEqual(names(leave), ['Notch']);
    // The ID was stored, so another player with the name is noticed.
    id = ID2;
    await waitFor(() => join.length === 3);
    assert.deepEqual(names(leave), ['Notch', 'fidian']);
});

test('player-list is not settled by an empty list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let players = '';
    const commands = answer(bot, () => online(players));
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => commands.length > 2);
    assert.deepEqual(new Set(commands), new Set(['list uuids']));
    players = 'fidian'; // An old server that ignores "uuids"
    await waitFor(() => join.length === 1);
    assert.deepEqual(names(join), ['fidian']);
    assert.equal(commands.at(-1), 'list');
});

test('player-list starts over after a reconnect', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let response = list(['fidian', ID]);
    const commands = answer(
        bot,
        withIds(() => response),
    );
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    bot.emit('disconnected');
    response = online('fidian'); // Now a server without IDs
    commands.length = 0;
    bot.emit('connected');
    await waitFor(() => join.length === 2);
    assert.deepEqual(commands.slice(0, 3), [
        'list uuids',
        'minecraft:list uuids',
        'list',
    ]);
    assert.deepEqual(names(join), ['fidian', 'Nickname']);
    assert.deepEqual(names(leave), ['fidian']);
});

test('player-list keeps one polling loop after a quick reconnect', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let active = 0;
    let most = 0;
    bot.command = async (command) => {
        most = Math.max(most, ++active);
        await sleep(20);
        active--;
        return withIds(() => list(['fidian', ID]))(command);
    };
    for (let i = 0; i < 3; i++) {
        bot.emit('connected');
        await sleep(5);
        bot.emit('disconnected');
    }
    bot.emit('connected');
    await sleep(30); // The old commands are done
    most = 0;
    await sleep(100);
    assert.equal(most, 1);
    bot.emit('disconnected');
    await sleep(30);
    most = 0;
    await sleep(50);
    assert.equal(most, 0, 'stops after the last disconnect');
});

test('player-list does not fall back after a timeout or an empty list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const commands = answer(
        bot,
        withIds(() => {
            if (commands.length < 3) {
                throw new Error('timeout');
            }
            return commands.length < 6 ? list() : list(['fidian', ID]);
        }),
    );
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    bot.emit('disconnected');
    assert.deepEqual(names(join), ['fidian']);
    assert.deepEqual(commands, [...Array(5).fill('list uuids'), ...PROBE]);
});

test('player-list survives responses that are not a player list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const replies = ['', 'Unknown command', 'Nope', ''];
    const later = withIds(() => list(['fidian', ID]));
    answer(bot, (command) => replies.shift() ?? later(command));
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    assert.deepEqual(names(join), ['fidian']);
});

test('player-list ignores a response from before a disconnect', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let respond;
    bot.command = () => new Promise((resolve) => (respond = resolve));
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    bot.emit('disconnected');
    respond(list(['fidian', ID]));
    await sleep(30);
    assert.equal(join.length, 0);
});

test('player-list keeps the players when an update fails', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let failing = false;
    const commands = answer(
        bot,
        withIds(() => {
            if (failing) {
                throw new Error('timeout');
            }
            return list(['fidian', ID]);
        }),
    );
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    failing = true;
    const n = commands.length;
    await waitFor(() => commands.length > n + 3);
    failing = false;
    await waitFor(() => commands.length > n + 6);
    assert.deepEqual([names(join), leave], [['fidian'], []]);
});

test('player-list does not use half of a list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let response = list(['fidian', ID], ['Alex', ID2]);
    const commands = answer(
        bot,
        withIds(() => response),
    );
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => join.length === 2);
    response = response.slice(0, -20);
    const n = commands.length;
    await waitFor(() => commands.length > n + 5);
    assert.deepEqual(leave, []);
});

for (const [title, before, after, joined] of [
    // The server ignores "uuids", so all lists are the same.
    ['alone', `x (${ID})`, 'Steve', ['Steve']],
    ['alone at first', `x (${ID})`, `x (${ID}), Steve`, ['Steve']],
    [
        'listed last',
        `Steve, x (${ID})`,
        `Steve, x (${ID}), Alex`,
        ['Steve', 'Alex'],
    ],
    [
        'listed twice',
        `x (${ID}), y (${ID2})`,
        `Alex, x (${ID}), y (${ID2})`,
        ['Alex'],
    ],
]) {
    test(`player-list is not fooled by a nickname with an ID: ${title}`, async () => {
        const bot = await makeBot({ 'player-list': FAST });
        let players = before;
        const commands = answer(bot, () => online(players).replace('1', '3'));
        const join = record(bot, 'player-list:join');
        const leave = record(bot, 'player-list:leave');
        logs.length = 0;
        bot.emit('connected');
        await waitFor(() => commands.length > 12);
        players = after;
        await waitFor(() => join.length === joined.length);
        assert.deepEqual(names(join), joined);
        players = '';
        await waitFor(() => leave.length === joined.length);
        const warnings = logs.filter(([m]) => /does not list unique/.test(m));
        assert.equal(warnings.length, 1);
    });
}

for (const [title, replies, joined, start] of [
    [
        'an error instead of the plain list',
        [`x (${ID})`, null, null, 'Steve'],
        ['Steve'],
        [
            'list uuids',
            'list',
            'list uuids',
            // Not "list": the names can not be trusted yet.
            'list uuids',
            'minecraft:list uuids',
        ],
    ],
    [
        'the answer that was compared',
        [`x (${ID})`, `x (${ID})`, `x (${ID})`, null, 'Admin'],
        ['Admin'],
        [...PROBE, 'minecraft:list uuids', 'list uuids'],
    ],
]) {
    test(`player-list handles ${title}`, async () => {
        const bot = await makeBot({ 'player-list': FAST });
        const commands = answer(bot, () => {
            const reply = replies.length > 1 ? replies.shift() : replies[0];
            return reply === null ? 'An error occurred' : online(reply);
        });
        const join = record(bot, 'player-list:join');
        bot.emit('connected');
        await waitFor(() => commands.length > 4);
        assert.deepEqual(commands.slice(0, 5), start);
        await waitFor(() => join.length === 1);
        assert.deepEqual(names(join), joined);
    });
}

for (const [title, command, plain, others] of [
    // A plugin replaced "list" and shows nicknames. One contains an ID.
    [
        'the plain list of the other command always fails',
        'minecraft:list uuids',
        'An error occurred',
        online(`Admin, x (${ID})`),
    ],
    [
        'the plain list has another format',
        'list uuids',
        'Online: Admin',
        'Unknown command',
    ],
    [
        'the plain list has another count',
        'list uuids',
        online('Admin').replace('1', '0'),
        'Unknown command',
    ],
]) {
    test(`player-list uses the IDs when ${title}`, async () => {
        const bot = await makeBot({ 'player-list': FAST });
        const commands = answer(bot, (c) => {
            if (c === command) {
                return online(`Steve (${ID})`);
            }

            return c === command.replace(' uuids', '') ? plain : others;
        });
        const join = record(bot, 'player-list:join');
        bot.emit('connected');
        await waitFor(() => commands.length > 12);
        assert.deepEqual(names(join), ['Steve']);
        assert.equal(commands.at(-1), command);
    });
}

for (const [title, later] of [
    ['before the others', `x (${ID}), Steve`],
    ['after the others', `Steve, x (${ID})`],
    ['who left', 'Steve'],
]) {
    test(`player-list recovers from a nickname that changed for one answer, ${title}`, async () => {
        const bot = await makeBot({ 'player-list': FAST });
        const replies = [`x (${ID})`, 'y'];
        let players = `x (${ID})`;
        const commands = answer(bot, () =>
            online(replies.shift() ?? players).replace('1', '3'),
        );
        const join = record(bot, 'player-list:join');
        const leave = record(bot, 'player-list:leave');
        bot.emit('connected');
        await waitFor(() => commands.length > 6);
        assert.deepEqual(names(join), ['x'], 'it was fooled');
        players = later;
        await waitFor(() => join.length === 2);
        assert.deepEqual(names(join), ['x', 'Steve']);
        assert.deepEqual(names(leave), ['x']);
        await waitFor(() => commands.filter((c) => c === 'list').length > 5);
        assert.equal(join.length, 2);
    });
}

test('player-list starts counting and warning again after a reconnect', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const commands = answer(bot, () => online('Steve'));
    const warnings = () =>
        logs.filter(([m]) => /does not list unique/.test(m)).length;
    logs.length = 0;
    bot.emit('connected');
    await waitFor(() => commands.length > 12);
    bot.emit('disconnected');
    assert.equal(warnings(), 1);
    commands.length = 0;
    bot.emit('connected');
    await waitFor(() => commands.length > 33);
    assert.equal(warnings(), 2);
    assert.equal(commands.indexOf('list uuids', 1), 32);
});

test('player-list waits when the list changes while it looks for IDs', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    // Without IDs. "x" leaves between the first two commands.
    const replies = [`x (${ID})`, 'Steve'];
    const commands = answer(bot, () => online(replies.shift() ?? 'Steve'));
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    assert.deepEqual(names(join), ['Steve']);
    assert.deepEqual(commands.slice(0, 6), [
        ...PROBE,
        'list uuids',
        'minecraft:list uuids',
        'list',
    ]);
});

test('parsePlayerIds is fast for a long list without IDs', () => {
    const started = performance.now();
    assert.equal(parsePlayerIds(online('Notch (, '.repeat(20000))), null);
    const ms = performance.now() - started;
    assert.ok(ms < 1000, `${ms} ms`);
});

test('player-list sends nothing after a late response', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const waiting = [];
    bot.command = () => new Promise((resolve) => waiting.push(resolve));
    bot.emit('connected');
    bot.emit('disconnected');
    bot.emit('connected');
    assert.equal(waiting.length, 2);
    waiting[0]('Unknown command'); // Would lead to the next command
    await sleep(30);
    assert.equal(waiting.length, 2);
});

test('player-position emits only when the block position changes', async () => {
    const bot = await makeBot({ 'player-position': FAST });
    let x = '1.2d';
    const commands = answer(bot, (c) =>
        c.endsWith('Pos')
            ? `p has the following entity data: [${x}, 64.0d, -2.5d]`
            : 'p has the following entity data: "minecraft:overworld"',
    );
    const seen = record(bot, 'player-position:update');
    bot.emit('player-list:join', { player: 'p' });
    await waitFor(() => commands.length > 5);
    x = '5.9d';
    await waitFor(() => seen.length === 2);
    bot.emit('player-list:leave', { player: 'p' });
    const base = {
        player: 'p',
        y: 64,
        z: -3,
        dimension: 'minecraft:overworld',
    };
    assert.deepEqual(seen, [
        { ...base, x: 1 },
        { ...base, x: 5 },
    ]);
});

test('player-position survives unexpected data', async () => {
    const bot = await makeBot({ 'player-position': FAST });
    const commands = answer(bot, () => 'p has the following entity data: "?"');
    bot.emit('player-list:join', { player: 'p' });
    await waitFor(() => commands.length > 4);
    bot.emit('player-list:leave', { player: 'p' });
});

for (const plugin of ['player-position', 'player-death']) {
    test(`${plugin} keeps one polling loop after a quick rejoin`, async () => {
        const bot = await makeBot({
            [plugin]: { updateIntervalDuration: '60ms' },
        });
        let active = 0;
        let most = 0;
        bot.command = async () => {
            most = Math.max(most, ++active);
            await sleep(20);
            active--;
            return '';
        };
        for (let i = 0; i < 5; i++) {
            bot.emit('player-list:join', { player: 'p' });
            await sleep(5);
            bot.emit('player-list:leave', { player: 'p' });
        }
        bot.emit('player-list:join', { player: 'p' });
        await sleep(50);
        most = active;
        await sleep(200);
        bot.emit('player-list:leave', { player: 'p' });
        assert.ok(most <= 1, `${most} loops`);
    });

    test(`${plugin} emits nothing for a player who left`, async () => {
        const bot = await makeBot({ [plugin]: FAST });
        const seen = [
            record(bot, 'player-position:update'),
            record(bot, 'player-death'),
        ];
        let calls = 0;
        bot.command = async (c) => {
            if (++calls === 2) {
                bot.emit('player-list:leave', { player: 'p' });
            }
            if (c.endsWith('Pos')) {
                return 'p has the following entity data: [1d, 2d, 3d]';
            }
            return c.endsWith('Dimension')
                ? 'p has the following entity data: "minecraft:overworld"'
                : death(calls);
        };
        bot.emit('player-list:join', { player: 'p' });
        await waitFor(() => calls === 2);
        await sleep(30);
        assert.deepEqual(seen, [[], []]);
    });
}

test('player-death reports new deaths only', async () => {
    const bot = await makeBot({ 'player-death': FAST });
    let response = 'Found no elements matching LastDeathLocation';
    const commands = answer(bot, () => response);
    const seen = record(bot, 'player-death');
    const settle = () => {
        const n = commands.length;
        return waitFor(() => commands.length > n + 2);
    };
    bot.emit('player-list:join', { player: 'p' });
    await settle();
    response = death(1); // First death ever
    await settle();
    response = death(1, 'minecraft:the_end');
    await settle();
    bot.emit('player-list:leave', { player: 'p' });
    assert.deepEqual(seen, [
        { player: 'p', x: 1, y: 2, z: 3, dimension: 'minecraft:overworld' },
        { player: 'p', x: 1, y: 2, z: 3, dimension: 'minecraft:the_end' },
    ]);
});

test('player-death does not report an old death after a failed check', async () => {
    const bot = await makeBot({ 'player-death': FAST });
    const commands = answer(bot, () => {
        if (commands.length === 1) {
            throw new Error('timeout');
        }
        return death(1);
    });
    const seen = record(bot, 'player-death');
    bot.emit('player-list:join', { player: 'p' });
    await waitFor(() => commands.length > 4);
    bot.emit('player-list:leave', { player: 'p' });
    assert.deepEqual(seen, []);
});

test('player-death survives unexpected data', async () => {
    const bot = await makeBot({ 'player-death': FAST });
    const commands = answer(bot, () => 'p has the following entity data: {}');
    bot.emit('player-list:join', { player: 'p' });
    await waitFor(() => commands.length > 3);
    bot.emit('player-list:leave', { player: 'p' });
});

test('player-afk reports away and back', async () => {
    const bot = await makeBot({ 'player-afk': { afkTimeoutDuration: '20ms' } });
    const away = record(bot, 'player-afk:away');
    const back = record(bot, 'player-afk:back');
    const move = () => bot.emit('player-position:update', { player: 'p' });
    move();
    await waitFor(() => away.length === 1);
    move();
    assert.equal(back.length, 1);
    bot.emit('player-list:leave', { player: 'p' });
    await sleep(40);
    assert.equal(away.length, 1);
});

test('player-afk forgets players who leave while away', async () => {
    const bot = await makeBot({ 'player-afk': { afkTimeoutDuration: '10ms' } });
    const away = record(bot, 'player-afk:away');
    const back = record(bot, 'player-afk:back');
    const stats = record(bot, 'stats:update');
    bot.emit('player-position:update', { player: 'p' });
    await waitFor(() => away.length === 1);
    bot.emit('player-list:leave', { player: 'p' });
    assert.equal(stats.at(-1)['player-afk:afkPlayers'], 0);
    bot.emit('player-position:update', { player: 'p' });
    bot.emit('player-list:leave', { player: 'p' });
    assert.equal(back.length, 0);
});
