import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { DataSource, EntityManager, In } from 'typeorm';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { HardwareAsset } from '../../hardware-request/domain/entities/hardware-asset.entity';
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
import { phaseOf } from '../domain/flow-phase';
import { stepSignatureMetadata } from '../domain/hardware-signatures';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import type { InstallDoneDto } from '../dto/install-done.dto';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowReader } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { completedStepText, finishWithoutConfirmation } from './request-final-step.helper';
import { persistSavedSignatureAfterCommit, prepareSigningSnapshot } from './signature-snapshot.helper';

/** A schedule IT and the requester agreed on: the installation can be reported. */
const AGREED_SCHEDULE: readonly InstallStatus[] = [InstallStatus.CONFIRMED, InstallStatus.IN_PROGRESS];

const MESSAGES = {
    notIct: 'Hanya tim IT yang dapat melakukan ini',
    badTicketId: 'ID tiket tidak valid',
    notHardware: 'Permintaan ini bukan permintaan hardware',
    notInstalling: 'Permintaan ini tidak sedang dalam tahap pemasangan',
    codePerUnit: 'Setiap barang yang sudah tiba harus punya satu kode aset',
    notArrived: 'Barang belum tiba atau bukan bagian permintaan ini',
    alreadyInstalled: 'Barang ini sudah punya aset terpasang',
} as const;

export interface InstallDoneResult { status: string; assets: number }

/** The technician's report of an installation on a request ticket: asset codes, signature and the hand-over to the requester. */
@Injectable()
export class RequestInstallFlowService {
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
        const photoUrl = dto.photoUrl?.trim();
        if (!photoUrl) throw new BadRequestException('Foto serah terima wajib diunggah');
        const sig = await prepareSigningSnapshot(this.userSignatures, {
            userId: actor.userId,
            signatureData: dto.signatureData,
            useSavedSignature: dto.useSavedSignature,
            signatureSource: dto.signatureSource,
            saveForNext: dto.saveForNext,
        });

        const { ctx, saved, publish, finished } = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, ctx.ticket.siteId);
            const request = ctx.hardware;
            if (!request) throw new ConflictException(MESSAGES.notHardware);
            const agreed = await manager.count(InstallationSchedule, { where: { requestId: request.id, status: In([...AGREED_SCHEDULE]) } });
            const phase = phaseOf('HARDWARE', request.status, {
                hasOpenSchedule: agreed > 0, route: ctx.flow.route, signed: ctx.signed, returnedReason: ctx.flow.returnedReason,
            });
            const directHandover = phase === 'schedule' && ctx.flow.hardwareSource === 'IT_STOCK';
            if (phase !== 'install' && !directHandover) throw new ConflictException(MESSAGES.notInstalling);

            // After an issue the technician comes back: units that already have an asset keep it, only the others need a code.
            const installed = await this.installedUnits(manager, request.items ?? []);
            const assets = this.checkCodes(request.items ?? [], dto, installed);
            if (assets.length > 0) await this.assets.createAssetsWith(manager, request.id, assets, actor.userId);
            if (!directHandover) {
                await this.schedules.completeWith(manager, request.id, actor.userId);
            }
            const saved = directHandover
                ? await completeDirectHandoverWith(manager, request.id, actor.userId)
                : await this.hardware.completeInstallationWith(manager, request.id, actor.userId);

            const status = RequestStatus.AWAITING_USER_CONFIRMATION;
            // No code or signature in the trail of the count; the signature slot is read back for the document only.
            await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
                requestId: request.id, actorId: actor.userId, action: ActivityAction.UPDATED, fromStatus: status, toStatus: status,
                metadata: stepSignatureMetadata('ICT', actor.userId, actor.fullName, 'digital', sig.signatureData),
            }));
            await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
                requestId: request.id, actorId: actor.userId, action: ActivityAction.UPDATED, fromStatus: status, toStatus: status,
                metadata: {
                    change: 'ASSETS_REGISTERED',
                    count: assets.length,
                    photoUrl,
                    ...(directHandover ? { directHandover: true, skippedSchedule: true } : {}),
                },
            }));
            await this.documents.bump(
                ctx.flow.id,
                'DIG',
                directHandover
                    ? `Serah terima langsung (jadwal dilewati) — ${assets.length} aset tercatat`
                    : `TTD teknisi — ${assets.length} aset tercatat`,
                actor.userId,
                manager,
            );
            const finished = !directHandover && dto.complete
                ? await finishWithoutConfirmation(manager, { hardware: this.hardware, documents: this.documents }, ctx, actor)
                : null;
            const handoverItems = (request.items ?? []).map((item) => ({
                name: item.categorySnapshot.name,
                quantity: item.quantity,
                codes: dto.assets.filter((a) => a.itemId === item.id).map((a) => a.code),
            }));
            // The ticket goes to RESOLVED in the same commit: a ticket that changed meanwhile rolls the report back instead of
            // leaving an installed request whose ticket keeps running the SLA and never opens the survey.
            const publish = await this.stepper.tellWithin(manager, ctx, {
                actorId: actor.userId,
                phase: 'INSTALLED',
                target: TicketStatus.RESOLVED,
                text: finished
                    ? completedStepText(directHandover ? 'Diserahkan langsung (jadwal dilewati)' : 'Pemasangan selesai')
                    : directHandover
                        ? `Diserahkan langsung (jadwal dilewati) — menunggu ${ctx.requesterName} mengonfirmasi`
                        : `Pemasangan selesai — menunggu ${ctx.requesterName} mengecek`,
                signatureSource: sig.source,
                savedForNext: sig.shouldSaveForNext,
                handoverDetails: {
                    ...(directHandover ? { directHandover: true } : {}),
                    photoUrl,
                    recipientName: request.recipientName ?? ctx.requesterName,
                    items: handoverItems,
                },
            });
            return { ctx, saved, publish, finished };
        });

        const savedForNext = await persistSavedSignatureAfterCommit(this.userSignatures, {
            userId: actor.userId,
            signatureData: sig.signatureData,
            shouldSaveForNext: sig.shouldSaveForNext,
            request,
        });

        this.audit?.logAsync({
            userId: actor.userId,
            action: AuditAction.HARDWARE_INSTALL_DONE,
            entityType: 'HardwareRequest',
            entityId: ctx.hardware!.id,
            description: `Completed hardware installation (${dto.assets.length} asset(s)) via ${sig.source} signature`,
            newValue: {
                ticketId: ctx.ticket.id,
                assets: dto.assets.length,
                confirmationSkipped: Boolean(finished),
                signatureSource: sig.source,
                savedForNext: Boolean(sig.shouldSaveForNext && savedForNext),
            },
            request,
        });

        // After the commit: the listeners tell the requester and the ticket's message and survey go out.
        if (finished) finished();
        else this.hardware.announceInstallCompleted(saved, actor.userId);
        await publish();
        return { status: finished ? RequestStatus.COMPLETED : saved.status, assets: dto.assets.length };
    }

    /** Units of this request that already have an asset registered (an earlier report that came back with an issue). */
    private async installedUnits(manager: EntityManager, units: { id: string }[]): Promise<Set<string>> {
        if (units.length === 0) return new Set();
        const rows = await manager.find(HardwareAsset, { where: { itemId: In(units.map((unit) => unit.id)) }, select: ['itemId'] });
        return new Set(rows.map((row) => row.itemId));
    }

    /** One code per arrived unit, none twice, none for a unit that has not arrived. */
    private checkCodes(units: { id: string; deliveryStatus: string; quantity: number }[], dto: InstallDoneDto, installed: Set<string>): { itemId: string; barcode: string }[] {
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
        if (seenUnits.size !== known.size) throw new BadRequestException(MESSAGES.codePerUnit);
        return dto.assets.map((a) => ({ itemId: a.itemId, barcode: a.code }));
    }
}
