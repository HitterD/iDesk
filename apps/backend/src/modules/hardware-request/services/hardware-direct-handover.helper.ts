import { NotFoundException } from '@nestjs/common';
import { In, type EntityManager } from 'typeorm';
import { HardwareRequest } from '../domain/entities/hardware-request.entity';
import { HardwareRequestActivity } from '../domain/entities/hardware-request-activity.entity';
import { InstallationSchedule } from '../domain/entities/installation-schedule.entity';
import { ActivityAction } from '../domain/enums/activity-action.enum';
import { InstallStatus } from '../domain/enums/install-status.enum';
import { RequestStatus } from '../domain/enums/request-status.enum';
import { InvalidStateTransitionError } from '../domain/errors';

const PENDING_SCHEDULE_STATUSES = [
    InstallStatus.PROPOSED,
    InstallStatus.PROPOSED_AWAITING_USER,
    InstallStatus.RESCHEDULE_REQUESTED,
];

/**
 * Transitions an IT_STOCK request directly from INSTALLATION (schedule phase) to
 * AWAITING_USER_CONFIRMATION, cancelling any open schedule proposals and recording the skipped schedule.
 */
export async function completeDirectHandoverWith(
    mgr: EntityManager,
    requestId: string,
    actorId: string,
): Promise<HardwareRequest> {
    const requestRepo = mgr.getRepository(HardwareRequest);
    const activityRepo = mgr.getRepository(HardwareRequestActivity);

    const req = await requestRepo.findOne({ where: { id: requestId } });
    if (!req) throw new NotFoundException('request');
    if (req.status !== RequestStatus.INSTALLATION) {
        throw new InvalidStateTransitionError(req.status, RequestStatus.AWAITING_USER_CONFIRMATION);
    }

    await mgr.update(
        InstallationSchedule,
        { requestId, status: In(PENDING_SCHEDULE_STATUSES) },
        { status: InstallStatus.CANCELLED },
    );

    req.status = RequestStatus.AWAITING_USER_CONFIRMATION;
    req.installMarkedDoneAt = new Date();
    const saved = await requestRepo.save(req);

    await activityRepo.save(activityRepo.create({
        requestId: req.id,
        actorId,
        action: ActivityAction.INSTALL_COMPLETED,
        metadata: { directHandover: true, skippedSchedule: true },
        fromStatus: RequestStatus.INSTALLATION,
        toStatus: RequestStatus.AWAITING_USER_CONFIRMATION,
    }));

    return saved;
}
