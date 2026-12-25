import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import {
    answer,
    logs,
    makeBot,
    record,
    sleep,
    waitFor,
} from './helpers/util.js';

let dir;
before(async () => (dir = await mkdtemp(join(tmpdir(), 'rcon-bot-'))));
after(() => rm(dir, { recursive: true }));

test('command plugins fill in their replacements', async () => {
    const bot = await makeBot({
        'afk-commands': {
            initCommands: ['init'],
            resetCommands: ['reset {PLAYER}'],
            afkCommands: ['afk {PLAYER}'],
            backCommands: ['back {PLAYER}'],
        },
        'death-commands': {
            deathCommands: ['died {PLAYER} {X} {Y} {Z} {DIMENSION} {OTHER}'],
        },
        'initialize-commands': { initializeCommands: ['start'] },
        'player-greeting': { commands: ['hi {PLAYER}'] },
    });
    const commands = answer(bot, () => '');
    const player = 'p';
    bot.emit('connected');
    bot.emit('player-list:join', { player });
    bot.emit('player-afk:away', { player });
    bot.emit('player-afk:back', { player });
    bot.emit('player-death', { player, x: 1, y: 2, z: 3, dimension: 'd' });
    await sleep(5);
    assert.deepEqual(commands.sort(), [
        'afk p',
        'back p',
        'died p 1 2 3 d {OTHER}',
        'hi p',
        'init',
        'reset p',
        'start',
    ]);
});

test('command plugins survive failing commands', async () => {
    const list = ['x'];
    const bot = await makeBot({
        'afk-commands': {
            initCommands: list,
            resetCommands: list,
            afkCommands: list,
            backCommands: list,
        },
        'death-commands': { deathCommands: list },
        'initialize-commands': { initializeCommands: list },
        'player-greeting': { commands: list },
    });
    answer(bot, () => {
        throw new Error('no');
    });
    bot.emit('connected');
    for (const event of [
        'player-list:join',
        'player-afk:away',
        'player-afk:back',
        'player-death',
    ]) {
        bot.emit(event, { player: 'p' });
    }
    await sleep(5);
});

test('commands that can never be sent are reported at the start', async () => {
    const start = async (command) => {
        logs.length = 0;
        const commands = ['ok', 5, command];
        const bot = await makeBot({ 'player-greeting': { commands } });
        assert.ok(bot, 'keeps running');
        return logs.map(String);
    };
    // Placeholders could turn out to be empty, so they do not count.
    assert.deepEqual(await start('{PLAYER}' + 'a'.repeat(1446)), []);
    const errors = await start('say {PLAYER}' + 'a'.repeat(1443));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Error in config: .*1447 bytes.*say aaa/);
});

test('stats are collected and logged until shutdown', async () => {
    const bot = await makeBot({ stats: { updateIntervalDuration: '10ms' } });
    logs.length = 0;
    bot.emit('ready');
    bot.emit('stats:update', { a: 1 });
    const lines = () => logs.filter(([m]) => /Stats:$/.test(m));
    await waitFor(() => lines().length);
    bot.emit('shutdown');
    const count = lines().length;
    await sleep(30);
    assert.equal(lines()[0][1].a, 1);
    assert.ok(lines()[0][1]['bot-control:activeListeners'] > 0);
    assert.equal(lines().length, count);
});

test('claimed-chunks announces entering, leaving, and changed claims', async () => {
    const file = join(dir, 'markers.json');
    const save = (keys) =>
        writeFile(
            file,
            JSON.stringify({
                claims: {
                    markers: Object.fromEntries(keys.map((k) => [k, {}])),
                },
            }),
        );
    await save(['Chunk -1, 0', 'Chunk 5, 5', 'not a chunk']);
    logs.length = 0;
    const bot = await makeBot({
        'claimed-chunks': {
            enterText: 'in "quotes"',
            enterColor: 'red',
            leaveText: 'out',
            leaveColor: 'blue',
            claimFiles: {
                o: file,
                missing: join(dir, 'nothing.json'),
                gone: join(dir, 'no-dir', 'nothing.json'),
            },
        },
    });
    const commands = answer(bot, () => '');
    const move = (x, z, dimension = 'o') =>
        bot.emit('player-position:update', { player: 'p', x, z, dimension });
    const enter = 'title p actionbar {"text":"in \\"quotes\\"","color":"red"}';
    const leave = 'title p actionbar {"text":"out","color":"blue"}';
    try {
        await waitFor(() => logs.some(([m]) => /loaded 2 claimed/.test(m)));
        bot.emit('player-list:join', { player: 'p' });
        move(0, 0);
        assert.deepEqual(commands, []);
        move(-1, 0);
        move(-2, 1); // Same chunk
        move(-1, 0, 'missing');
        assert.deepEqual(commands, [enter, leave]);

        // Broken files keep the old claims.
        await writeFile(file, '{"claims"');
        await sleep(350);
        move(-1, 0);
        assert.deepEqual(commands, [enter, leave, enter]);

        // A claim that goes away is announced without the player moving.
        await save([]);
        await waitFor(() => commands.length === 4);
        assert.equal(commands[3], leave);
        bot.emit('player-list:leave', { player: 'p' });
        bot.emit('disconnected');
    } finally {
        bot.emit('shutdown');
    }
});

test('claimed-chunks retries a file that was only half written', async () => {
    const file = join(dir, 'half.json');
    const time = new Date(1e12);
    // Both writes have the same modification time.
    const save = async (content) => {
        await writeFile(file, content);
        await utimes(file, time, time);
    };
    await save('{"claims"');
    logs.length = 0;
    const bot = await makeBot({
        'claimed-chunks': { claimFiles: { o: file } },
    });
    try {
        await sleep(50);
        await save('{"claims":{"markers":{"Chunk 0, 0":{}}}}');
        await waitFor(() => logs.some(([m]) => /loaded 1 claimed/.test(m)));
    } finally {
        bot.emit('shutdown');
    }
});
