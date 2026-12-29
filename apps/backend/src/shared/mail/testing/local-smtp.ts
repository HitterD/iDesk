import { AddressInfo, createServer, Server, Socket } from 'net';

export interface CapturedMail {
    to: string[];
    raw: string;
}

/**
 * Just enough SMTP on 127.0.0.1 to receive what nodemailer sends; recipients starting with "reject" get
 * a 550, and every recipient gets a passing 451 while `busy` or a 550 while `rejecting`.
 */
export class LocalSmtp {
    readonly mails: CapturedMail[] = [];
    busy = false;
    rejecting = false;
    private readonly sockets = new Set<Socket>();
    private server: Server;

    async start(): Promise<number> {
        this.server = createServer((socket) => this.serve(socket));
        await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
        return (this.server.address() as AddressInfo).port;
    }

    async stop(): Promise<void> {
        for (const socket of this.sockets) socket.destroy();
        await new Promise((resolve) => this.server.close(resolve));
    }

    private serve(socket: Socket): void {
        this.sockets.add(socket);
        socket.on('close', () => this.sockets.delete(socket));
        socket.on('error', () => undefined);
        let buffer = '';
        let inData = false;
        let to: string[] = [];
        const reply = (line: string) => socket.write(`${line}\r\n`);
        socket.setEncoding('latin1');
        reply('220 local');
        socket.on('data', (chunk: string) => {
            buffer += chunk;
            for (;;) {
                if (inData) {
                    const end = buffer.indexOf('\r\n.\r\n');
                    if (end < 0) return;
                    this.mails.push({ to, raw: buffer.slice(0, end).replace(/^\.\./gm, '.') });
                    buffer = buffer.slice(end + 5);
                    inData = false;
                    to = [];
                    reply('250 ok');
                    continue;
                }
                const end = buffer.indexOf('\r\n');
                if (end < 0) return;
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                const command = line.slice(0, 4).toUpperCase();
                if (command === 'DATA') {
                    inData = true;
                    reply('354 go');
                } else if (command === 'QUIT') {
                    reply('221 bye');
                    socket.end();
                } else if (command === 'RCPT') {
                    const address = /<(.*)>/.exec(line)?.[1] ?? '';
                    if (this.busy) reply('451 4.3.0 Try again later');
                    else if (this.rejecting || address.startsWith('reject')) reply('550 5.1.1 User unknown');
                    else {
                        to.push(address);
                        reply('250 ok');
                    }
                } else reply('250 ok');
            }
        });
    }
}

const decode = (headers: string, body: string): Buffer => {
    const encoding = /content-transfer-encoding:\s*(\S+)/i.exec(headers)?.[1]?.toLowerCase();
    if (encoding === 'base64') return Buffer.from(body.replace(/\s/g, ''), 'base64');
    if (encoding === 'quoted-printable') {
        const text = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        return Buffer.from(text, 'latin1');
    }
    return Buffer.from(body, 'latin1');
};

/** The leaf MIME parts of a captured message, decoded. */
export function mimeParts(raw: string): { headers: string; content: Buffer }[] {
    const split = raw.indexOf('\r\n\r\n');
    const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
    const body = raw.slice(split + 4);
    const boundary = /content-type:\s*multipart\/[^\r\n]*boundary="?([^";\r\n]+)/i.exec(headers)?.[1];
    if (!boundary) return [{ headers, content: decode(headers, body) }];
    return `\r\n${body}`
        .split(`\r\n--${boundary}`)
        .slice(1, -1)
        .flatMap((part) => mimeParts(part.replace(/^\r\n/, '')));
}
