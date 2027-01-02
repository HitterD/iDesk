import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { readFinalPdf, readSealedPdf, storeFinalPdf, storeSealedPdf } from '../pdf/final-pdf-store';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { EFormCredentialService } from '../../eform-request/eform-credential.service';
import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import { eformDocumentFileName } from '../../eform-request/eform-document-file-name';
import { approversOfFlow } from '../../eform-request/eform-approver-pdf';
import { EFormRequest } from '../../eform-request/entities/eform-request.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { assertSiteAccess, type SiteActor } from '../../../shared/core/utils/site-scope.util';
import { copyForViewer, type DocumentCopy } from '../domain/document-copy';
import { isDelegatedCreator } from '../domain/eform-delegation';
import { REQUEST_DOCUMENT_VIEWER_ROLES } from '../domain/request-roles';
import { SOURCE_LABEL } from '../domain/approval-phase';
import { labelsOfFlow } from '../domain/approver-labels';
import { signedSlots } from '../domain/hardware-signatures';
import { RequestDocumentRevision, type RequestDocumentRevisionKind } from '../entities/request-document-revision.entity';
import { RequestFlow } from '../entities/request-flow.entity';
import { documentQrText, renderHardwareRequestPdf, type HardwarePdfItem } from '../pdf/hardware-request-pdf';
import type { FinalCopies } from './final-document.service';
import { assertDraftReadable, RequestFlowReader, type FlowContext } from './request-flow-reader';
import { basename, extname, join } from 'path';
import { promises as fs } from 'fs';

/** Where imported paper scans live (same folder as `REQUEST_SCANS_DIR` of the review service; never served by URL). */
const SCANS_ROOT = join(process.cwd(), 'uploads');
const SCAN_MIME: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

export interface DocumentViewer extends SiteActor { userId: string }

/** Makes the copies of a final document for the version being added (see `FinalDocumentService.build`). */
export type FinalIssue = (ctx: FlowContext, version: number, manager: EntityManager) => Promise<FinalCopies>;

interface ItemRow { categorySnapshot: { name: string; customFields?: Record<string, unknown> }; notes: string | null; recipientName?: string | null; quantity: number }

/**
 * The one document of a request ticket. Every signature, route change or item change adds a revision (`bump`); the
 * PDF carries a QR of `<ticketNumber>/v<N>` so a scanned paper signature can be matched to the version it signed.
 */
@Injectable()
export class RequestDocumentService {
    private readonly logger = new Logger(RequestDocumentService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly eformPdf: EFormPdfService,
        @InjectRepository(EFormRequest) private readonly eformRepo: Repository<EFormRequest>,
        private readonly credentialCrypto: EFormCredentialService,
        private readonly audit: AuditService,
    ) {}

    /**
     * Adds the next revision inside the caller's transaction and returns its version (kept on the flow, too). A FIN
     * revision stores its PDF: the copies `issue` makes from the signed form, or else the system form as it stands.
     */
    async bump(
        flowId: string, kind: RequestDocumentRevisionKind, label: string, actorId: string | null, manager: EntityManager,
        issue?: FinalIssue,
    ): Promise<number> {
        const flow = await manager.findOne(RequestFlow, { where: { id: flowId }, lock: { mode: 'pessimistic_write' } });
        const latest = await manager.findOne(RequestDocumentRevision, { where: { flowId }, order: { version: 'DESC' } });
        const version = (latest?.version ?? 0) + 1;
        let stored: Partial<RequestDocumentRevision> = {};
        if (kind === 'FIN') {
            if (!flow) throw new NotFoundException('Permintaan tidak ditemukan');
            const ctx = await this.reader.load(flow.ticketId, manager);
            stored = issue
                ? await this.storeCopies(await issue(ctx, version, manager))
                : { finalPdfName: await storeFinalPdf(await this.renderCurrent(ctx, version, manager)) };
        }
        await manager.save(RequestDocumentRevision, manager.create(RequestDocumentRevision, {
            flowId, version, kind, label, actorId, ...stored,
        }));
        await manager.update(RequestFlow, { id: flowId }, { documentVersion: version });
        return version;
    }

    /** Stores the PDF of the current version when it has none yet (finals from before copies were kept), so it stays readable. */
    async keepCurrent(ctx: FlowContext, manager: EntityManager): Promise<void> {
        const revision = await manager.findOne(RequestDocumentRevision, { where: { flowId: ctx.flow.id, version: ctx.flow.documentVersion } });
        if (!revision || revision.finalPdfName) return;
        const finalPdfName = await storeFinalPdf(await this.renderCurrent(ctx, revision.version, manager));
        await manager.update(RequestDocumentRevision, { id: revision.id }, { finalPdfName });
    }

    /** The password only ever reaches the disk encrypted. */
    private async storeCopies(copies: FinalCopies): Promise<Partial<RequestDocumentRevision>> {
        return {
            finalPdfName: await storeFinalPdf(copies.shared),
            fullPdfName: copies.full ? await storeSealedPdf(this.credentialCrypto.encryptBytes(copies.full)) : null,
            documentForm: copies.form,
            correctionReason: copies.correctionReason,
            signedFormSource: copies.source,
        };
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
        // One snapshot for the version, the answers and the signatures: they must belong to the same document.
        const read = await this.reader.snapshot((manager) => this.readVersion(viewer, ticketId, version, manager));
        if (read.buffer) return { buffer: read.buffer, fileName: this.fileNameOf(read.ctx, read.n, false) };
        return { buffer: await this.finalCopy(viewer, read.ctx, read.revision!), fileName: this.fileNameOf(read.ctx, read.n, true) };
    }

    private async readVersion(
        viewer: DocumentViewer, ticketId: string, version: number | undefined, manager: EntityManager,
    ): Promise<{ ctx: FlowContext; n: number; revision?: RequestDocumentRevision; buffer?: Buffer }> {
        const ctx = await this.reader.load(ticketId, manager);
        this.assertCanView(viewer, ctx);
        const latest = ctx.flow.documentVersion;
        if (version !== undefined && (!Number.isInteger(version) || version < 1 || version > latest)) {
            throw new BadRequestException(`Versi dokumen tidak ada (terbaru v${latest})`);
        }
        const n = version ?? latest;
        const revision = await manager.findOne(RequestDocumentRevision, {
            where: { flowId: ctx.flow.id, version: n }, select: ['id', 'version', 'finalPdfName', 'fullPdfName'],
        });
        if (revision?.finalPdfName) return { ctx, n, revision };
        if (n < latest) throw new ConflictException(`Versi v${n} sudah digantikan; unduh versi terbaru (v${latest})`);
        return { ctx, n, buffer: await this.renderCurrent(ctx, n, manager) };
    }

    /** The copy this viewer may read; the server decides from who they are, and every e-form copy handed out is audited. */
    private async finalCopy(viewer: DocumentViewer, ctx: FlowContext, revision: RequestDocumentRevision): Promise<Buffer> {
        const mayReadPassword = copyForViewer(viewer, ctx.requesterId, ctx.ticket.siteId) === 'FULL';
        const sealed = mayReadPassword ? revision.fullPdfName : null;
        if (ctx.eform) {
            // SHARED: the document has no password, so there is nothing to mask.
            const copy: DocumentCopy | 'SHARED' = sealed ? 'FULL' : revision.fullPdfName ? 'MASKED' : 'SHARED';
            const entry = {
                userId: viewer.userId, action: AuditAction.EFORM_DOCUMENT_DOWNLOADED, entityType: 'EFormRequest', entityId: ctx.eform.id,
                description: sealed ? 'Opened the final E-Form document with its password' : 'Opened the final E-Form document',
                newValue: { ticketId: ctx.ticket.id, version: revision.version, copy },
            };
            // The copy with the password is written to the audit trail first: if that fails, nothing is decrypted.
            if (sealed) await this.audit.log(entry);
            else this.audit.logAsync(entry);
        }
        if (!sealed) return readFinalPdf(revision.finalPdfName!);
        try {
            return this.credentialCrypto.decryptBytes(await readSealedPdf(sealed));
        } catch (err) {
            this.logger.error(`Full copy of final document v${revision.version} (ticket ${ctx.ticket.id}) cannot be opened: ${(err as Error).message}`);
            throw new ConflictException('Salinan lengkap dokumen ini tidak bisa dibuka. Hubungi admin iDesk.');
        }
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
        assertDraftReadable(viewer, ctx);
        const { userId } = viewer;
        if (userId === ctx.requesterId || userId === ctx.flow.managerId || (Boolean(ctx.flow.kadivId) && userId === ctx.flow.kadivId) || userId === ctx.flow.gmId) return;
        if (ctx.kind === 'EFORM' && isDelegatedCreator(viewer, ctx.ticket.createdById)) return;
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
