import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { fakeRcon, packet } from './helpers/fake-rcon.js';
import { MAX_COMMAND_BYTES } from '../dist/lib/bot-control.js';
import { logs, makeBot, record, sleep, waitFor } from './helpers/util.js';

const cleanup = [];
afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

async function start(serverOptions, rconOptions, controlOptions = {}) {
    const server = await fakeRcon(serverOptions);
    cleanup.push(() => server.close());
    const bot = await makeBot({
        'bot-control': controlOptions,
        rcon: {
            host: '127.0.0.1',
            port: server.port,
            password: 'test',
            reconnectDelayDuration: '20ms',
            retryConnectionAttempts: 0,
            ...rconOptions,
        },
    });
    bot.refusalDelayMs = 20;
    const seen = Object.fromEntries(
        ['connected', 'disconnected', 'shutdown', 'rcon:error'].map((e) => [
            e,
            record(bot, e),
        ]),
    );
    return { bot, seen, server };
}

async function connect(...args) {
    const context = await start(...args);
    context.bot.emit('ready');
    await waitFor(() => context.seen.connected.length === 1, 'connected');
    return context;
}

test('runs commands in order and joins split responses', async () => {
    const { bot, server } = await connect({
        reply: (c) => (c === 'long' ? ['a'.repeat(4096), 'b'] : `ran ${c}`),
    });
    const results = await Promise.all([
        bot.command('one'),
        bot.command('long'),
        bot.command('two'),
    ]);
    assert.deepEqual(results, ['ran one', 'a'.repeat(4096) + 'b', 'ran two']);
    assert.deepEqual(server.commands, ['one', 'long', 'two', 'seed']);
});

test('handles packets split at any byte and several packets at once', async () => {
    const { bot } = await connect({
        reply: (c, socket, id) => {
            const data = Buffer.concat([
                packet(id, 0, 'x'),
                packet(id, 0, 'y'),
            ]);
            socket.setNoDelay(true);
            socket.write(data.subarray(0, 2));
            setTimeout(() => socket.write(data.subarray(2, 13)), 10);
            setTimeout(() => socket.write(data.subarray(13)), 20);
        },
    });
    assert.equal(await bot.command('go'), 'xy');
});

test('sends and receives UTF-8', async () => {
    const { bot, server } = await connect({ reply: (c) => c });
    assert.equal(await bot.command('say café ☃'), 'say café ☃');
    assert.equal(server.commands[0], 'say café ☃');
});

test('reports a wrong password without revealing it', async () => {
    const { bot, seen } = await start({}, { password: 'wrong-pw' });
    logs.length = 0;
    bot.emit('ready');
    await waitFor(() => seen.shutdown.length);
    assert.match(seen['rcon:error'][0].message, /invalid password/);
    assert.equal(seen.connected.length, 0);
    assert.ok(!JSON.stringify(logs).includes('wrong-pw'));
});

test('reconnects once per lost connection', async () => {
    const { seen, server } = await connect({}, { retryConnectionAttempts: 3 });
    server.drop();
    await waitFor(() => seen.connected.length === 2, 'reconnect');
    await sleep(100);
    assert.equal(server.connections, 2);
    assert.equal(seen.disconnected.length, 1);
    assert.equal(seen.shutdown.length, 0);
});

test('shuts down after the configured number of retries', async () => {
    const { bot, seen, server } = await start(
        {},
        { password: 'wrong', retryConnectionAttempts: 2 },
    );
    bot.emit('ready');
    await waitFor(() => seen.shutdown.length, 'shutdown');
    await sleep(60);
    assert.equal(server.connections, 3);
    assert.equal(seen.shutdown.length, 1);
});

test('a partial packet does not corrupt the next connection', async () => {
    const { bot, seen, server } = await connect(
        {
            reply: (c, socket, id) => {
                if (c === 'cut') {
                    socket.end(packet(id, 0, 'partial').subarray(0, 9));
                    return undefined;
                }
                return 'fine';
            },
        },
        { retryConnectionAttempts: 3 },
    );
    await assert.rejects(bot.command('cut'));
    await waitFor(() => seen.connected.length === 2, 'reconnect');
    assert.equal(await bot.command('next'), 'fine');
    assert.equal(server.connections, 2);
});

for (const length of [-10, 0, 9, 0x7fffffff]) {
    test(`rejects packet length ${length}`, async () => {
        const { bot, seen } = await connect({
            reply: (c, socket) => {
                const bad = Buffer.alloc(16);
                bad.writeInt32LE(length, 0);
                socket.write(bad);
            },
        });
        await assert.rejects(bot.command('bad'));
        assert.match(seen['rcon:error'][0].message, /invalid packet length/);
        assert.equal(seen.shutdown.length, 1);
    });
}

test('disconnects on unexpected packet types', async () => {
    for (const [type, pattern] of [
        [7, /unknown type 7/],
        [2, /unexpected requestId/],
        [-1, /error packet/],
    ]) {
        const { bot, seen } = await connect({
            reply: (c, socket) => void socket.write(packet(999, type)),
        });
        await assert.rejects(bot.command('x'));
        assert.match(seen['rcon:error'][0].message, pattern);
    }
});

test('gives up when the server never answers the login', async () => {
    const { bot, seen, server } = await start({}, { timeoutDuration: '30ms' });
    server.onLogin = () => {};
    bot.emit('ready');
    await waitFor(() => seen.shutdown.length);
    assert.match(seen['rcon:error'][0].message, /Authentication timeout/);
});

test('an old authentication timeout does not end a newer connection', async () => {
    const { bot, seen, server } = await start(
        {},
        { timeoutDuration: '80ms', retryConnectionAttempts: 3 },
    );
    server.onLogin = (socket) => {
        server.onLogin = undefined;
        socket.destroy();
    };
    bot.emit('ready');
    await waitFor(() => seen.connected.length === 1, 'reconnect');
    await sleep(120);
    assert.equal(seen.disconnected.length, 1);
});

test('refuses commands before connecting and authenticating', async () => {
    const { bot, seen } = await start({});
    bot.emit('rcon:request', { requestId: 1, body: 'x' });
    bot.emit('rcon:connect');
    assert.match(seen['rcon:error'][0].message, /not connected/);
    bot.emit('rcon:disconnect');
});

test('survives a server that stops answering', async () => {
    const { bot, server } = await connect(
        { reply: (c) => (c === 'seed' ? undefined : 'ok') },
        {},
        { commandTimeoutDuration: '40ms' },
    );
    server.ownSeed = true;
    // The first packet arrives, but the end of the response never does.
    await assert.rejects(bot.command('lag'), { code: 'BOT_CONTROL_TIMEOUT' });
    await sleep(80);
    server.ownSeed = false;
    assert.equal(await bot.command('after'), 'ok');
});

test('rejects sent commands immediately on disconnect', async () => {
    const { bot, server } = await connect({ reply: () => undefined });
    const pending = [bot.command('a'), bot.command('b')];
    setTimeout(() => server.drop(), 20);
    for (const result of await Promise.allSettled(pending)) {
        assert.equal(result.reason?.code, 'BOT_CONTROL_COMMAND_CANCELLED');
    }
});

test('sends the longest command and refuses anything longer', async () => {
    const { bot, seen, server } = await connect({ reply: () => 'ok' });
    assert.equal(MAX_COMMAND_BYTES, 1446);
    const longest = [
        'a'.repeat(1446),
        'é'.repeat(723), // 2 bytes each
        '😀'.repeat(361) + 'ab', // 4 bytes each
    ];
    for (const command of longest) {
        assert.equal(await bot.command(command), 'ok');
        assert.equal(server.commands.at(-2), command); // The last is "seed"
    }
    const sent = server.commands.length;
    logs.length = 0;
    for (const command of longest) {
        await assert.rejects(bot.command(command + 'x'), {
            code: 'BOT_CONTROL_COMMAND_TOO_LONG',
            message: /too long: 1447 bytes, .* at most 1446/,
        });
    }
    assert.equal(logs.length, 3);
    assert.equal(server.commands.length, sent);
    assert.equal(await bot.command('next'), 'ok');
    assert.equal(seen.disconnected.length, 0);
});

test('a refused command ends its list and nothing else', async () => {
    const { bot, seen, server } = await connect({ reply: () => 'ok' });
    const items = ['first', 'say {TEXT}', 'last'];
    const run = (length) =>
        bot.commandSequence(items, {
            parameters: { TEXT: 'x'.repeat(length) },
        });
    const sent = () => server.commands.filter((c) => c !== 'seed');
    await assert.rejects(run(1443), { code: 'BOT_CONTROL_COMMAND_TOO_LONG' });
    assert.deepEqual(sent(), ['first']);
    await run(1442);
    assert.equal(sent().length, 4);
    assert.equal(seen.disconnected.length, 0);
});

test('rcon:request does not send a command that is too long', async () => {
    const { bot, seen, server } = await connect({ reply: () => 'ok' });
    bot.emit('rcon:request', { requestId: 5, body: 'a'.repeat(1447) });
    assert.match(seen['rcon:error'][0].message, /too long/);
    assert.equal(await bot.command('next'), 'ok');
    assert.equal(server.commands[0], 'next');
});

const NOT_CONNECTED = { code: 'BOT_CONTROL_NOT_CONNECTED' };

test('rejects commands until the login succeeds', async () => {
    const { bot, seen, server } = await start({ reply: () => 'ok' });
    let login;
    server.onLogin = (socket, id) =>
        (login = () => socket.write(packet(id, 2)));
    await assert.rejects(bot.command('before ready'), NOT_CONNECTED);
    bot.emit('ready');
    await assert.rejects(bot.command('connecting'), NOT_CONNECTED);
    await waitFor(() => login, 'login');
    await assert.rejects(bot.command('logging in'), NOT_CONNECTED);
    // A plugin that listens to the login itself can send commands already.
    let first;
    bot.on('rcon:authenticate', () => (first = bot.command('first')));
    login();
    await waitFor(() => first, 'login');
    assert.equal(await first, 'ok');
    assert.equal(server.commands[0], 'first');
    assert.deepEqual(seen['rcon:error'], []);
});

test('commands during an outage do not hold up those after it', async () => {
    const { bot, seen, server } = await connect(
        { reply: (c) => (c.startsWith('lost') ? undefined : 'ok') },
        { retryConnectionAttempts: 3 },
    );
    // Handle rejections at once, like a plugin has to.
    const code = (promise) => promise.catch((err) => err.code);
    const during = [];
    for (const event of ['rcon:disconnect', 'disconnected']) {
        bot.on(event, () => during.push(code(bot.command(event))));
    }
    let retry;
    const lost = [bot.command('lost 1'), bot.command('lost 2')];
    lost[0].catch(() => (retry = code(bot.command('retry'))));
    const settled = Promise.allSettled(lost);
    await waitFor(() => server.commands.length === 1, 'sent');
    server.commands.length = 0;
    server.drop();
    for (const { reason } of await settled) {
        assert.equal(reason?.code, 'BOT_CONTROL_COMMAND_CANCELLED');
    }
    assert.equal(await retry, NOT_CONNECTED.code);
    assert.deepEqual(await Promise.all(during), [
        NOT_CONNECTED.code,
        NOT_CONNECTED.code,
    ]);
    await waitFor(() => seen.connected.length === 2, 'reconnect');
    // The default timeout is 10 seconds, so a blocked queue would show here.
    const started = Date.now();
    assert.equal(await bot.command('after'), 'ok');
    assert.ok(Date.now() - started < 2000);
    assert.equal(server.commands[0], 'after');
});

test('a command list during an outage fails quietly', async () => {
    const { bot } = await start({});
    const unhandled = [];
    const listener = (err) => unhandled.push(err);
    process.on('unhandledRejection', listener);
    cleanup.push(() => process.off('unhandledRejection', listener));
    const module = await import('../dist/plugins/player-greeting.js');
    module.default(bot, { commands: ['a', 'b', 'x'.repeat(2000)] });
    logs.length = 0;
    for (let i = 0; i < 20; i++) {
        bot.emit('player-list:join', { player: 'p' });
    }
    await assert.rejects(bot.commandSequence(['a', 'b']), NOT_CONNECTED);
    await sleep(50);
    assert.deepEqual(unhandled, []);
    // Connections of earlier tests can still log that they closed.
    const about = logs.map(String).filter((line) => /command/i.test(line));
    assert.deepEqual(about, []);
});

test('follows the login no matter in which order plugins load', async () => {
    const bot = await makeBot({}); // Without the bot-control plugin
    bot.refusalDelayMs = 20;
    const requests = record(bot, 'rcon:request');
    bot.emit('rcon:authenticate');
    bot.command('sent', { timeoutMs: 10 }).catch(() => {});
    assert.equal(requests.length, 1);
    bot.emit('rcon:disconnect');
    await assert.rejects(bot.command('refused'), NOT_CONNECTED);
    assert.equal(requests.length, 1);
});

test('a refused command is not sent when the connection comes back', async () => {
    const bot = await makeBot({});
    bot.refusalDelayMs = 50;
    const requests = record(bot, 'rcon:request');
    const refused = bot.command('refused');
    bot.emit('rcon:authenticate');
    bot.command('sent', { timeoutMs: 10 }).catch(() => {});
    assert.deepEqual(
        requests.map(({ body }) => body),
        ['sent'],
    );
    await assert.rejects(refused, NOT_CONNECTED);
    assert.equal(requests.length, 1);
});

test('a plugin that keeps trying does not keep the bot busy', async () => {
    const bot = await makeBot({});
    assert.equal(bot.refusalDelayMs, 1000);
    bot.refusalDelayMs = 50;
    const end = Date.now() + 200;
    let attempts = 0;
    while (Date.now() < end) {
        await assert.rejects(bot.command('x'), NOT_CONNECTED);
        attempts++;
    }
    assert.ok(attempts <= 5, `${attempts} attempts`);
});
