export type BotEvents = {
    connected: () => void;
    disconnected: () => void;
    ready: () => void;
    shutdown: () => void;

    'player-afk:away': (payload: { player: string }) => void;
    'player-afk:back': (payload: { player: string }) => void;

    'player-death': (payload: {
        dimension: string;
        player: string;
        x: number;
        y: number;
        z: number;
    }) => void;

    'player-list:join': (payload: { player: string }) => void;
    'player-list:leave': (payload: { player: string }) => void;

    'player-position:update': (payload: {
        dimension: string;
        player: string;
        x: number;
        y: number;
        z: number;
    }) => void;

    'rcon:authenticate': () => void;
    'rcon:close': () => void;
    'rcon:connect': () => void;
    'rcon:disconnect': () => void;
    'rcon:end': () => void;
    'rcon:error': (err: Error) => void;
    'rcon:request': (payload: { requestId: number; body: string }) => void;
    'rcon:response': (payload: { requestId: number; body: string }) => void;
    'rcon:start': () => void;

    'stats:update': (payload: Record<string, any>) => void;
};
