import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { parsePlayerIds } from '../dist/lib/player-ids.js';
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
        });
        assert.deepEqual(parsed(header), { players: [], ignored: new Map() });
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

test('player-list reports players joining and leaving', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let players = [
        ['fidian', ID],
        ['.Bedrock_1', BEDROCK_ID],
    ];
    const commands = answer(bot, () => list(...players));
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
    assert.deepEqual([...new Set(commands)], ['list uuids']);
    assert.ok(!logs.some(([m]) => /Warning|Ignoring/.test(m)));
});

test('player-list treats a new ID as another player', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let id = ID;
    const commands = answer(bot, () => list(['fidian', id]));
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
        list(['@a', ID], ['"},{text:"x"', ID], ['admin:x', ID], ['ok_1', ID2]),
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
        const commands = answer(bot, () => hostile);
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
        assert.equal(count(/does not list unique IDs/), without ? 1 : 0);
    });
}

test('player-list uses the original command when a plugin replaces it', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const commands = answer(bot, (c) =>
        c === 'minecraft:list uuids'
            ? list(['fidian', ID])
            : 'There are 1 out of maximum 20 players online.default: Notch',
    );
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => commands.length > 4);
    bot.emit('disconnected');
    assert.deepEqual(names(join), ['fidian']);
    assert.ok(!commands.includes('list'));
    assert.equal(commands.filter((c) => c === 'list uuids').length, 1);
});

test('player-list never falls back after it has seen IDs', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let response = list(['fidian', ID]);
    const commands = answer(bot, () => response);
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    response = online('Notch');
    const n = commands.length;
    await waitFor(() => commands.length > n + 3);
    assert.deepEqual([...new Set(commands)], ['list uuids']);
    assert.deepEqual([names(join), leave], [['fidian'], []]);
    bot.emit('disconnected');
});

test('player-list does not fall back after a timeout or an empty list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const commands = answer(bot, () => {
        if (commands.length < 3) {
            throw new Error('timeout');
        }
        return commands.length < 6 ? list() : list(['fidian', ID]);
    });
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    bot.emit('disconnected');
    assert.deepEqual([...new Set(commands)], ['list uuids']);
});

test('player-list survives responses that are not a player list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const replies = ['', 'Unknown command', 'Nope', ''];
    answer(bot, () => replies.shift() ?? list(['fidian', ID]));
    const join = record(bot, 'player-list:join');
    bot.emit('connected');
    await waitFor(() => join.length === 1);
    bot.emit('disconnected');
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
