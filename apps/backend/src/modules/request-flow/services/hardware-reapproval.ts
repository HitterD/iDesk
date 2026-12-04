import type { EntityManager } from 'typeorm';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestActivity } from '../../hardware-request/domain/entities/hardware-request-activity.entity';
import { HardwareRequestItem } from '../../hardware-request/domain/entities/hardware-request-item.entity';
import { ActivityAction } from '../../hardware-request/domain/enums/activity-action.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import type { HardwareRequestCommandService } from '../../hardware-request/services/hardware-request-command.service';

type Item = Pick<HardwareRequestItem, 'procurementDecision' | 'deliveryStatus'>;

/** A request approved again after an edit: some goods were already decided in an earlier procurement. */
export function isReapproval(items: readonly Item[]): boolean {
    return items.some((item) => item.procurementDecision !== null && item.procurementDecision !== undefined);
}

/**
 * Where a re-approved request goes: goods still undecided need procurement (or come from stock); when every bought
 * unit is already in, scheduling is next; otherwise it waits for the bought goods to arrive.
 */
export function reapprovalTarget(items: readonly Item[], fromStock: boolean): RequestStatus {
    const undecided = items.filter((item) => !item.procurementDecision);
    if (undecided.length > 0 && !fromStock) return RequestStatus.PROCUREMENT;
    const needed = items.filter((item) => item.deliveryStatus !== 'NOT_PROCURED');
    const waiting = needed.some((item) => item.deliveryStatus !== 'ARRIVED' && !(fromStock && !item.procurementDecision));
    return waiting ? RequestStatus.AWAITING_DELIVERY : RequestStatus.INSTALLATION;
}

/**
 * The last approval of a request edited after an earlier procurement (owner decision 22-C, option 1): nothing bought
 * is undone, only the goods not bought yet go through procurement (or come from IT stock).
 */
export async function approveAgainWith(
    manager: EntityManager, hardware: Pick<HardwareRequestCommandService, 'approveWith'>, actorId: string, requestId: string, fromStock: boolean,
): Promise<RequestStatus> {
    await hardware.approveWith(manager, actorId, requestId);
    const items = await manager.find(HardwareRequestItem, { where: { requestId } });
    const next = reapprovalTarget(items, fromStock);
    if (fromStock) {
        const now = new Date();
        const fresh = items.filter((item) => !item.procurementDecision && item.deliveryStatus !== 'ARRIVED');
        await manager.save(HardwareRequestItem, fresh.map((item) => Object.assign(item, { deliveryStatus: 'ARRIVED' as const, arrivedAt: now })));
    }
    await manager.update(HardwareRequest, { id: requestId }, { status: next });
    await manager.save(HardwareRequestActivity, manager.create(HardwareRequestActivity, {
        requestId, actorId, action: ActivityAction.PROCUREMENT_UPDATED, fromStatus: RequestStatus.APPROVED, toStatus: next,
        metadata: { fromStock, reapproval: true },
    }));
    return next;
}
