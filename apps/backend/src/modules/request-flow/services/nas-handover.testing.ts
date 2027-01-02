import { randomUUID } from 'crypto';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { Site } from '../../sites/entities/site.entity';
import { HandlingTeam, Ticket, TicketPriority, TicketStatus, TicketType } from '../../ticketing/entities/ticket.entity';
import { TicketRepository } from '../../ticketing/repositories/ticket.repository';
import { EventsGateway } from '../../ticketing/presentation/gateways/events.gateway';
import { TicketLinkedRequestService } from '../../ticketing/services/ticket-linked-request.service';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestFlow } from '../entities/request-flow.entity';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowReader } from './request-flow-reader';
import { RequestFlowStepper } from './request-flow-stepper';

export const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
export type Actor = { userId: string; role: UserRole; siteId: string | null; fullName: string };
export type People = Record<'requester' | 'ops' | 'ict' | 'manager' | 'colleague', Actor>;
/** A dependency no test looks at. */
export const stub = (over: object = {}) => over as never;

/** The full schema in a schema of its own on the Postgres of TEST_DATABASE_URL. */
export async function openSchema(prefix: string): Promise<{ ds: DataSource; close: () => Promise<void> }> {
    const schema = `${prefix}_${randomUUID().replace(/-/g, '')}`;
    const ds = new DataSource({
        type: 'postgres', url: process.env.TEST_DATABASE_URL, schema,
        // `timestamp` columns are compared with dates of this process: both have to be in one time zone.
        extra: { options: `-c search_path=${schema},public -c TimeZone=${Intl.DateTimeFormat().resolvedOptions().timeZone}` },
        entities: [join(__dirname, '../../..', '**', '*.entity.ts').replace(/\\/g, '/')],
    });
    await ds.initialize();
    await ds.query(`CREATE SCHEMA "${schema}"`);
    await ds.synchronize();
    return { ds, close: async () => { await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await ds.destroy(); } };
}

export async function seedPeople(ds: DataSource): Promise<People> {
    const [a, b] = await ds.getRepository(Site).save([{ code: 'AAA', name: 'Site A' }, { code: 'BBB', name: 'Site B' }]);
    const person = async (name: string, role: UserRole, siteId: string): Promise<Actor> => {
        const user = await ds.getRepository(User).save({ email: `${name}@example.test`, fullName: name, role, siteId } as Partial<User>);
        return { userId: user.id, role, siteId, fullName: name };
    };
    return {
        requester: await person('requester', UserRole.USER, a.id), colleague: await person('colleague', UserRole.USER, a.id),
        ops: await person('ops', UserRole.AGENT_OPERATIONAL_SUPPORT, b.id),
        ict: await person('ict', UserRole.AGENT_OPERATIONAL_SUPPORT, a.id), manager: await person('manager', UserRole.MANAGER, a.id),
    };
}

/** A NAS request on its ticket at site A: a handover draft by `ops`, or one its requester filed (`submitted`). */
export async function seedNas(ds: DataSource, who: People, over: { submitted?: boolean; description?: string; withoutFlow?: boolean } = {}) {
    const siteId = who.requester.siteId!;
    const ticket = await ds.getRepository(Ticket).save({
        ticketNumber: `T-${randomUUID().slice(0, 12)}`, title: 'E-Form Synology NAS', description: over.description ?? 'E-Form Synology NAS',
        category: 'E-Form/NAS', status: over.withoutFlow ? TicketStatus.TODO : TicketStatus.IN_PROGRESS, priority: TicketPriority.MEDIUM,
        ticketType: over.withoutFlow ? TicketType.SERVICE : TicketType.EFORM_REQUEST, handlingTeam: HandlingTeam.OPS_SUPPORT,
        userId: who.requester.userId, createdById: over.submitted || over.withoutFlow ? null : who.ops.userId, siteId,
    } as Partial<Ticket>);
    if (over.withoutFlow) return { ticketId: ticket.id, eformId: '' };
    const eform = await ds.getRepository(EFormRequest).save({
        formType: EFormType.SYNOLOGY_NAS, status: over.submitted ? EFormStatus.PENDING_REVIEW : EFormStatus.DRAFT, approvalMode: 'IN_APP',
        requesterId: who.requester.userId, requesterName: who.requester.fullName, siteId, sourceTicketId: ticket.id,
        termsAccepted: Boolean(over.submitted), proposedById: over.submitted ? null : who.ops.userId, submittedAt: over.submitted ? new Date() : null,
        formData: { alasan: 'rahasia', dariTanggal: '2027-02-01', sampaiTanggal: '2027-06-01', nasSelections: [{ nasId: 'n1', nasName: 'NAS', folderPath: '/qc', accessLevel: 'READ_ONLY' }] },
    } as Partial<EFormRequest>);
    await ds.getRepository(RequestFlow).save({ ticketId: ticket.id, kind: 'EFORM', eformRequestId: eform.id, route: 'NONE', documentVersion: 1 } as Partial<RequestFlow>);
    return { ticketId: ticket.id, eformId: eform.id };
}

/** The real gateway on an in-memory server: rooms, and what each connected person received. */
export function socketServer(ds: DataSource) {
    const gateway = new EventsGateway(stub(), stub(), new TicketRepository(ds.getRepository(Ticket)));
    const sockets: { data: Record<string, unknown>; rooms: Set<string>; got: { event: string; data: unknown }[]; join(r: string): void; leave(r: string): void; id: string }[] = [];
    const inRoom = (rooms: string | string[]) => sockets.filter((s) => [rooms].flat().some((r) => s.rooms.has(r)));
    gateway.server = {
        to: (rooms: string | string[]) => ({ emit: (event: string, data: unknown) => { for (const s of inRoom(rooms)) s.got.push({ event, data }); } }),
        in: (rooms: string) => ({ fetchSockets: async () => inRoom(rooms) }), emit: () => undefined,
    } as never;
    const connect = (who: Actor) => {
        const rooms = new Set([`user:${who.userId}`]);
        const socket = { id: randomUUID(), data: { ...who }, rooms, got: [] as { event: string; data: unknown }[], join: (r: string) => { rooms.add(r); }, leave: (r: string) => { rooms.delete(r); } };
        sockets.push(socket);
        return socket;
    };
    return { gateway, connect };
}

/** The request-flow services every step shares, real except for the PDF and the workload. */
export function flowServices(ds: DataSource, gateway: EventsGateway) {
    const audit = stub({ logAsync: () => undefined, log: async () => undefined });
    const reader = new RequestFlowReader(ds);
    const documents = new RequestDocumentService(ds, reader, stub({ generatePdf: async () => Buffer.from('%PDF') }), ds.getRepository(EFormRequest), stub(), audit);
    const linked = new TicketLinkedRequestService(ds, stub(), stub({ clear: async () => undefined }), gateway, stub({ recalculateAgentWorkload: async () => undefined }), stub(), stub());
    return { audit, reader, documents, stepper: new RequestFlowStepper(stub(), documents, linked, ds.getRepository(User)) };
}
