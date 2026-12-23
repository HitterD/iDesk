import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { readFinalPdf, storeFinalPdf } from '../pdf/final-pdf-store';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import { eformDocumentFileName } from '../../eform-request/eform-document-file-name';
import { approversOfFlow } from '../../eform-request/eform-approver-pdf';
import { EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { assertSiteAccess, type SiteActor } from '../../../shared/core/utils/site-scope.util';
import { REQUEST_DOCUMENT_VIEWER_ROLES } from '../domain/request-roles';
import { SOURCE_LABEL } from '../domain/approval-phase';
import { labelsOfFlow } from '../domain/approver-labels';
import { signedSlots } from '../domain/hardware-signatures';
import { RequestDocumentRevision, type RequestDocumentRevisionKind } from '../entities/request-document-revision.entity';
import { RequestFlow } from '../entities/request-flow.entity';
import { documentQrText, renderHardwareRequestPdf, type HardwarePdfItem } from '../pdf/hardware-request-pdf';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import { basename, extname, join } from 'path';
import { promises as fs } from 'fs';

/** Where imported paper scans live (same folder as `REQUEST_SCANS_DIR` of the review service; never served by URL). */
const SCANS_ROOT = join(process.cwd(), 'uploads');
const SCAN_MIME: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

export interface DocumentViewer extends SiteActor { userId: string }

interface ItemRow { categorySnapshot: { name: string; customFields?: Record<string, unknown> }; notes: string | null; recipientName?: string | null; quantity: number }

/**
 * The one document of a request ticket. Every signature, route change or item change adds a revision (`bump`); the
 * PDF carries a QR of `<ticketNumber>/v<N>` so a scanned paper signature can be matched to the version it signed.
 */
@Injectable()
export class RequestDocumentService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly eformPdf: EFormPdfService,
        @InjectRepository(EFormRequest) private readonly eformRepo: Repository<EFormRequest>,
    ) {}

    /** Adds the next revision inside the caller's transaction and returns its version (kept on the flow, too). */
    async bump(
        flowId: string, kind: RequestDocumentRevisionKind, label: string, actorId: string | null, manager: EntityManager,
    ): Promise<number> {
        const flow = await manager.findOne(RequestFlow, { where: { id: flowId }, lock: { mode: 'pessimistic_write' } });
        const latest = await manager.findOne(RequestDocumentRevision, { where: { flowId }, order: { version: 'DESC' } });
        const version = (latest?.version ?? 0) + 1;
        let finalPdfName: string | undefined;
        if (kind === 'FIN') {
            if (!flow) throw new NotFoundException('Permintaan tidak ditemukan');
            const ctx = await this.reader.load(flow.ticketId, manager);
            finalPdfName = await storeFinalPdf(await this.renderCurrent(ctx, version, manager));
        }
        await manager.save(RequestDocumentRevision, manager.create(RequestDocumentRevision, {
            flowId, version, kind, label, actorId, ...(finalPdfName ? { finalPdfName } : {}),
        }));
        await manager.update(RequestFlow, { id: flowId }, { documentVersion: version });
        return version;
    }

    /** Remembers which stored scan a paper-signed revision came from. */
    async attachScan(flowId: string, version: number, scanPath: string, manager: EntityManager): Promise<void> {
        await manager.update(RequestDocumentRevision, { flowId, version }, { scanPath });
    }

    /** The scan an imported paper-signature revision came from (the signed form exactly as IT received it). */
    async scanFile(viewer: DocumentViewer, ticketId: string, version: number): Promise<{ path: string; fileName: string; mimeType: string }> {
        const ctx = await this.reader.load(ticketId);
        this.assertCanView(viewer, ctx);
        if (!Number.isInteger(version) || version < 1) throw new BadRequestException('Versi dokumen tidak valid');
        const revision = await this.dataSource.manager.findOne(RequestDocumentRevision, {
            where: { flowId: ctx.flow.id, version }, select: ['id', 'version', 'kind', 'scanPath'],
        });
        const stored = revision?.scanPath ?? null;
        if (!stored || !stored.startsWith('request-scans/')) throw new NotFoundException('Versi ini tidak punya hasil scan');
        const name = basename(stored);
        const path = join(SCANS_ROOT, 'request-scans', name);
        const ext = extname(name).toLowerCase();
        const exists = await fs.stat(path).then((st) => st.isFile()).catch(() => false);
        if (!exists || !SCAN_MIME[ext]) throw new NotFoundException('Berkas scan tidak ditemukan');
        return { path, mimeType: SCAN_MIME[ext], fileName: `${this.fileNameOf(ctx, version, false).replace(/\.pdf$/i, '')}-scan${ext}` };
    }

    /** The PDF of `version` (default: the latest), with its QR and version in the footer. */
    async renderPdf(viewer: DocumentViewer, ticketId: string, version?: number): Promise<{ buffer: Buffer; fileName: string }> {
        const ctx = await this.reader.load(ticketId);
        this.assertCanView(viewer, ctx);
        const latest = ctx.flow.documentVersion;
        if (version !== undefined && (!Number.isInteger(version) || version < 1 || version > latest)) {
            throw new BadRequestException(`Versi dokumen tidak ada (terbaru v${latest})`);
        }
        const n = version ?? latest;
        const revision = await this.dataSource.manager.findOne(RequestDocumentRevision, { where: { flowId: ctx.flow.id, version: n } });
        if (revision?.finalPdfName) {
            const buffer = await readFinalPdf(revision.finalPdfName);
            return { buffer, fileName: this.fileNameOf(ctx, n, true) };
        }
        if (n < latest) throw new ConflictException(`Versi v${n} sudah digantikan; unduh versi terbaru (v${latest})`);
        const buffer = await this.renderCurrent(ctx, n);
        return { buffer, fileName: this.fileNameOf(ctx, n, false) };
    }

    /** E-form: `F-ICT-04_<JENIS>_<NOMOR>_<PEMOHON>_v<N>[_TTD].pdf`; hardware keeps `<ticket>_v<N>.pdf`. */
    private fileNameOf(ctx: FlowContext, version: number, signed: boolean): string {
        if (!ctx.eform) return `${ctx.ticket.ticketNumber}_v${version}.pdf`;
        return eformDocumentFileName({
            formType: ctx.eform.formType,
            number: ctx.eform.documentNumber || ctx.ticket.ticketNumber,
            requesterName: ctx.requesterName,
            version,
            signed,
        });
    }

    private renderCurrent(ctx: FlowContext, version: number, manager?: EntityManager): Promise<Buffer> {
        return ctx.hardware ? this.hardwarePdf(ctx, version, manager ?? this.dataSource.manager) : this.eformDocument(ctx, version, manager);
    }

    private assertCanView(viewer: DocumentViewer, ctx: FlowContext): void {
        const { userId } = viewer;
        if (userId === ctx.requesterId || userId === ctx.flow.managerId || userId === ctx.flow.gmId) return;
        if (!REQUEST_DOCUMENT_VIEWER_ROLES.includes(viewer.role)) throw new ForbiddenException('Tidak berhak membuka dokumen ini');
        assertSiteAccess(viewer, ctx.ticket.siteId);
    }

    private async eformDocument(ctx: FlowContext, version: number, manager?: EntityManager): Promise<Buffer> {
        const repo = manager ? manager.getRepository(EFormRequest) : this.eformRepo;
        const request = await repo.findOne({
            where: { id: ctx.eform!.id },
            relations: ['signatures', 'signatures.signer', 'approvals', 'requester', 'currentApprover'],
        });
        if (!request) throw new NotFoundException('Pengajuan akses tidak ditemukan');
        return this.eformPdf.generatePdf(request, undefined, {
            qrText: documentQrText(ctx.ticket.ticketNumber, version),
            version,
        }, approversOfFlow(ctx.flow));
    }

    private async hardwarePdf(ctx: FlowContext, version: number, manager: EntityManager): Promise<Buffer> {
        const hardware = ctx.hardware!;
        const activities = await manager.find(HardwareRequestActivity, {
            where: { requestId: hardware.id }, order: { createdAt: 'ASC' },
        });
        const signatures = signedSlots(activities, ctx.requesterName);
        const ids = [ctx.requesterId, ...Object.values(signatures).map((slot) => slot?.userId)].filter((id): id is string => Boolean(id));
        const people = await manager.find(User, { where: { id: In(ids) }, select: ['id', 'jobTitle'] });
        const titles = new Map(people.map((person) => [person.id, person.jobTitle]));
        const jobTitles = Object.fromEntries(Object.entries(signatures).map(([slot, value]) => [slot, titles.get(value.userId ?? ctx.requesterId)]));
        return renderHardwareRequestPdf({
            ticketNumber: ctx.ticket.ticketNumber,
            requestNumber: hardware.requestNumber,
            version,
            createdAt: hardware.createdAt,
            requesterName: ctx.requesterName,
            division: hardware.division ?? '',
            justification: hardware.justification,
            sourceLabel: ctx.flow.hardwareSource ? SOURCE_LABEL[ctx.flow.hardwareSource] : '',
            routeLabel: ctx.flow.route ? labelsOfFlow(ctx).route[ctx.flow.route] : '',
            items: groupItems(hardware.items ?? []),
            signatures, jobTitles, route: ctx.flow.route,
        });
    }
}

/** One row per distinct item: the request stores one row per unit, the document lists quantities. */
function groupItems(items: ItemRow[]): HardwarePdfItem[] {
    const rows = new Map<string, HardwarePdfItem>();
    for (const item of items) {
        const recipient = item.recipientName ?? String(item.categorySnapshot.customFields?.recipientName ?? '');
        const key = [item.categorySnapshot.name, recipient, item.notes ?? ''].join('|');
        const row = rows.get(key);
        if (row) row.quantity += item.quantity;
        else rows.set(key, { name: item.categorySnapshot.name, quantity: item.quantity, recipient, note: item.notes ?? '' });
    }
    return [...rows.values()];
}
