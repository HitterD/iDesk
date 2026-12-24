import { ConflictException, ForbiddenException } from '@nestjs/common';
import { TicketMergeService } from './ticket-merge.service';
import { UserRole } from '../../users/enums/user-role.enum';
import { TicketType, Ticket, TicketStatus } from '../entities/ticket.entity';
import { TicketMessage } from '../entities/ticket-message.entity';
import { User } from '../../users/entities/user.entity';
import { TicketNote } from '../notes/entities/ticket-note.entity';

describe('TicketMergeService Oracle scope', () => {
    it('keeps archived internal messages private when merged', async () => {
        const primary = { id: 'p', ticketNumber: 'P', status: TicketStatus.IN_PROGRESS };
        const secondary = { id: 's', ticketNumber: 'S', status: TicketStatus.IN_PROGRESS, description: '' };
        const savedMessages: any[] = [];
        const savedNotes: any[] = [];
        const manager = {
            findOne: jest.fn(async (entity: any) => entity === User ? { id: 'u', role: UserRole.ADMIN } : primary),
            find: jest.fn(async (entity: any) => entity === Ticket ? [secondary] : entity === TicketMessage ? [
                { senderId: 'u', content: 'private diagnosis', attachments: [], isInternal: true },
            ] : entity === TicketNote ? [{ id: 'private-note', ticketId: 's', createdById: 'u' }] : []),
            create: (_entity: any, data: any) => data,
            save: async (entity: any, data: any) => {
                if (entity === TicketMessage) savedMessages.push(...(Array.isArray(data) ? data : [data]));
                if (entity === TicketNote) savedNotes.push(...(Array.isArray(data) ? data : [data]));
                return data;
            },
        };
        const gateway: any = { server: { to: () => ({ emit: jest.fn() }) }, emitToTicketAudience: jest.fn(),
            notifyTicketListUpdate: jest.fn(), notifyDashboardStatsUpdate: jest.fn() };
        const service = new TicketMergeService({ findOne: async () => primary } as any, {} as any, {} as any,
            { transaction: async (fn: any) => fn(manager) } as any, gateway, { log: async () => undefined } as any);
        await service.mergeTickets('p', ['s'], 'u');
        expect(savedMessages.find(message => message.content.includes('private diagnosis'))?.isInternal).toBe(true);
        expect(savedNotes).toEqual([expect.objectContaining({ id: 'private-note', ticketId: 'p', createdById: 'u' })]);
    });

    it('keeps deleted messages deleted and edited ones marked when merged', async () => {
        const primary = { id: 'p', ticketNumber: 'P', status: TicketStatus.IN_PROGRESS };
        const secondary = { id: 's', ticketNumber: 'S', status: TicketStatus.IN_PROGRESS, description: '' };
        const deletedAt = new Date('2026-10-31T08:00:00Z');
        const editedAt = new Date('2026-10-31T07:00:00Z');
        const savedMessages: any[] = [];
        const manager = {
            findOne: jest.fn(async (entity: any) => entity === User ? { id: 'u', role: UserRole.ADMIN } : primary),
            find: jest.fn(async (entity: any) => entity === Ticket ? [secondary] : entity === TicketMessage ? [
                { id: 'gone', senderId: 'u', content: 'rahasia', attachments: [], isInternal: false, deletedAt, deletedById: 'admin' },
                { id: 'fixed', senderId: 'u', content: 'versi baru', attachments: [], isInternal: false, editedAt },
            ] : []),
            create: (_entity: any, data: any) => data,
            save: async (entity: any, data: any) => {
                if (entity === TicketMessage) savedMessages.push(...(Array.isArray(data) ? data : [data]));
                return data;
            },
        };
        const gateway: any = { server: { to: () => ({ emit: jest.fn() }) }, emitToTicketAudience: jest.fn(),
            notifyTicketListUpdate: jest.fn(), notifyDashboardStatsUpdate: jest.fn() };
        const reloaded = { ...primary, messages: [{ id: 'gone', content: 'rahasia', senderId: 'u', attachments: ['/uploads/x.png'], deletedAt, deletedById: 'admin' }] };
        const service = new TicketMergeService({ findOne: async () => reloaded } as any, {} as any, {} as any,
            { transaction: async (fn: any) => fn(manager) } as any, gateway, { log: async () => undefined } as any);

        const result: any = await service.mergeTickets('p', ['s'], 'u');
        expect(JSON.stringify(result.messages)).not.toContain('rahasia');
        expect(result.messages[0]).toMatchObject({ isDeleted: true });

        const gone = savedMessages.find((m) => m.deletedAt);
        // The merged ticket the endpoint returns is blanked like every other read.
        expect(gone).toMatchObject({ ticketId: 'p', deletedAt, deletedById: 'admin', content: 'rahasia' });
        expect(savedMessages.find((m) => m.content.includes('versi baru'))).toMatchObject({ editedAt });
    });

    it('keeps reply links inside the merged copies and drops pins', async () => {
        const primary = { id: 'p', ticketNumber: 'P', status: TicketStatus.IN_PROGRESS };
        const secondary = { id: 's', ticketNumber: 'S', status: TicketStatus.IN_PROGRESS, description: '' };
        const savedMessages: any[] = [];
        const manager = {
            findOne: jest.fn(async (entity: any) => entity === User ? { id: 'u', role: UserRole.ADMIN } : primary),
            find: jest.fn(async (entity: any) => entity === Ticket ? [secondary] : entity === TicketMessage ? [
                { id: 'orig', senderId: 'u', content: 'printer mati', attachments: [], isInternal: false, pinnedAt: new Date(), pinnedById: 'u' },
                { id: 'rep', senderId: 'v', content: '\u21a9 Budi: printer mati\n\ncek kabel', attachments: [], isInternal: false, replyToId: 'orig', mentionedUserIds: ['u'] },
            ] : []),
            create: (_entity: any, data: any) => data,
            save: async (entity: any, data: any) => {
                if (entity === TicketMessage) savedMessages.push(...(Array.isArray(data) ? data : [data]));
                return data;
            },
        };
        const gateway: any = { server: { to: () => ({ emit: jest.fn() }) }, emitToTicketAudience: jest.fn(),
            notifyTicketListUpdate: jest.fn(), notifyDashboardStatsUpdate: jest.fn() };
        const service = new TicketMergeService({ findOne: async () => ({ ...primary, messages: [] }) } as any, {} as any, {} as any,
            { transaction: async (fn: any) => fn(manager) } as any, gateway, { log: async () => undefined } as any);

        await service.mergeTickets('p', ['s'], 'u');

        const orig = savedMessages.find((m) => m.content.includes('printer mati') && !m.replyToId);
        const reply = savedMessages.find((m) => m.content.includes('cek kabel'));
        expect(orig.id).toBeDefined();
        expect(orig.id).not.toBe('orig');
        expect(reply.replyToId).toBe(orig.id);
        // The quote stays first so readers still recognise it; the merge marker goes on the body.
        expect(reply.content.startsWith('\u21a9 Budi: printer mati')).toBe(true);
        expect(orig.pinnedAt ?? null).toBeNull();
        expect(reply.mentionedUserIds).toEqual(['u']);
    });

    it.each(['Hardware', 'E-Form'])('refuses the whole merge while a later secondary ticket has a running %s request', async (kind) => {
        const primary = { id: 'p', ticketNumber: 'P', status: TicketStatus.IN_PROGRESS };
        const secondaries = ['s1', 's2'].map((id) => (
            { id, ticketNumber: id.toUpperCase(), userId: `req-${id}`, status: TicketStatus.IN_PROGRESS, description: '' }
        ));
        const manager = {
            findOne: jest.fn(async (entity: any) => entity === User ? { id: 'u', role: UserRole.ADMIN } : entity === Ticket ? primary : null),
            find: jest.fn(async (entity: any) => entity === Ticket ? secondaries : []),
            query: jest.fn(async (_sql: string, [ticketId]: [string]) => ticketId === 's2' ? [{ kind }] : []),
            create: jest.fn((_entity: any, data: any) => data),
            save: jest.fn(async (_entity: any, data: any) => data),
        };
        const auditService = { log: jest.fn() };
        const service = new TicketMergeService({} as any, {} as any, {} as any,
            { transaction: async (fn: any) => fn(manager) } as any, {} as any, auditService as any);

        const error = await service.mergeTickets('p', ['s1', 's2'], 'u').catch((e) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect(error.message).toBe(
            `Tiket #S2 tidak bisa digabungkan. Tiket tidak bisa dibatalkan karena permintaan ${kind} pada tiket ini masih berjalan. Batalkan permintaannya dulu atau tunggu sampai selesai.`,
        );
        expect(manager.save).not.toHaveBeenCalled();
        expect(auditService.log).not.toHaveBeenCalled();
        expect(secondaries.map((ticket) => ticket.status)).toEqual([TicketStatus.IN_PROGRESS, TicketStatus.IN_PROGRESS]);
    });

    it('blocks AGENT_ORACLE merge containing a standard ticket before writes', async () => {
        const manager = {
            findOne: jest.fn()
                .mockResolvedValueOnce({ id: 'oracle', category: 'ORACLE_REQUEST', ticketType: TicketType.ORACLE_REQUEST })
                .mockResolvedValueOnce({ id: 'oracle-1', role: UserRole.AGENT_ORACLE }),
            find: jest.fn().mockResolvedValue([
                { id: 'standard', category: 'GENERAL', ticketType: TicketType.SERVICE },
            ]),
        };
        const dataSource = { transaction: jest.fn((callback) => callback(manager)) };
        const service = new TicketMergeService(
            {} as never,
            {} as never,
            {} as never,
            dataSource as never,
            {} as never,
            {} as never,
        );

        await expect(service.mergeTickets('oracle', ['standard'], 'oracle-1'))
            .rejects.toBeInstanceOf(ForbiddenException);
        expect((manager as { save?: jest.Mock }).save).toBeUndefined();
    });
});
