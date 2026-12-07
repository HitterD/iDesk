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

export interface DirectHandoverOptions {
    withoutRequester?: boolean;
    notes?: string;
}

/**
 * Transitions a request directly from INSTALLATION (schedule or unstarted CONFIRMED schedule) to
 * AWAITING_USER_CONFIRMATION, cancelling open/unstarted schedules and recording the skipped schedule.
 */
export async function completeDirectHandoverWith(
    mgr: EntityManager,
    requestId: string,
    actorId: string,
    options?: DirectHandoverOptions,
): Promise<HardwareRequest> {
    const requestRepo = mgr.getRepository(HardwareRequest);
    const activityRepo = mgr.getRepository(HardwareRequestActivity);

    const req = await requestRepo.findOne({ where: { id: requestId } });
    if (!req) throw new NotFoundException('request');
    if (req.status !== RequestStatus.INSTALLATION) {
        throw new InvalidStateTransitionError(req.status, RequestStatus.AWAITING_USER_CONFIRMATION);
    }

    const withoutRequester = Boolean(options?.withoutRequester);
    const statusesToCancel = withoutRequester
        ? [...PENDING_SCHEDULE_STATUSES, InstallStatus.CONFIRMED]
        : PENDING_SCHEDULE_STATUSES;

    await mgr.update(
        InstallationSchedule,
        { requestId, status: In(statusesToCancel) },
        { status: InstallStatus.CANCELLED },
    );

    req.status = RequestStatus.AWAITING_USER_CONFIRMATION;
    req.installMarkedDoneAt = new Date();
    const saved = await requestRepo.save(req);

    await activityRepo.save(activityRepo.create({
        requestId: req.id,
        actorId,
        action: ActivityAction.INSTALL_COMPLETED,
        metadata: withoutRequester
            ? { withoutRequester: true, skippedSchedule: true, ...(options?.notes ? { notes: options.notes } : {}) }
            : { directHandover: true, skippedSchedule: true },
        fromStatus: RequestStatus.INSTALLATION,
        toStatus: RequestStatus.AWAITING_USER_CONFIRMATION,
    }));

    return saved;
}
