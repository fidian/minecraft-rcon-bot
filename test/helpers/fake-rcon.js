import { createServer } from 'node:net';
import { once } from 'node:events';

export function packet(id, type, body = '') {
    const text = Buffer.from(body, 'utf8');
    const buffer = Buffer.alloc(14 + text.length);
    buffer.writeInt32LE(10 + text.length, 0);
    buffer.writeInt32LE(id, 4);
    buffer.writeInt32LE(type, 8);
    text.copy(buffer, 12);
    return buffer;
}

/**
 * A tiny in-process RCON server on a random loopback port.
 *
 * `reply(command, socket, id)` returns a string, an array of strings (a split
 * response), or undefined when it does not respond by itself.
 */
export async function fakeRcon({ password = 'test', reply = () => '' } = {}) {
    const state = { commands: [], connections: 0, sockets: new Set() };
    const server = createServer((socket) => {
        state.connections++;
        state.sockets.add(socket);
        socket.on('error', () => {});
        socket.on('close', () => state.sockets.delete(socket));
        socket.on('data', (data) => {
            // Minecraft reads up to 1460 bytes and hangs up if that is not
            // exactly one packet.
            if (data.length > 1460 || data.readInt32LE(0) !== data.length - 4) {
                socket.destroy();
                return;
            }

            const id = data.readInt32LE(4);
            const type = data.readInt32LE(8);
            const body = data.toString('utf8', 12, data.length - 2);

            if (type === 3) {
                state.onLogin
                    ? state.onLogin(socket, id)
                    : socket.write(packet(body === password ? id : -1, 2));
                return;
            }

            state.commands.push(body);
            const response =
                body === 'seed' && !state.ownSeed
                    ? 'Seed: [1]'
                    : reply(body, socket, id);

            if (response !== undefined) {
                for (const part of [response].flat()) {
                    socket.write(packet(id, 0, part));
                }
            }
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    state.port = server.address().port;
    state.drop = () => state.sockets.forEach((s) => s.destroy());
    state.close = () => {
        state.drop();
        server.close();
    };
    return state;
}
