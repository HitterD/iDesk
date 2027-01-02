/**
 * Synthetic tickets and an in-memory ticket repository for report specs. The repository applies the
 * date, site and team conditions of the query, so a missing scope condition shows up as extra rows.
 */
import { unsubmittedDraftSql } from '../ticketing/utils/draft-visibility.util';
import { PassThrough } from 'stream';
import * as ExcelJS from 'exceljs';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ReportOverviewService } from './overview/report-overview.service';
import { ReportWorkbookService } from './excel/report-workbook.service';

export const SITE_A = 'site-a';
export const SITE_B = 'site-b';
export const wib = (iso: string) => new Date(`${iso}+07:00`);

export const AGENT_ANDI = { id: 'andi', fullName: 'Andi Contoh', siteId: SITE_A };
export const AGENT_BUDI = { id: 'budi', fullName: 'Budi Contoh', siteId: SITE_A };
export const AGENT_TAMU = { id: 'tamu', fullName: 'Tamu Contoh', siteId: SITE_B };
export const AGENT_DEV = { id: 'dev', fullName: 'Dewi Dev', siteId: SITE_B };

export interface FixtureTicket {
    id: string;
    ticketNumber: string;
    title: string;
    status: string;
    priority: string;
    category: string;
    ticketType: string;
    siteId: string;
    handlingTeam: string | null;
    createdAt: Date;
    updatedAt: Date;
    resolvedAt: Date | null;
    firstResponseAt: Date | null;
    firstResponseTarget: Date | null;
    slaTarget: Date | null;
    user: { fullName: string };
    assignedToId: string | null;
    assignedTo: { id: string; fullName: string; siteId: string } | null;
}

export function fixtureTicket(number: string, created: string, over: Partial<FixtureTicket> & { agent?: typeof AGENT_ANDI | null } = {}): FixtureTicket {
    const createdAt = wib(created);
    const { agent = AGENT_ANDI, ...fields } = over;
    return {
        id: number, ticketNumber: number, title: `Judul ${number}`, status: 'TODO', priority: 'MEDIUM', category: 'HARDWARE',
        ticketType: 'INCIDENT', siteId: SITE_A, handlingTeam: 'OPS_SUPPORT', createdAt, updatedAt: createdAt, resolvedAt: null,
        firstResponseAt: null, firstResponseTarget: null, slaTarget: null, user: { fullName: 'Rina Contoh' },
        assignedToId: agent?.id ?? null, assignedTo: agent,
        ...fields,
    };
}

/** A finished ticket: answered and resolved at the given WIB times. */
export function doneTicket(number: string, created: string, responded: string, resolved: string, over: Parameters<typeof fixtureTicket>[2] = {}): FixtureTicket {
    return fixtureTicket(number, created, {
        status: 'CLOSED', firstResponseAt: wib(responded), resolvedAt: wib(resolved),
        firstResponseTarget: wib('2027-01-31T17:00:00'), slaTarget: wib('2027-01-31T17:00:00'), ...over,
    });
}

type Params = Record<string, any>;

export function fakeTicketRepo(tickets: readonly FixtureTicket[]) {
    const createQueryBuilder = () => {
        const filters: Array<(t: FixtureTicket) => boolean> = [];
        let descending = false;
        // Not selected by default on the entity: a report that forgets to ask for it gets none.
        let withNote = false;
        const apply = (condition: string, params: Params = {}) => {
            if (condition.includes('createdAt BETWEEN')) {
                const [from, to] = Object.values(params) as Date[];
                filters.push((t) => t.createdAt >= from && t.createdAt <= to);
            } else if (condition.includes('createdAt <= :asOf')) {
                filters.push((t) => t.createdAt <= params.asOf);
            } else if (condition === 'ticket.siteId = :siteId') {
                filters.push((t) => t.siteId === params.siteId);
            } else if (condition.includes('handlingTeam = :reportTeam OR')) {
                filters.push((t) => t.handlingTeam === null || t.handlingTeam === params.reportTeam);
            } else if (condition.includes('handlingTeam = :reportTeam')) {
                filters.push((t) => t.handlingTeam === params.reportTeam);
            } else if (condition.includes('handlingTeam IN')) {
                filters.push((t) => params.reportTeams.includes(t.handlingTeam));
            } else if (condition === `NOT ${unsubmittedDraftSql('ticket')}`) {
                // None of the sample tickets is an unsubmitted draft.
            } else {
                throw new Error(`Fake repository does not know the condition: ${condition}`);
            }
        };
        const qb: any = {
            select: () => qb,
            addSelect: (column: string) => { withNote ||= column === 'ticket.resolutionNote'; return qb; },
            leftJoinAndSelect: () => qb,
            where: (condition: string, params?: Params) => { apply(condition, params); return qb; },
            andWhere: (condition: string, params?: Params) => { apply(condition, params); return qb; },
            orderBy: (_column: string, direction: 'ASC' | 'DESC') => { descending = direction === 'DESC'; return qb; },
            getMany: async () => tickets
                .filter((t) => filters.every((keep) => keep(t)))
                .sort((a, b) => (descending ? -1 : 1) * (a.createdAt.getTime() - b.createdAt.getTime()))
                .map((t) => (withNote ? t : { ...t, resolutionNote: undefined })),
        };
        return qb;
    };
    return {
        createQueryBuilder,
        manager: {
            findOne: async (_entity: unknown, options: { where: { id: string } }) => ({ name: options.where.id, code: 'ST' }),
            query: async () => [],
        },
    };
}

/** The real controller and services over the fake repository. */
export function reportStack(tickets: readonly FixtureTicket[]) {
    const ticketRepo = fakeTicketRepo(tickets) as any;
    const auditService = { logAsync: () => undefined } as any;
    const cacheService = { getOrSet: (_key: string, load: () => unknown) => load() } as any;
    const reportsService = new ReportsService(auditService, ticketRepo, null as any, null as any, null as any, null as any, cacheService);
    const overviewService = new ReportOverviewService(ticketRepo, { find: async () => [] } as any, reportsService, cacheService, null as any, auditService);
    const workbookService = new ReportWorkbookService(overviewService, auditService);
    const controller = new ReportsController(reportsService, null as any, overviewService, workbookService);
    return { controller, reportsService, overviewService, workbookService, auditService };
}

export async function loadWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    return workbook;
}

/** Runs a download endpoint and returns the workbook it wrote, with its file name. */
export async function download(call: (res: any) => Promise<unknown>): Promise<{ workbook: ExcelJS.Workbook; filename: string }> {
    const res: any = new PassThrough();
    const headers: Record<string, string> = {};
    res.setHeader = (name: string, value: string) => { headers[name] = value; };
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<void>((resolve) => res.on('end', resolve));
    await call(res);
    await done;
    return {
        workbook: await loadWorkbook(Buffer.concat(chunks)),
        filename: headers['Content-Disposition'].replace('attachment; filename=', ''),
    };
}

/** Everything a reader sees: values and styles of every cell, column widths and merges. */
export function dumpWorkbook(workbook: ExcelJS.Workbook) {
    return workbook.worksheets.map((sheet) => {
        const cells: unknown[] = [];
        sheet.eachRow((row) => row.eachCell((cell) => cells.push([cell.address, cell.value, cell.style])));
        return {
            name: sheet.name,
            widths: sheet.columns.map((c) => c.width),
            merges: (sheet.model as any).merges,
            cells,
        };
    });
}

/** Values of one row, without the leading empty slot ExcelJS keeps. */
export const rowValues = (sheet: ExcelJS.Worksheet, row: number) => (sheet.getRow(row).values as unknown[]).slice(1);

export function findRow(sheet: ExcelJS.Worksheet, firstCell: string): number {
    for (let r = 1; r <= sheet.rowCount; r++) {
        if (sheet.getRow(r).getCell(1).value === firstCell) return r;
    }
    return 0;
}

export const listedTickets = (workbook: ExcelJS.Workbook) => {
    const sheet = workbook.getWorksheet('Detail Tiket')!;
    return Array.from({ length: sheet.rowCount - 1 }, (_, i) => String(sheet.getRow(i + 2).getCell(1).value)).sort();
};
