import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { promises as fs } from 'fs';
import { basename, extname, join } from 'path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { DataSource, EntityManager } from 'typeorm';
import { approversOfFlow } from '../../eform-request/eform-approver-pdf';
import { EFormPdfService, type DecryptedCredentialData, type SignedScanRef } from '../../eform-request/eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { UserSignatureService } from '../../users/user-signature.service';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import type { DocumentCopy } from '../domain/document-copy';
import { vpnPeriodError } from '../domain/eform-period';
import { hasSecret, passwordText, type FinalAccess } from '../domain/final-access-text';
import { paperShowsNumber } from '../domain/paper-number';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { askedEndOf, currentEndOf, isLongerThanSigned, PERIOD_REFUSED, signedEndOf, uploadEndOf } from '../domain/signed-period';
import { needsNoSignedForm } from '../domain/signer-policy';
import type { PreviewFinalDocumentDto } from '../dto/preview-final-document.dto';
import type { FinalDocumentLayout } from '../dto/signed-form-choice.dto';
import { RequestDocumentRevision, type FinalDocumentForm, type SignedFormSourceInfo } from '../entities/request-document-revision.entity';
import { documentQrText } from '../pdf/hardware-request-pdf';
import { printOnScan, type OverlayProblem } from '../pdf/signed-form-overlay';
import type { SignedFormPosition } from '../pdf/signed-form-position';
import { loadSignedScan, type ScanFile } from '../pdf/signed-form-source';
import { SIGNED_FORM_UPLOAD_PATH } from './eform-signed-upload.service';
import { grantedDayOf } from './granted-day';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { prepareSigningSnapshot } from './signature-snapshot.helper';
import { editedAfter, FORM_REFUSED, numberChangedIn, requireUsableUpload, type SignedFormPick } from './signed-form-pick';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

const SCAN_FOLDER = 'request-scans';
const SCAN_PATH = join(process.cwd(), 'uploads', SCAN_FOLDER);
const MIME: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const CLOSED: readonly EFormStatus[] = [EFormStatus.DRAFT, EFormStatus.REJECTED, EFormStatus.CANCELLED];
const NOT_GIVEN = '-';
const ICT_ROLES_ON_FORM: readonly string[] = ['ICT', 'ICT_ADMIN'];

const MESSAGES = {
    notIct: 'Hanya tim IT yang dapat melakukan ini',
    notSigned: 'Dokumen ini hanya untuk E-Form dengan form ber-TTD',
    closed: 'Permintaan ini sudah ditolak atau dibatalkan',
    noSource: 'Pilih form ber-TTD dulu',
    ...FORM_REFUSED,
    incomplete: 'IP Server, Username dan Password wajib diisi',
    signature: 'Gambar tanda tangan tidak bisa dibaca',
} as const;
const unprintable = (field: string): string => `${field} memuat karakter yang tidak bisa dicetak di form. Pakai huruf, angka, dan simbol biasa.`;

/** Why a document became two pages; CHOSEN means ICT asked for it. */
export type TwoPageReason = OverlayProblem | 'CHOSEN' | 'NO_POSITION' | 'DIGITALLY_SIGNED' | 'PERIOD_DIFFERS' | 'PAPER_END_UNKNOWN' | 'SIGNED_LATER';

export interface FinalDocumentInput {
    /** Null: nobody had to sign, the document is the filled system form (refused for any other request). */
    source: SignedFormPick | null;
    layout: FinalDocumentLayout;
    position?: SignedFormPosition;
    /** What the QR on the paper reads; decides whether the number has to be printed over the old one. */
    paperQr?: string;
    /** VPN only; every other form has no access data to print. */
    access: FinalAccess | null;
    grantedBy: string;
    /** Day the access was given (YYYY-MM-DD); left out when it is given now. */
    grantedOn?: string;
    /** End of the access (YYYY-MM-DD, '' = none). */
    accessEnd: string;
    /** What ICT read on the paper; only used when the date of that paper is unknown (see `uploadEndOf`). */
    statedPaperEnd?: string;
    /** ICT's signature as an image data URL. */
    signature: string | null;
    correctionReason?: string;
}

export interface FinalCopies {
    /** With the password; null when the document prints none, and `shared` is then everyone's copy. */
    full: Buffer | null;
    shared: Buffer;
    form: FinalDocumentForm;
    twoPageReason: TwoPageReason | null;
    source: SignedFormSourceInfo | null;
    correctionReason: string | null;
}

interface Made { buffer: Buffer; form: FinalDocumentForm; twoPageReason: TwoPageReason | null }
/** What every form of the document is filled from. */
interface Filled { request: EFormRequest; signature: Buffer | null; version: number }
interface Prepared extends Filled { scan: Buffer; digitallySigned: boolean; paperEnd: string | null; numberOnPaper: boolean; receivedAt: string }
interface Source { scan: ScanFile[]; info: SignedFormSourceInfo; /** End date on that paper; null = unknown. */ paperEnd: string | null }

/**
 * Makes the final document of a signed E-Form: ICT's data printed on the signed scan itself or, when that cannot be
 * done safely, the filled system form followed by the scan. The copy without the password is made separately; the
 * password is never written into it. Nothing here changes the request: `RequestDocumentService.bump` stores the copies.
 */
@Injectable()
export class FinalDocumentService {
    private printable?: Set<number>;

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly eformPdf: EFormPdfService,
        @Optional() private readonly userSignatures?: UserSignatureService,
    ) {}

    /** The document as it would be locked now, with what ICT has typed so far. Nothing is stored. */
    async preview(actor: FlowActor, ticketId: string, dto: PreviewFinalDocumentDto): Promise<Made> {
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.notIct);
        const ctx = await this.reader.load(ticketId);
        assertSiteAccess(actor, ctx.ticket.siteId);
        const eform = this.signedEform(ctx);
        const sig = dto.useSavedSignature || dto.signatureData
            ? await prepareSigningSnapshot(this.userSignatures, {
                userId: actor.userId, signatureData: dto.signatureData, useSavedSignature: dto.useSavedSignature, signatureSource: dto.signatureSource,
            })
            : null;
        const input: FinalDocumentInput = {
            source: dto.systemForm ? null : pickOf(dto), layout: dto.layout ?? 'AUTO', position: dto.position, paperQr: dto.paperQr,
            access: eform.formType === EFormType.VPN
                ? { server: dto.server ?? '', username: dto.username ?? '', password: dto.password ?? '', passwordKept: Boolean(dto.passwordKept) }
                : null,
            grantedBy: actor.fullName, accessEnd: dto.accessExpiresAt === undefined ? currentEndOf(eform) : dto.accessExpiresAt ?? '', statedPaperEnd: dto.paperEndDate ?? undefined, signature: sig?.signatureData ?? null,
        };
        // Final already: this is a preview of a correction ("Perbaiki dokumen").
        if (eform.status === EFormStatus.CONFIRMED) input.grantedOn = await grantedDayOf(this.dataSource.manager, ctx);
        if (!input.source) return this.systemForm(ctx, await this.prepareSystem(ctx, input, ctx.flow.documentVersion + 1, this.dataSource.manager), input, 'FULL');
        const source = await this.loadSource(ctx, input.source, this.dataSource.manager);
        return this.make(ctx, await this.prepare(ctx, input, source, ctx.flow.documentVersion + 1, this.dataSource.manager), input, 'FULL');
    }

    /**
     * Both copies of the final version, for `bump` to store. Refuses incomplete VPN access data, and an end date later
     * than the signed one or that cannot be compared with it: every way to a final document passes here.
     */
    async build(ctx: FlowContext, version: number, input: FinalDocumentInput, manager: EntityManager): Promise<FinalCopies> {
        const eform = this.signedEform(ctx);
        const { access } = input;
        if (eform.formType === EFormType.VPN && !(access?.server.trim() && access.username.trim() && (access.password || access.passwordKept))) {
            throw new BadRequestException(MESSAGES.incomplete);
        }
        if (!input.source) {
            const filled = await this.prepareSystem(ctx, input, version, manager);
            const { buffer, form } = await this.systemForm(ctx, filled, input, 'FULL');
            const about = { form, twoPageReason: null, source: null, correctionReason: input.correctionReason ?? null };
            if (!hasSecret(access)) return { full: null, shared: buffer, ...about };
            return { full: buffer, shared: (await this.systemForm(ctx, filled, input, 'MASKED')).buffer, ...about };
        }
        const source = await this.loadSource(ctx, input.source, manager);
        if ((source.paperEnd ?? input.statedPaperEnd ?? null) === null) throw new BadRequestException(PERIOD_REFUSED.unknown);
        const prepared = await this.prepare(ctx, input, source, version, manager);
        const first = await this.make(ctx, prepared, input, 'FULL');
        const about = { form: first.form, twoPageReason: first.twoPageReason, source: source.info, correctionReason: input.correctionReason ?? null };
        if (!hasSecret(access)) return { full: null, shared: first.buffer, ...about };
        // Both copies have the same shape, even when only the real password was too long for the scan.
        const masked = await this.make(ctx, prepared, first.form === 'TWO_PAGE' ? { ...input, layout: 'TWO_PAGE' } : input, 'MASKED');
        return { full: first.buffer, shared: masked.buffer, ...about };
    }

    private signedEform(ctx: FlowContext): EFormRequest {
        if (!ctx.eform || ctx.eform.formType === EFormType.SYNOLOGY_NAS) throw new ConflictException(MESSAGES.notSigned);
        if (CLOSED.includes(ctx.eform.status)) throw new ConflictException(MESSAGES.closed);
        return ctx.eform;
    }

    private async prepare(ctx: FlowContext, input: FinalDocumentInput, source: Source, version: number, manager: EntityManager): Promise<Prepared> {
        // The date stored for that paper always wins; ICT's reading only fills in when there is none.
        const paperEnd = source.paperEnd ?? input.statedPaperEnd ?? null;
        if (paperEnd !== null && isLongerThanSigned(input.accessEnd, paperEnd)) throw new BadRequestException(PERIOD_REFUSED.longer(paperEnd));
        // After the signed-date rule, which has the more precise message.
        const filled = await this.fill(ctx, input, version, manager);
        const { doc, digitallySigned } = await loadSignedScan(source.scan);
        const numberOnPaper = paperShowsNumber(input.paperQr, ctx.ticket.ticketNumber, await numberChangedIn(manager, ctx.flow.id));
        return { ...filled, scan: Buffer.from(await doc.save()), digitallySigned, paperEnd, numberOnPaper, receivedAt: source.info.receivedAt };
    }

    /** Only when nobody had to sign: a request with signers is never finished without their signed form. */
    private async prepareSystem(ctx: FlowContext, input: FinalDocumentInput, version: number, manager: EntityManager): Promise<Filled> {
        if (!needsNoSignedForm(ctx.flow)) throw new ConflictException(MESSAGES.noSource);
        const asked = askedEndOf(ctx.eform!);
        if (isLongerThanSigned(input.accessEnd, asked)) throw new BadRequestException(PERIOD_REFUSED.longerThanAsked(asked));
        return this.fill(ctx, input, version, manager);
    }

    /** The checks every document passes, and the request as it is printed. The preview refuses the same: VPN is never permanent. */
    private async fill(ctx: FlowContext, input: FinalDocumentInput, version: number, manager: EntityManager): Promise<Filled> {
        const invalidPeriod = ctx.eform!.formType === EFormType.VPN ? vpnPeriodError(ctx.eform!, input.accessEnd) : null;
        if (invalidPeriod) throw new BadRequestException(invalidPeriod);
        await this.assertPrintable(input.access);
        const request = await manager.findOne(EFormRequest, {
            where: { id: ctx.eform!.id }, relations: ['signatures', 'signatures.signer', 'approvals', 'requester', 'currentApprover'],
        });
        if (!request) throw new NotFoundException('Pengajuan akses tidak ditemukan');
        return { request, signature: await signaturePng(input.signature), version };
    }

    private async make(ctx: FlowContext, prepared: Prepared, input: FinalDocumentInput, copy: DocumentCopy): Promise<Made> {
        const reason = this.reasonForTwoPages(prepared, input);
        if (reason) return { buffer: await this.twoPages(ctx, prepared, input, copy), form: 'TWO_PAGE', twoPageReason: reason };
        const doc = await PDFDocument.load(prepared.scan, { updateMetadata: false });
        const { access } = input;
        const problem = await printOnScan(doc, input.position!, {
            number: prepared.numberOnPaper ? undefined : prepared.request.documentNumber ?? undefined,
            access: access ? { server: access.server.trim(), username: access.username.trim(), password: passwordText(access, copy) } : undefined,
            grantedOn: printedDate(input.grantedOn ?? today()),
            grantedBy: await this.printableName(input.grantedBy),
            signaturePng: prepared.signature ?? undefined,
        });
        if (problem) return { buffer: await this.twoPages(ctx, prepared, input, copy), form: 'TWO_PAGE', twoPageReason: problem };
        return { buffer: Buffer.from(await doc.save()), form: 'OVERLAY', twoPageReason: null };
    }

    private reasonForTwoPages(prepared: Prepared, input: FinalDocumentInput): TwoPageReason | null {
        // Only in a preview: tells the screen to ask for the date on the paper.
        if (prepared.paperEnd === null) return 'PAPER_END_UNKNOWN';
        if (input.layout === 'TWO_PAGE') return 'CHOSEN';
        if (prepared.digitallySigned) return 'DIGITALLY_SIGNED';
        // A signature given in iDesk after this paper came in is not on it: only the system form can show it.
        if (signedInAppAfter(prepared.request, prepared.receivedAt)) return 'SIGNED_LATER';
        // The paper prints its end date in three places; a different one belongs on a fresh page, not between them.
        if (input.accessEnd !== prepared.paperEnd) return 'PERIOD_DIFFERS';
        return input.position ? null : 'NO_POSITION';
    }

    /** The system form alone, filled. */
    private async systemForm(ctx: FlowContext, prepared: Filled, input: FinalDocumentInput, copy: DocumentCopy): Promise<Made> {
        return { buffer: await (await this.formRenderer(ctx, prepared, input, copy))(), form: 'SYSTEM', twoPageReason: null };
    }

    /** Page 1: the system form, filled. Then the signed form exactly as received. */
    private async twoPages(ctx: FlowContext, prepared: Prepared, input: FinalDocumentInput, copy: DocumentCopy): Promise<Buffer> {
        const scan = await PDFDocument.load(prepared.scan, { updateMetadata: false });
        const render = await this.formRenderer(ctx, prepared, input, copy);
        const load = async (ref: SignedScanRef) => PDFDocument.load(await render(ref), { updateMetadata: false });
        const pages = scan.getPageCount();
        let doc = await load({ page: 2, pages });
        // A long form takes more than one page itself: then the scan starts later, and the form has to say so.
        if (doc.getPageCount() > 1) doc = await load({ page: doc.getPageCount() + 1, pages });
        (await doc.copyPages(scan, scan.getPageIndices())).forEach((page) => doc.addPage(page));
        return Buffer.from(await doc.save());
    }

    /** Renders the system form with ICT's data; `ref` says where the signed scan follows in the same file. */
    private async formRenderer(ctx: FlowContext, prepared: Filled, input: FinalDocumentInput, copy: DocumentCopy): Promise<(ref?: SignedScanRef) => Promise<Buffer>> {
        const { access } = input;
        const { request } = prepared;
        const filled = Object.assign(Object.create(Object.getPrototypeOf(request)), request, {
            status: EFormStatus.CONFIRMED,
            formData: { ...(request.formData ?? {}), sampaiTanggal: input.accessEnd },
            signatures: [
                ...(request.signatures ?? []).filter((s) => !ICT_ROLES_ON_FORM.includes(s.signerRole)),
                ...(prepared.signature ? [{ signerRole: 'ICT', signatureData: `data:image/png;base64,${prepared.signature.toString('base64')}` } as EFormSignature] : []),
            ],
        }) as EFormRequest;
        const credential: DecryptedCredentialData = {
            vpnServer: access?.server.trim(),
            username: access?.username.trim(),
            password: access ? passwordText(access, copy) : undefined,
            accessCreatedAt: input.grantedOn ?? today(),
            provisionedByName: await this.printableName(input.grantedBy),
        };
        const footer = { qrText: documentQrText(ctx.ticket.ticketNumber, prepared.version), version: prepared.version };
        return (ref) => this.eformPdf.generatePdf(filled, credential, footer, approversOfFlow(ctx.flow), ref);
    }

    private async loadSource(ctx: FlowContext, pick: SignedFormPick, manager: EntityManager): Promise<Source> {
        return 'uploadId' in pick ? this.uploadedForm(ctx, pick.uploadId, manager) : this.importedScan(ctx, pick.scanVersion, manager);
    }

    private async uploadedForm(ctx: FlowContext, uploadId: string, manager: EntityManager): Promise<Source> {
        const upload = await requireUsableUpload(manager, ctx.eform!.id, uploadId);
        const scan = await Promise.all(upload.files.map((f) => readScan(SIGNED_FORM_UPLOAD_PATH, f.storedName)));
        return {
            scan,
            paperEnd: uploadEndOf(ctx.eform!, upload),
            info: { kind: 'UPLOAD', version: upload.version, uploadId: upload.id, fileNames: upload.files.map((f) => f.fileName), receivedAt: upload.createdAt.toISOString() },
        };
    }

    private async importedScan(ctx: FlowContext, version: number, manager: EntityManager): Promise<Source> {
        const revision = await manager.findOne(RequestDocumentRevision, {
            where: { flowId: ctx.flow.id, version }, select: ['id', 'version', 'kind', 'scanPath', 'createdAt'],
        });
        if (!revision?.scanPath?.startsWith(`${SCAN_FOLDER}/`)) throw new NotFoundException(MESSAGES.notFound);
        if (await editedAfter(manager, ctx.flow.id, version)) throw new ConflictException(MESSAGES.stale);
        return {
            scan: [await readScan(SCAN_PATH, revision.scanPath)],
            paperEnd: signedEndOf(ctx.eform!),
            info: { kind: 'SCAN', version, fileNames: [], receivedAt: revision.createdAt.toISOString() },
        };
    }

    /** Helvetica's own characters: anything else would print as a wrong sign, or fail with the value in the error. */
    private async characters(): Promise<Set<number>> {
        if (!this.printable) {
            const font = await (await PDFDocument.create()).embedFont(StandardFonts.HelveticaBold);
            this.printable = new Set(font.getCharacterSet());
        }
        return this.printable;
    }

    private async assertPrintable(access: FinalAccess | null): Promise<void> {
        if (!access) return;
        const known = await this.characters();
        const fields: Array<[string, string]> = [['IP Server', access.server], ['Username', access.username], ['Password', access.passwordKept ? '' : access.password]];
        for (const [name, value] of fields) {
            if ([...value].some((char) => !known.has(char.codePointAt(0)!))) throw new BadRequestException(unprintable(name));
        }
    }

    private async printableName(name: string): Promise<string> {
        const known = await this.characters();
        return [...name.normalize('NFC')].map((char) => (known.has(char.codePointAt(0)!) ? char : '?')).join('').trim() || NOT_GIVEN;
    }
}

/** Atasan or GM signed digitally after `receivedAt` (older requests that mix paper and app signatures). */
const APPROVER_ROLES_ON_FORM: readonly string[] = ['MANAGER', 'MANAGER_1', 'GM'];
const signedInAppAfter = (request: EFormRequest, receivedAt: string): boolean => (request.signatures ?? []).some((s) =>
    APPROVER_ROLES_ON_FORM.includes(s.signerRole) && Boolean(s.signatureData?.startsWith('data:image')) && new Date(s.signedAt).getTime() > new Date(receivedAt).getTime());

const today = (): string => localDateKey(new Date(), DEFAULT_TIMEZONE);
const printedDate = (day: string): string => day.split('-').reverse().join('-');

function pickOf(dto: Pick<PreviewFinalDocumentDto, 'uploadId' | 'scanVersion'>): SignedFormPick {
    if (dto.uploadId) return { uploadId: dto.uploadId };
    if (dto.scanVersion !== undefined) return { scanVersion: dto.scanVersion };
    throw new BadRequestException(MESSAGES.noSource);
}

async function readScan(folder: string, storedName: string): Promise<ScanFile> {
    const name = basename(storedName);
    const mimeType = MIME[extname(name).toLowerCase()];
    if (!mimeType) throw new NotFoundException(MESSAGES.notFound);
    try {
        return { bytes: await fs.readFile(join(folder, name)), mimeType };
    } catch {
        throw new NotFoundException(MESSAGES.notFound);
    }
}

async function signaturePng(dataUrl: string | null): Promise<Buffer | null> {
    if (!dataUrl) return null;
    try {
        return await sharp(Buffer.from(dataUrl.replace(/^data:image\/\w+;base64,/, ''), 'base64')).png().toBuffer();
    } catch {
        throw new BadRequestException(MESSAGES.signature);
    }
}
