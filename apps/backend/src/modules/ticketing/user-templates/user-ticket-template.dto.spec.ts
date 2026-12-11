import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserTicketTemplateDto, UpdateUserTicketTemplateDto } from './user-ticket-template.dto';

const base = { ticketType: 'service', label: 'VPN', title: 'Reset akun VPN', description: 'Mohon reset', priority: 'MEDIUM' };
const errorsOf = async (cls: any, body: object) => (await validate(plainToInstance(cls, body) as object)).map((e) => e.property);

describe('user ticket template DTOs', () => {
    it('accepts a valid template and turns empty optional fields into null', async () => {
        const dto = plainToInstance(CreateUserTicketTemplateDto, { ...base, device: '', category: ' NETWORK ' });
        expect(await validate(dto)).toEqual([]);
        expect(dto.device).toBeNull();
        expect(dto.category).toBe('NETWORK');
    });

    it.each([
        ['ticketType', { ticketType: 'zoom' }],
        ['priority', { priority: 'HARDWARE_INSTALLATION' }],
        ['label', { label: 'x' }],
        ['title', { title: 'abc' }],
    ])('rejects an invalid %s', async (property, patch) => {
        expect(await errorsOf(CreateUserTicketTemplateDto, { ...base, ...patch })).toContain(property);
    });

    it('update allows partial bodies but not moving the template to another form', async () => {
        expect(await errorsOf(UpdateUserTicketTemplateDto, { label: 'Baru' })).toEqual([]);
        // Same options as the global ValidationPipe (main.ts).
        const errors = await validate(plainToInstance(UpdateUserTicketTemplateDto, { ticketType: 'oracle-request' }) as object,
            { whitelist: true, forbidNonWhitelisted: true });
        expect(errors.map((e) => e.property)).toEqual(['ticketType']);
    });

    describe('description with a pasted Excel table', () => {
        const TABLE = '| a | b |\n| --- | --- |\n| c | d |';
        const formatLine = (json: string) => `<!--idesk-sheet ${json}-->`;

        it('accepts the same 10 000-character limit and format line as CreateTicketDto', async () => {
            const line = formatLine('{"v":1,"s":[{"b":1,"f":"#FFC7CE"}],"r":["1,0","1"],"m":[]}');
            const description = `${TABLE}\n${line}`;
            expect(description.length).toBeLessThanOrEqual(10_000);
            expect(await errorsOf(CreateUserTicketTemplateDto, { ...base, description })).toEqual([]);
        });

        it('rejects a description longer than the ticket form stores', async () => {
            expect(await errorsOf(CreateUserTicketTemplateDto, { ...base, description: 'x'.repeat(10_001) })).toContain('description');
        });

        it('rejects an unsafe format line, as it would never be stored on the ticket either', async () => {
            const description = `${TABLE}\n${formatLine('{"v":1,"s":[{"f":"url(x)"}],"r":[""],"m":[]}')}`;
            expect(await errorsOf(CreateUserTicketTemplateDto, { ...base, description })).toContain('description');
        });
    });
});
