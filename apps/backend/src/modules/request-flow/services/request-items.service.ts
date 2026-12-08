import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, EntityManager, In } from 'typeorm';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { HardwareAsset } from '../../hardware-request/domain/entities/hardware-asset.entity';
import { HardwareRequestItem } from '../../hardware-request/domain/entities/hardware-request-item.entity';
import { ActivityAction } from '../../hardware-request/domain/enums/activity-action.enum';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { ItemCategory } from '../../hardware-request/domain/enums/item-category.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { HardwareCatalogService } from '../../hardware-request/services/hardware-catalog.service';
import { assertSiteAccess } from '../../../shared/core/utils/site-scope.util';
import { phaseOf, type FlowPhase } from '../domain/flow-phase';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import type { EditItemLineDto, EditItemsDto } from '../dto/edit-items.dto';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';
import { RequestFlowStepper } from './request-flow-stepper';
import { resetApprovalsWith, type ApprovalReset } from './request-approval-reset';
import { notifyAfterEdit, resetNote } from './request-edit-notes';

/** Until the installation is reported (owner decision 22-C: an edit is allowed any time before the final step). */
export const HARDWARE_EDITABLE_PHASES: readonly FlowPhase[] = ['review', 'appr_mgr', 'appr_gm', 'procure', 'delivery', 'schedule', 'install'];
/** A schedule IT and the requester agreed on: from here the job is installation, not scheduling. */
const AGREED_SCHEDULE: readonly InstallStatus[] = [InstallStatus.CONFIRMED, InstallStatus.IN_PROGRESS, InstallStatus.DONE];
/** Past procurement the buying is over: units added now would never be bought. */
const NO_NEW_UNITS: readonly string[] = [RequestStatus.AWAITING_DELIVERY, RequestStatus.INSTALLATION];
const REVISION_LABEL = 'Barang diubah oleh IT';

const MESSAGES = {
    notIct: 'Hanya tim IT yang dapat melakukan ini',
    badTicketId: 'ID tiket tidak valid',
    notHardware: 'Permintaan ini bukan permintaan hardware',
    locked: 'Barang tidak bisa diubah pada tahap ini',
    arrived: 'Barang yang sudah tiba tidak bisa diubah',
    purchased: 'Barang yang sudah dibeli tidak bisa diubah. Batalkan pembelian lewat IT terlebih dahulu.',
    unknownUnit: 'Barang tidak ditemukan pada permintaan ini',
    duplicateUnit: 'Satu barang tidak boleh muncul di dua baris',
    itemRequired: 'Barang harus dari katalog atau ditulis manual',
    bought: 'Barang tidak bisa ditambah setelah pembelian',
} as const;

type Snapshot = HardwareRequestItem['categorySnapshot'];
interface ResolvedLine { catalogId: string | null; snapshot: Snapshot }

/** IT's edit of a request's items: the diff against the units it has now, the document revision and the chat note. */
@Injectable()
export class RequestItemsService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly stepper: RequestFlowStepper,
        private readonly documents: RequestDocumentService,
        private readonly notifier: RequestFlowNotifier,
        private readonly catalog: HardwareCatalogService,
    ) {}

    async edit(actor: FlowActor, ticketId: string, dto: EditItemsDto): Promise<{ version: number }> {
        if (!REQUEST_PROCESSOR_ROLES.includes(actor.role)) throw new ForbiddenException(MESSAGES.notIct);
        if (!isUUID(ticketId)) throw new BadRequestException(MESSAGES.badTicketId);

        const outcome = await this.dataSource.transaction(async (manager) => {
            const ctx = await this.reader.load(ticketId, manager, true);
            assertSiteAccess(actor, ctx.ticket.siteId);
            await this.assertEditable(manager, ctx);
            const change = await this.applyWith(manager, ctx, actor.userId, dto.items, dto.reason);
            // B7: a change to signed content voids the signatures; approval starts again at the first step.
            const reset = await resetApprovalsWith(manager, ctx, actor.userId, this.stepper);
            const label = reset.voided.length ? `${REVISION_LABEL} · persetujuan diulang` : REVISION_LABEL;
            const version = await this.documents.bump(ctx.flow.id, 'GEN', label, actor.userId, manager);
            return { ctx, version, reset, ...change };
        });

        await this.afterEdit(actor, dto.reason, outcome);
        return { version: outcome.version };
    }

    /** Applies the item lines inside the caller's transaction and records the activity; returns the before/after summary. */
    async applyWith(manager: EntityManager, ctx: FlowContext, actorId: string, lines: EditItemLineDto[], reason: string): Promise<{ before: string; after: string }> {
        const before = ctx.hardware!.items ?? [];
        const registered = await this.registeredUnits(manager, before);
        const { rows, removed } = await this.plan(ctx, before, lines, registered);
        if (removed.length > 0) await manager.delete(HardwareRequestItem, removed.map((u) => u.id));
        const saved = await manager.save(HardwareRequestItem, rows.map((row) => (row.id ? row : manager.create(HardwareRequestItem, row))));
        ctx.hardware!.items = saved as HardwareRequestItem[];
        const change = { before: itemSummary(before), after: itemSummary(saved as HardwareRequestItem[]) };
        // No signature data: the activity trail only says who changed what and why.
        await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
            requestId: ctx.hardware!.id, actorId, action: ActivityAction.UPDATED,
            fromStatus: ctx.hardware!.status as RequestStatus, toStatus: ctx.hardware!.status as RequestStatus,
            metadata: { change: 'ITEMS_EDITED', reason, ...change },
        }));
        return change;
    }

    async assertEditable(manager: EntityManager, ctx: FlowContext): Promise<void> {
        if (!ctx.hardware) throw new ConflictException(MESSAGES.notHardware);
        const open = await manager.count(InstallationSchedule, { where: { requestId: ctx.hardware.id, status: In([...AGREED_SCHEDULE]) } });
        const phase = phaseOf('HARDWARE', ctx.hardware.status, {
            hasOpenSchedule: open > 0, route: ctx.flow.route, signed: ctx.signed, returnedReason: ctx.flow.returnedReason,
        });
        if (!HARDWARE_EDITABLE_PHASES.includes(phase)) throw new ConflictException(MESSAGES.locked);
    }

    /**
     * What the units look like afterwards: rows to save (kept ones carry their id) and units to drop. A reduction drops
     * the most removable units first (not yet bought, then bought, then arrived); dropping a bought or arrived one is refused.
     */
    private async plan(ctx: FlowContext, current: HardwareRequestItem[], lines: EditItemLineDto[], registered: Set<string>) {
        const byId = new Map(current.map((unit) => [unit.id, unit]));
        const claimed = new Set<string>();
        const rows: Partial<HardwareRequestItem>[] = [];
        let added = 0;

        for (const line of lines) {
            const resolved = await this.resolve(line);
            const keep = (line.existingItemIds ?? []).map((id) => {
                const unit = byId.get(id);
                if (!unit) throw new BadRequestException(MESSAGES.unknownUnit);
                if (claimed.has(id)) throw new BadRequestException(MESSAGES.duplicateUnit);
                claimed.add(id);
                return unit;
            }).sort((x, y) => protection(y) - protection(x));
            keep.slice(0, line.quantity).forEach((unit) => rows.push(this.updated(unit, line, resolved, registered.has(unit.id))));
            const extra = line.quantity - keep.length;
            added += Math.max(extra, 0);
            for (let n = 0; n < extra; n++) rows.push(this.fresh(ctx.hardware!.id, line, resolved));
        }
        const removed = current.filter((unit) => !rows.some((row) => row.id === unit.id));
        if (removed.some((unit) => unit.deliveryStatus === 'ARRIVED')) throw new ConflictException(MESSAGES.arrived);
        if (removed.some((unit) => unit.procurementDecision === 'APPROVED')) throw new ConflictException(MESSAGES.purchased);
        if (added > 0 && NO_NEW_UNITS.includes(ctx.hardware!.status) && !ctx.signed.manager && !ctx.signed.gm) throw new ConflictException(MESSAGES.bought);
        return { rows, removed };
    }

    private async resolve(line: EditItemLineDto): Promise<ResolvedLine> {
        const customFields = { ...(line.fields ?? {}), ...(line.recipientName ? { recipientName: line.recipientName } : {}) };
        if (line.catalogId) {
            const cat = await this.catalog.ensureActive(line.catalogId);
            this.catalog.assertRequiredFields(cat, customFields);
            return { catalogId: cat.id, snapshot: { code: cat.code, name: cat.name, category: cat.category, specs: cat.defaultSpecs ?? {}, customFields } };
        }
        const name = line.manualName?.trim();
        if (!name) throw new BadRequestException(MESSAGES.itemRequired);
        return { catalogId: null, snapshot: { code: null, name, category: ItemCategory.OTHER, specs: {}, customFields } };
    }

    /** Units of this request that already have an asset registered. */
    private async registeredUnits(manager: EntityManager, units: HardwareRequestItem[]): Promise<Set<string>> {
        const stock = units.filter((unit) => unit.deliveryStatus === 'ARRIVED' && unit.procurementDecision !== 'APPROVED');
        if (stock.length === 0) return new Set();
        const rows = await manager.find(HardwareAsset, { where: { itemId: In(stock.map((unit) => unit.id)) }, select: ['itemId'] });
        return new Set(rows.map((row) => row.itemId));
    }

    private withReplaces(snapshot: Snapshot, replaces?: string): Snapshot {
        return replaces ? { ...snapshot, replaces } as Snapshot : snapshot;
    }

    /** An arrived unit keeps what it is (only its note and fields may change); any other unit takes the new item. */
    private updated(unit: HardwareRequestItem, line: EditItemLineDto, resolved: ResolvedLine, hasAsset: boolean): HardwareRequestItem {
        const notes = line.note ?? null;
        // Stock-sourced units are marked ARRIVED from the start; only a bought unit or one with a registered asset is fixed.
        const fixed = unit.deliveryStatus === 'ARRIVED' && (unit.procurementDecision === 'APPROVED' || hasAsset);
        if (unit.deliveryStatus === 'ARRIVED' && (fixed || unit.categorySnapshot.name === resolved.snapshot.name)) {
            if (unit.categorySnapshot.name !== resolved.snapshot.name) throw new ConflictException(MESSAGES.arrived);
            return { ...unit, notes, recipientName: line.recipientName ?? null, categorySnapshot: { ...unit.categorySnapshot, customFields: resolved.snapshot.customFields } };
        }
        const sameName = unit.categorySnapshot.name === resolved.snapshot.name;
        // A swap would leave the old purchase (vendor, cost, invoice) on a different item.
        if (unit.procurementDecision === 'APPROVED' && !sameName) throw new ConflictException(MESSAGES.purchased);
        if (unit.procurementDecision === 'APPROVED') {
            return { ...unit, notes, recipientName: line.recipientName ?? null, categorySnapshot: { ...unit.categorySnapshot, customFields: resolved.snapshot.customFields } };
        }
        const replaces = line.replacesName ?? (sameName ? (unit.categorySnapshot as { replaces?: string }).replaces : undefined);
        return { ...unit, ...(!sameName && unit.procurementDecision === 'REJECTED' ? { procurementDecision: null, procurementDecidedAt: null, procurementDecidedBy: null, deliveryStatus: 'PENDING' as const } : {}), catalogId: resolved.catalogId, notes, recipientName: line.recipientName ?? null, categorySnapshot: this.withReplaces(resolved.snapshot, replaces) };
    }

    private fresh(requestId: string, line: EditItemLineDto, resolved: ResolvedLine): Partial<HardwareRequestItem> {
        return {
            requestId, quantity: 1, notes: line.note ?? null, recipientName: line.recipientName ?? null, catalogId: resolved.catalogId, deliveryStatus: 'PENDING',
            categorySnapshot: this.withReplaces(resolved.snapshot, line.replacesName),
        };
    }

    /** The chat note with before and after; voided signers hear their signature must be given again, the next approver is asked. */
    private async afterEdit(
        actor: FlowActor, reason: string, outcome: { ctx: FlowContext; before: string; after: string; reset: ApprovalReset; version: number },
    ): Promise<void> {
        const { ctx, before, after, reset, version } = outcome;
        ctx.flow.documentVersion = version;
        const text = [`${actor.fullName} mengubah barang`, `Sebelum: ${before}`, `Sesudah: ${after}`, resetNote(ctx, reset)].filter(Boolean).join('\n');
        await this.stepper.tell(ctx, { actorId: actor.userId, phase: 'REVIEWED', text, reason });
        await notifyAfterEdit(this.notifier, ctx, actor, reason, reset);
    }
}

/** How much a unit must be kept: arrived over bought over not yet bought. */
function protection(unit: HardwareRequestItem): number {
    if (unit.deliveryStatus === 'ARRIVED') return 2;
    return unit.procurementDecision === 'APPROVED' ? 1 : 0;
}

/**
 * "2× Laptop A, 1× Mouse": units grouped by name, in order of appearance. Rows are one unit each; a legacy row with a
 * larger quantity counts for that many here and is kept as one row when edited (its quantity is left as it was).
 */
export function itemSummary(units: readonly HardwareRequestItem[]): string {
    const counts = new Map<string, number>();
    for (const unit of units) {
        const fields = Object.entries(unit.categorySnapshot.customFields ?? {}).sort(([a], [b]) => a.localeCompare(b));
        const details = [unit.recipientName, unit.notes, ...fields.filter(([key]) => key !== "recipientName").map(([key, value]) => `${key}: ${value}`)].filter(Boolean);
        const name = details.length ? `${unit.categorySnapshot.name} (${details.join(", ")})` : unit.categorySnapshot.name;
        counts.set(name, (counts.get(name) ?? 0) + (unit.quantity || 1));
    }
    return [...counts].map(([name, count]) => `${count}× ${name}`).join(', ') || '-';
}
