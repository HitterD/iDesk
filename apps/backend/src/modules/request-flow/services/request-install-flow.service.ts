import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { promises as fs } from 'fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'path';
import { DataSource, EntityManager, In } from 'typeorm';
import { ALLOWED_EXTENSIONS, FILE_SIZE_LIMITS } from '../../../shared/core/config/upload.config';
import { ImageProcessorUnavailableError, validateUploadedImageContent } from '../../../shared/core/validators/magic-bytes.validator';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { HardwareAsset } from '../../hardware-request/domain/entities/hardware-asset.entity';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestItem } from '../../hardware-request/domain/entities/hardware-request-item.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { ActivityAction } from '../../hardware-request/domain/enums/activity-action.enum';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { HardwareAssetService } from '../../hardware-request/services/hardware-asset.service';
import { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';
import { completeDirectHandoverWith } from '../../hardware-request/services/hardware-direct-handover.helper';
import { InstallationScheduleService } from '../../hardware-request/services/installation-schedule.service';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import { UserSignatureService } from '../../users/user-signature.service';
import { isAssetTracked, mayHaveNoAssetCode } from '../domain/asset-tracking';
import { phaseOf } from '../domain/flow-phase';
import { stepSignatureMetadata } from '../domain/hardware-signatures';
import { assertLocalIct, REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { INSTALL_NOTE_MIN, PHOTO_URL, PHOTO_URL_MAX, type InstallDoneDto } from '../dto/install-done.dto';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowReader } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { completedStepText, finishWithoutConfirmation } from './request-final-step.helper';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';

/** A schedule IT and the requester agreed on: the installation can be reported. */
const AGREED_SCHEDULE: readonly InstallStatus[] = [InstallStatus.CONFIRMED, InstallStatus.IN_PROGRESS];

/** Private upload directories whose files must never be referenced as public handover photos. */
const PRIVATE_PHOTO_DIRS = new Set(['eform-approvals', 'ticket-notes', 'request-scans', 'user-signatures', 'request-final-pdfs']);
const IMAGE_EXTENSIONS: readonly string[] = ALLOWED_EXTENSIONS.IMAGE;

const MESSAGES = {
    notIct: 'Hanya tim IT yang dapat melakukan ini',
    badTicketId: 'ID tiket tidak valid',
    notHardware: 'Permintaan ini bukan permintaan hardware',
    notInstalling: 'Permintaan ini tidak sedang dalam tahap pemasangan',
    alreadyStarted: 'Pemasangan sudah dimulai; selesaikan lewat tahap akhir pemasangan',
    pendingDelivery: 'Tunggu barang yang masih belum tiba dan catat penerimaannya sebelum menyelesaikan permintaan',
    notesRequired: `Keterangan penyelesaian wajib diisi (minimal ${INSTALL_NOTE_MIN} karakter)`,
    noCodeNotAllowed: 'Laptop, desktop, monitor, dan perangkat jaringan wajib punya kode aset',
    codePerUnit: 'Setiap barang yang sudah tiba harus punya satu kode aset',
    notArrived: 'Barang belum tiba atau bukan bagian permintaan ini',
    alreadyInstalled: 'Barang ini sudah punya aset terpasang',
    photoRequired: 'Foto serah terima wajib diunggah',
    photoInvalidRef: 'Foto harus berasal dari unggahan gambar yang valid di /uploads',
    photoNotFound: 'Berkas foto serah terima tidak ditemukan atau melebihi batas ukuran',
    photoBadContent: 'Isi berkas foto serah terima bukan gambar yang valid',
    photoValidatorUnavailable: 'Validasi foto serah terima tidak tersedia saat ini. Hubungi administrator.',
} as const;

export interface InstallDoneResult { status: string; assets: number }

/** The technician's report of an installation on a request ticket: asset codes, signature and the hand-over to the requester. */
@Injectable()
export class RequestInstallFlowService {
    private readonly logger = new Logger(RequestInstallFlowService.name);
    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly assets: HardwareAssetService,
        private readonly schedules: InstallationScheduleService,
        private readonly hardware: HardwareRequestCommandService,
        private readonly documents: RequestDocumentService,
        private readonly stepper: RequestFlowStepper,
        @Optional() private readonly userSignatures?: UserSignatureService,
        @Optional() private readonly audit?: AuditService,
    ) {}

    async installDone(actor: FlowActor, ticketId: string, dto: InstallDoneDto, request?: Request): Promise<InstallDoneResult> {
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.notIct);
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);
        const withoutRequester = Boolean(dto.withoutRequester);
        const notes = dto.notes?.trim() ?? '';
        if (notes.length < INSTALL_NOTE_MIN) throw new BadRequestException(MESSAGES.notesRequired);

        const photoUrl = !withoutRequester || dto.photoUrl?.trim()
            ? await this.assertValidUploadedPhoto(dto.photoUrl)
            : undefined;
        const wantsSig = !withoutRequester || Boolean(dto.signatureData || dto.useSavedSignature);
        const sig = wantsSig
            ? await prepareSigningSnapshot(this.userSignatures, {
                userId: actor.userId,
                signatureData: dto.signatureData,
                useSavedSignature: dto.useSavedSignature,
                signatureSource: dto.signatureSource,
                saveForNext: dto.saveForNext,
            })
            : null;

        const { ctx, saved, publish, finished, idempotent, waivedUnits } = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, ctx.ticket.siteId);
            const request = await this.loadInstallationRequest(manager, ctx.hardware, withoutRequester);
            if (withoutRequester) assertLocalIct(actor, ctx.ticket.siteId, request.siteId);

            if (withoutRequester && request.status === RequestStatus.AWAITING_USER_CONFIRMATION) {
                const prior = typeof manager.findOne === 'function'
                    ? await manager.findOne(HardwareRequestActivity, {
                        where: { requestId: request.id, action: ActivityAction.INSTALL_COMPLETED },
                        order: { createdAt: 'DESC' },
                    })
                    : null;
                if (prior?.metadata?.withoutRequester === true) {
                    return { ctx, saved: request, publish: async () => undefined, finished: null, idempotent: true, waivedUnits: [] as string[] };
                }
            }

            const agreed = await manager.count(InstallationSchedule, { where: { requestId: request.id, status: In([...AGREED_SCHEDULE]) } });
            const phase = phaseOf('HARDWARE', request.status, {
                hasOpenSchedule: agreed > 0, route: ctx.flow.route, signed: ctx.signed, returnedReason: ctx.flow.returnedReason,
            });
            const directHandover = !withoutRequester && phase === 'schedule' && ctx.flow.hardwareSource === 'IT_STOCK';
            if (withoutRequester) {
                if (request.status !== RequestStatus.INSTALLATION) throw new ConflictException(MESSAGES.notInstalling);
                const running = await manager.findOne(InstallationSchedule, {
                    where: { requestId: request.id, status: InstallStatus.IN_PROGRESS },
                });
                if (running) throw new ConflictException(MESSAGES.alreadyStarted);
                if (request.items.some((item) => item.deliveryStatus === 'PENDING')) {
                    throw new ConflictException(MESSAGES.pendingDelivery);
                }
            } else if (phase !== 'install' && !directHandover) {
                throw new ConflictException(MESSAGES.notInstalling);
            }

            // After an issue the technician comes back: units that already have an asset keep it, only the others need a code.
            const installed = await this.installedUnits(manager, request.items ?? []);
            const assets = this.checkCodes(request.items ?? [], dto, installed);
            if (assets.length > 0) await this.assets.createAssetsWith(manager, request.id, assets, actor.userId);
            const waivedUnits = (request.items ?? []).filter((item) => (dto.noAssetItemIds ?? []).includes(item.id)).map((item) => item.categorySnapshot.name);
            const handoverMode = withoutRequester || directHandover;
            if (!handoverMode) {
                await this.schedules.completeWith(manager, request.id, actor.userId);
            }
            const saved = handoverMode
                ? await completeDirectHandoverWith(manager, request.id, actor.userId, withoutRequester ? { withoutRequester: true, notes } : undefined)
                : await this.hardware.completeInstallationWith(manager, request.id, actor.userId);

            const status = RequestStatus.AWAITING_USER_CONFIRMATION;
            // No code or signature in the trail of the count; the signature slot is read back for the document only.
            if (sig) {
                await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
                    requestId: request.id, actorId: actor.userId, action: ActivityAction.UPDATED, fromStatus: status, toStatus: status,
                    metadata: stepSignatureMetadata('ICT', actor.userId, actor.fullName, 'digital', sig.signatureData),
                }));
            }
            await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
                requestId: request.id, actorId: actor.userId, action: ActivityAction.UPDATED, fromStatus: status, toStatus: status,
                metadata: {
                    change: 'ASSETS_REGISTERED',
                    count: assets.length,
                    ...(waivedUnits.length ? { noAssetUnits: waivedUnits } : {}),
                    ...(photoUrl ? { photoUrl } : {}),
                    ...(withoutRequester ? { withoutRequester: true, skippedSchedule: true, notes } : directHandover ? { directHandover: true, skippedSchedule: true } : {}),
                },
            }));
            const revLabel = withoutRequester
                ? `Diselesaikan ICT tanpa respons pemohon (${actor.fullName}) — ${assets.length} aset tercatat`
                : directHandover
                    ? `Serah terima langsung (jadwal dilewati) — ${assets.length} aset tercatat`
                    : `TTD teknisi — ${assets.length} aset tercatat`;
            await this.documents.bump(ctx.flow.id, sig ? 'DIG' : 'GEN', revLabel, actor.userId, manager);
            const finished = !handoverMode && dto.complete
                ? await finishWithoutConfirmation(manager, { hardware: this.hardware, documents: this.documents }, ctx, actor)
                : null;
            const handoverItems = (request.items ?? []).map((item) => ({
                name: item.categorySnapshot.name,
                quantity: item.quantity,
                codes: dto.assets.filter((a) => a.itemId === item.id).map((a) => a.code),
                ...((dto.noAssetItemIds ?? []).includes(item.id) ? { noAssetCode: true } : {}),
            }));
            // The ticket goes to RESOLVED in the same commit: a ticket that changed meanwhile rolls the report back instead of
            // leaving an installed request whose ticket keeps running the SLA and never opens the survey.
            const text = withoutRequester
                ? `Diselesaikan ICT tanpa respons pemohon: ${notes}`
                : finished
                    ? completedStepText(directHandover ? 'Diserahkan langsung (jadwal dilewati)' : 'Pemasangan selesai')
                    : directHandover
                        ? `Diserahkan langsung (jadwal dilewati) — menunggu ${ctx.requesterName} mengonfirmasi`
                        : `Pemasangan selesai — menunggu ${ctx.requesterName} mengecek`;
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId,
                phase: 'INSTALLED',
                target: TicketStatus.RESOLVED,
                text,
                resolutionNote: notes,
                ...(withoutRequester ? { reason: notes } : {}),
                ...(sig ? { signatureSource: sig.source, savedForNext: sig.shouldSaveForNext } : {}),
                handoverDetails: {
                    ...(directHandover ? { directHandover: true } : {}),
                    ...(withoutRequester ? { withoutRequester: true, notes } : notes ? { notes } : {}),
                    ...(photoUrl ? { photoUrl } : {}),
                    recipientName: request.recipientName ?? ctx.requesterName,
                    items: handoverItems,
                },
            });
            return { ctx, saved, publish, finished, idempotent: false, waivedUnits };
        });

        if (idempotent) {
            return { status: saved.status, assets: dto.assets.length };
        }

        const savedForNext = sig
            ? await persistSavedSignatureAfterCommit(this.userSignatures, {
                userId: actor.userId,
                signatureData: sig.signatureData,
                shouldSaveForNext: sig.shouldSaveForNext,
                request,
            })
            : false;

        this.audit?.logAsync({
            userId: actor.userId,
            action: AuditAction.HARDWARE_INSTALL_DONE,
            entityType: 'HardwareRequest',
            entityId: ctx.hardware!.id,
            description: withoutRequester
                ? `Completed hardware installation without requester response (${dto.assets.length} asset(s))`
                : `Completed hardware installation (${dto.assets.length} asset(s)) via ${sig?.source ?? 'none'} signature`,
            newValue: {
                ticketId: ctx.ticket.id,
                assets: dto.assets.length,
                confirmationSkipped: Boolean(finished),
                ...(waivedUnits.length ? { noAssetUnits: waivedUnits } : {}),
                ...(withoutRequester ? { withoutRequester: true, notes } : {}),
                ...(sig ? { signatureSource: sig.source, savedForNext: Boolean(sig.shouldSaveForNext && savedForNext) } : {}),
            },
            request,
        });

        // After the commit: the listeners tell the requester and the ticket's message and survey go out.
        if (finished) finished();
        else this.hardware.announceInstallCompleted(saved, actor.userId);
        await publish();
        return { status: finished ? RequestStatus.COMPLETED : saved.status, assets: dto.assets.length };
    }

    private async loadInstallationRequest(manager: EntityManager, request: HardwareRequest | null, exception: boolean): Promise<HardwareRequest> {
        if (!request) throw new ConflictException(MESSAGES.notHardware);
        // Flow → hardware request → schedule. Installation start takes the same hardware lock before the schedule.
        const locked = await manager.getRepository(HardwareRequest).findOne({
            where: { id: request.id }, lock: { mode: 'pessimistic_write' },
        });
        if (!locked) throw new ConflictException(MESSAGES.notHardware);
        const items = exception
            ? await manager.find(HardwareRequestItem, { where: { requestId: request.id }, order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' } })
            : request.items;
        return { ...request, ...locked, items };
    }

    /** Units of this request that already have an asset registered (an earlier report that came back with an issue). */
    private async installedUnits(manager: EntityManager, units: { id: string }[]): Promise<Set<string>> {
        if (units.length === 0) return new Set();
        const rows = await manager.find(HardwareAsset, { where: { itemId: In(units.map((unit) => unit.id)) }, select: ['itemId'] });
        return new Set(rows.map((row) => row.itemId));
    }

    /** One code per arrived asset-tracked unit, none twice, none for a unit that has not arrived. */
    private checkCodes(units: { id: string; deliveryStatus: string; quantity: number; categorySnapshot?: { category?: string } }[], dto: InstallDoneDto, installed: Set<string>): { itemId: string; barcode: string }[] {
        const arrived = units.filter((unit) => unit.deliveryStatus === 'ARRIVED' && !installed.has(unit.id));
        const known = new Set(arrived.map((unit) => unit.id));
        const seenCodes = new Set<string>();
        const seenUnits = new Set<string>();
        for (const { itemId, code } of dto.assets) {
            const key = code.toLowerCase();
            if (seenCodes.has(key)) throw new ConflictException(`Kode aset ${code} sudah dipakai`);
            seenCodes.add(key);
            if (installed.has(itemId)) throw new BadRequestException(MESSAGES.alreadyInstalled);
            if (!known.has(itemId)) throw new BadRequestException(MESSAGES.notArrived);
            if (seenUnits.has(itemId)) throw new BadRequestException(MESSAGES.codePerUnit);
            seenUnits.add(itemId);
        }
        for (const itemId of new Set(dto.noAssetItemIds ?? [])) {
            const unit = arrived.find((candidate) => candidate.id === itemId);
            if (!unit) throw new BadRequestException(MESSAGES.notArrived);
            if (seenUnits.has(itemId)) throw new BadRequestException(MESSAGES.codePerUnit);
            if (!mayHaveNoAssetCode(unit.categorySnapshot?.category)) throw new ConflictException(MESSAGES.noCodeNotAllowed);
        }
        const waived = new Set(dto.noAssetItemIds ?? []);
        // Only asset-tracked units must have a code; accessories and waived units may be left without one (a code is still registered when given).
        const required = arrived.filter((unit) => isAssetTracked(unit.categorySnapshot?.category) && !waived.has(unit.id));
        if (required.some((unit) => !seenUnits.has(unit.id))) throw new BadRequestException(MESSAGES.codePerUnit);
        return dto.assets.map((a) => ({ itemId: a.itemId, barcode: a.code }));
    }

    /** Ensures `photoUrl` points to a real, non-private, size-bounded uploaded image file with valid magic bytes. */
    private async assertValidUploadedPhoto(raw: string | undefined): Promise<string> {
        const photoUrl = raw?.trim();
        if (!photoUrl) throw new BadRequestException(MESSAGES.photoRequired);
        if (photoUrl.length > PHOTO_URL_MAX || !PHOTO_URL.test(photoUrl)) {
            throw new BadRequestException(MESSAGES.photoInvalidRef);
        }
        const uploadRoot = resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'));
        const target = resolve(uploadRoot, photoUrl.slice('/uploads/'.length));
        const rel = relative(uploadRoot, target);
        const topDir = rel.split(sep)[0]?.toLowerCase() ?? '';
        if (!rel || rel.startsWith('..') || isAbsolute(rel) || PRIVATE_PHOTO_DIRS.has(topDir)) {
            throw new BadRequestException(MESSAGES.photoInvalidRef);
        }
        const stat = await fs.stat(target).catch(() => null);
        if (!stat?.isFile() || stat.size === 0 || stat.size > FILE_SIZE_LIMITS.IMAGE) {
            throw new BadRequestException(MESSAGES.photoNotFound);
        }
        const ext = extname(target).toLowerCase();
        if (!IMAGE_EXTENSIONS.includes(ext)) throw new BadRequestException(MESSAGES.photoBadContent);
        let contentValid = false;
        try {
            contentValid = await validateUploadedImageContent(
                { originalname: basename(target), path: target } as Express.Multer.File,
                { requireMetadataParser: true },
            );
        } catch (err) {
            if (err instanceof ImageProcessorUnavailableError) {
                this.logger.error('Handover photo verification failed closed: image validator unavailable');
                throw new ServiceUnavailableException(MESSAGES.photoValidatorUnavailable);
            }
            throw err;
        }
        if (!contentValid) throw new BadRequestException(MESSAGES.photoBadContent);
        return photoUrl;
    }
}
