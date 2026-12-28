import { AddressInfo, createConnection, createServer, Server, Socket } from 'net';

/**
 * A TCP proxy in front of a real Redis, so a test can take Redis away from the app without
 * stopping the server: `cut` refuses connections, `freeze` keeps them open but silent.
 */
export class RedisProxy {
    private server?: Server;
    private readonly sockets = new Set<Socket>();
    private port = 0;
    private frozen = false;

    constructor(private readonly target: URL) {}

    get url(): string {
        return `redis://127.0.0.1:${this.port}`;
    }

    async restore(): Promise<void> {
        this.frozen = false;
        for (const socket of this.sockets) socket.resume();
        if (this.server) return;
        this.server = createServer((client) => {
            const upstream = createConnection(Number(this.target.port || 6379), this.target.hostname);
            for (const [from, to] of [[client, upstream], [upstream, client]]) {
                this.sockets.add(from);
                from.on('data', (chunk) => to.write(chunk));
                from.on('error', () => from.destroy());
                from.on('close', () => {
                    this.sockets.delete(from);
                    to.destroy();
                });
                if (this.frozen) from.pause();
            }
        });
        await new Promise<void>((resolve) => this.server!.listen(this.port, '127.0.0.1', resolve));
        this.port = (this.server.address() as AddressInfo).port;
    }

    freeze(): void {
        this.frozen = true;
        for (const socket of this.sockets) socket.pause();
    }

    async cut(): Promise<void> {
        const server = this.server;
        this.server = undefined;
        for (const socket of this.sockets) socket.destroy();
        if (server) await new Promise((resolve) => server.close(resolve));
    }
}
