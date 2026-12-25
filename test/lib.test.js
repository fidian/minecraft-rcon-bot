import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
    chmod,
    mkdtemp,
    readdir,
    readlink,
    rm,
    symlink,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { fakeRcon } from './helpers/fake-rcon.js';
import { answer, logs, sleep, waitFor } from './helpers/util.js';
import { BotControl, parseDuration } from '../dist/lib/bot-control.js';
import { accessByOthers, loadConfig } from '../dist/lib/load-config.js';
import { loadPlugin } from '../dist/lib/load-plugin.js';

let dir;
before(async () => (dir = await mkdtemp(join(tmpdir(), 'rcon-bot-'))));
after(() => rm(dir, { recursive: true }));

async function save(name, content) {
    const path = join(dir, name);
    await writeFile(path, content, { mode: 0o600 });
    return path;
}

const bot = new BotControl();
const BIN = new URL('../dist/bin/bot.js', import.meta.url).pathname;
const run = (args, options = {}) =>
    new Promise((resolve) => {
        const child = execFile(
            process.execPath,
            [BIN, ...args],
            // Longer than any waitFor(). The bot handles other signals.
            { timeout: 10000, killSignal: 'SIGKILL', ...options },
            (err, stdout, stderr) =>
                resolve({
                    code: err ? (err.code ?? err.signal) : 0,
                    output: stdout + stderr,
                }),
        );
        options.onChild?.(child);
    });

test('parseDuration', () => {
    assert.equal(parseDuration('1m 5s'), 65000);
    assert.throws(() => parseDuration('soon'), /Invalid duration/);
});

test('commandTemplate only replaces known parameters', () => {
    assert.equal(
        bot.commandTemplate('{A} {B} {toString} {text:"$&"}', { A: '$&{B}' }),
        '$&{B} {B} {toString} {text:"$&"}',
    );
});

test('commandSequence runs commands, delays, callbacks, and guards', async () => {
    const control = new BotControl();
    const commands = answer(control, () => '');
    let called = 0;
    const items = ['a {N}', 10, () => called++, 'b'];
    await control.commandSequence(items, { parameters: { N: 1 } });
    assert.deepEqual(commands, ['a 1', 'b']);
    assert.equal(called, 1);
    assert.equal(items.length, 4);
    await control.commandSequence(['c', 'd'], { guard: () => false });
    assert.equal(commands.length, 2);
    await control.commandSequence([]);
});

test('listeners can be removed', () => {
    const control = new BotControl();
    let count = 0;
    const remove = control.on('connected', () => count++);
    control.emit('connected');
    remove();
    control.emit('connected');
    assert.equal(count, 1);
});

test('loadConfig accepts YAML and JSON', async () => {
    const yaml = await save(
        'ok.yaml',
        '- import: a\n  config: &c\n    x: 1\n- import: b\n  config:\n    <<: *c\n- import: c\n  config:\n',
    );
    assert.deepEqual(await loadConfig(bot, yaml), [
        { import: 'a', config: { x: 1 } },
        { import: 'b', config: { x: 1 } },
        { import: 'c', config: {} },
    ]);
    const json = await save('ok.json', '[{"import":"a"}]');
    assert.deepEqual(await loadConfig(bot, json), [
        { import: 'a', config: {} },
    ]);
    await assert.rejects(
        loadConfig(bot, await save('bad.yaml', 'a: 1')),
        /Invalid config/,
    );
    await assert.rejects(loadConfig(bot, join(dir, 'missing')), /ENOENT/);
});

for (const [mode, owner, uid, expected] of [
    [0o600, 1000, 1000, ''],
    [0o711, 1000, 1000, ''],
    [0o604, 1000, 1000, 'read'],
    [0o640, 1000, 1000, 'read'],
    [0o600, 1001, 1000, 'read and write'],
    [0o400, 1001, 0, 'read and write'],
    [0o640, 0, 1000, ''],
    [0o640, 0, 0, 'read'],
    [0o644, 0, 1000, 'read'],
    [0o600, 0, 0, ''],
    [0o602, 1000, 1000, 'write'],
    [0o620, 1000, 1000, 'write'],
    [0o660, 0, 1000, 'write'],
    [0o666, 1000, 1000, 'read and write'],
]) {
    test(`accessByOthers: ${mode.toString(8)}, owner ${owner}, bot ${uid}`, () => {
        // File type bits, as in a real mode, must not matter.
        const stats = { mode: 0o100000 | mode, uid: owner };
        assert.equal(accessByOthers(stats, uid), expected);
        assert.equal(accessByOthers(stats, undefined), '', 'Windows');
    });
}

test(
    'loadConfig closes the file',
    { skip: process.platform !== 'linux' },
    async () => {
        const path = await save('closed.yaml', '- import: a\n');
        await loadConfig(bot, path);
        const fds = await readdir('/proc/self/fd');
        const files = await Promise.all(
            fds.map((fd) => readlink(`/proc/self/fd/${fd}`).catch(() => '')),
        );
        assert.ok(!files.some((file) => file.endsWith('/closed.yaml')));
    },
);

test(
    'loadConfig warns when others can read the file, also through a link',
    { skip: process.platform === 'win32' },
    async () => {
        const path = await save(
            'open.yaml',
            '- import: a\n  config: { password: hunter2 }\n',
        );
        const link = join(dir, 'link.yaml');
        await symlink(path, link);
        const warnings = async (file) => {
            logs.length = 0;
            assert.equal((await loadConfig(bot, file)).length, 1);
            return logs.map(String);
        };
        assert.deepEqual(await warnings(path), []);
        assert.deepEqual(await warnings(link), [], 'the link itself is 0777');
        await chmod(path, 0o644);
        for (const file of [path, link]) {
            const seen = await warnings(file);
            assert.equal(seen.length, 1);
            assert.ok(seen[0].includes(`other users can read ${file}`));
            assert.ok(!seen[0].includes('hunter2'));
        }
    },
);

for (const [name, lines] of [
    ['bad indentation', '    password: hunter2\n   bad: [\n'],
    ['an unquoted *', '    password: *hunter2\n'],
    ['an unquoted !', '    password: !hunter2\n'],
    ['an unquoted ! and text', '    password: !hunter2 more\n'],
]) {
    test(`a YAML mistake does not print the password: ${name}`, async () => {
        const path = await save(
            'secret.yaml',
            `- import: x\n  config:\n${lines}`,
        );
        const { code, output } = await run([path]);
        assert.equal(code, 1);
        assert.match(
            output,
            /^Invalid YAML in config at line \d+, column \d+; quote values that start with special characters\n$/,
        );
        await assert.rejects(
            loadConfig(bot, path),
            (err) => err.cause === undefined && !err.stack.includes('hunter2'),
        );
    });
}

for (const [name, content] of [
    [
        'wrong type in plugin settings',
        '- import: "../plugins/rcon.js"\n  config: { host: h, password: 8675309 }',
    ],
    [
        'list in plugin settings',
        '- import: "../plugins/rcon.js"\n  config: { host: h, password: ["8675309"] }',
    ],
    ['wrong structure', 'password: "8675309"'],
    ['settings not a map', '- import: x\n  config: "8675309"'],
]) {
    test(`a validation error does not print the password: ${name}`, async () => {
        const { code, output } = await run([await save('type.yaml', content)]);
        assert.equal(code, 1);
        assert.match(output, /expected|Invalid/);
        assert.ok(!output.includes('8675309'));
    });
}

test('loadPlugin reports plugins that cannot be used', async () => {
    const load = async (name, code, config = {}) =>
        loadPlugin(bot, {
            import: pathToFileURL(await save(name, code)).href,
            config,
        });
    await load('ok.mjs', 'export default (bot, c) => { c.ran = 1; }');
    await assert.rejects(load('none.mjs', 'export const a = 1;'), /not export/);
    await assert.rejects(load('syntax.mjs', 'nope('), /Error importing/);
    await assert.rejects(
        load('throws.mjs', 'export default () => { throw new Error("no"); }'),
        /Error initializing.*no/,
    );
});

test('command line requires a config file', async () => {
    const { code, output } = await run([]);
    assert.equal(code, 1);
    assert.match(output, /Usage/);
});

test('command line connects using the config file', async () => {
    const server = await fakeRcon();
    const path = await save(
        'run.yaml',
        `- import: "../plugins/bot-control.js"
- import: "../plugins/rcon.js"
  config: { host: 127.0.0.1, port: ${server.port}, password: test }
- import: "../plugins/initialize-commands.js"
  config: { initializeCommands: ["hello"] }
`,
    );
    let child;
    const done = run([path], { onChild: (c) => (child = c) });
    await waitFor(() => server.commands.includes('hello'), 'hello', 5000);
    await sleep(20);
    child.kill();
    const { output } = await done;
    server.close();
    assert.ok(!/password|: test/.test(output));
});

async function runWithServer(
    server,
    { delay = '20ms', plugin = '../plugins/stats.js', onChild } = {},
) {
    const path = await save(
        'exit.yaml',
        `- import: "../plugins/bot-control.js"
- import: "${plugin}"
- import: "../plugins/player-list.js"
- import: "../plugins/rcon.js"
  config: { host: 127.0.0.1, port: ${server.port}, password: test, reconnectDelayDuration: ${delay}, retryConnectionAttempts: 2 }
`,
    );
    return run([path], { onChild });
}

test('exits with code 1 when the server is gone', async () => {
    const server = await fakeRcon();
    server.close();
    const { code, output } = await runWithServer(server);
    assert.equal(code, 1);
    assert.match(output, /attempt 2 of 2[^]*retries exhausted/);
});

test('exits with code 1 when the password is wrong', async () => {
    const server = await fakeRcon({ password: 'other' });
    const { code, output } = await runWithServer(server);
    server.close();
    assert.equal(code, 1);
    assert.equal(server.connections, 3);
    assert.match(output, /invalid password/);
});

test('exits with code 1 when a working connection is lost for good', async () => {
    const server = await fakeRcon();
    const done = runWithServer(server);
    await waitFor(() => server.commands.length, 'a command', 5000);
    server.close();
    const { code, output } = await done;
    assert.equal(code, 1);
    assert.match(output, /Authentication successful[^]*retries exhausted/);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
    test(
        `exits with code 0 on ${signal}`,
        { skip: process.platform === 'win32' },
        async () => {
            for (const online of [true, false]) {
                const server = await fakeRcon();
                if (!online) {
                    server.close();
                }
                let child;
                let output = '';
                const done = runWithServer(server, {
                    delay: '1h',
                    onChild: (c) => {
                        child = c;
                        c.stdout.on('data', (data) => (output += data));
                    },
                });
                const ready = online ? /successful/ : /will reconnect/;
                await waitFor(() => ready.test(output), 'start', 5000);
                child.kill(signal);
                const result = await done;
                server.close();
                assert.equal(result.code, 0);
                assert.match(result.output, new RegExp(`Received ${signal}`));
                assert.equal(child.signalCode, null);
            }
        },
    );
}

for (const command of ['short', 'x'.repeat(2000)]) {
    test(`a plugin that repeats a refused command does not freeze the bot: ${command.length} bytes`, async () => {
        const plugin = await save(
            'loop.mjs',
            `export default (bot) => {
                (async () => {
                    while (true) {
                        try { await bot.command('${command}'); } catch {}
                    }
                })();
            }`,
        );
        const server = await fakeRcon();
        let child;
        const done = runWithServer(server, {
            plugin,
            onChild: (c) => (child = c),
        });
        await waitFor(
            () => server.commands.includes('list uuids'),
            'connection',
            5000,
        );
        await sleep(1500); // Until the first refusal, and some more
        child.kill();
        assert.equal((await done).code, 0);

        // While it can not connect, the loop must not keep it running either.
        server.close();
        assert.equal((await runWithServer(server, { plugin })).code, 1);
    });
}

test('a plugin can wait for a refused command during its setup', async () => {
    const server = await fakeRcon();
    const plugin = await save(
        'caught.mjs',
        `export default async (bot) => {
            await bot.command('early').catch(() => console.log('refused'));
        }`,
    );
    let child;
    const done = runWithServer(server, {
        plugin,
        onChild: (c) => (child = c),
    });
    await waitFor(() => server.commands.length, 'connection', 5000);
    child.kill();
    const { code, output } = await done;
    assert.equal(code, 0);
    assert.match(output, /refused[^]*Authentication successful/);

    await save('uncaught.mjs', `export default (bot) => bot.command('early');`);
    const failed = await runWithServer(server, {
        plugin: join(dir, 'uncaught.mjs'),
    });
    server.close();
    assert.equal(failed.code, 1);
    assert.match(failed.output, /Error initializing.*not connected/);
});

test('a forgotten timer does not keep the bot alive after it gives up', async () => {
    const plugin = await save(
        'timer.mjs',
        `export default (bot) => {
            setInterval(() => {}, 1000);
            bot.on('shutdown', () => setTimeout(() => console.log('cleaned up'), 50));
        }`,
    );
    const server = await fakeRcon();
    server.close();
    for (const signal of [null, 'SIGTERM']) {
        let child;
        let output = '';
        const done = runWithServer(server, {
            plugin,
            onChild: (c) => {
                child = c;
                c.stdout.on('data', (data) => (output += data));
            },
        });
        await waitFor(() => /cleaned up/.test(output), 'cleanup', 5000);
        if (signal) {
            child.kill(signal);
        }
        const result = await done;
        assert.equal(result.code, 1);
        assert.equal(child.signalCode, null);
        assert.equal(/Received SIGTERM/.test(result.output), signal !== null);
    }
});
