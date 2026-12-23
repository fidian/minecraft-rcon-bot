import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    answer,
    logs,
    makeBot,
    record,
    sleep,
    waitFor,
} from './helpers/util.js';

const FAST = { updateIntervalDuration: '10ms' };
const online = (names) => `There are 1 of a max of 20 players online: ${names}`;
const death = (x, dimension = 'minecraft:overworld') =>
    `p has the following entity data: {pos: [I; ${x}, 2, 3], dimension: "${dimension}"}`;
const names = (seen) => seen.map((e) => e.player);

test('player-list reports players joining and leaving', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    let list = 'fidian, .Bedrock_1';
    answer(bot, () => online(list));
    const join = record(bot, 'player-list:join');
    const leave = record(bot, 'player-list:leave');
    bot.emit('connected');
    await waitFor(() => join.length === 2);
    assert.deepEqual(names(join), ['fidian', '.Bedrock_1']);
    list = 'fidian';
    await waitFor(() => leave.length === 1);
    assert.deepEqual(names(leave), ['.Bedrock_1']);
    bot.emit('disconnected');
    assert.deepEqual(names(leave), ['.Bedrock_1', 'fidian']);
});

test('player-list never lets a hostile name reach a command', async () => {
    const bot = await makeBot({
        'player-list': FAST,
        'player-greeting': { commands: ['recipe give {PLAYER} *'] },
    });
    const hostile = '@a, @e[type=cow], "},{text:"x", admin:x, *, a b, ok_1';
    const commands = answer(bot, () => online(hostile));
    logs.length = 0;
    bot.emit('connected');
    await waitFor(() => commands.filter((c) => c === 'list').length > 3);
    bot.emit('disconnected');
    assert.deepEqual(
        commands.filter((c) => c !== 'list'),
        ['recipe give ok_1 *'],
    );
    const warnings = logs.filter(([m]) => /unsafe name: "@a"/.test(m));
    assert.equal(warnings.length, 1, 'warns once, not on every poll');
});

test('player-list survives responses that are not a player list', async () => {
    const bot = await makeBot({ 'player-list': FAST });
    const replies = ['', 'Unknown command', online('fidian')];
    answer(bot, () => replies.shift() ?? online('fidian'));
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
    respond(online('fidian'));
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
