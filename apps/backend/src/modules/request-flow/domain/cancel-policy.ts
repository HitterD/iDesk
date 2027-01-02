import { EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import type { RequestKind } from './request-kind';

/**
 * Single source of truth for request-flow cancellation rules.
 * - Hardware requester: SUBMITTED, UNDER_REVIEW (review, appr_mgr, appr_gm).
 * - Hardware ICT: until INSTALLATION (inclusive of schedule and install phases).
 * - E-Form requester: PENDING_REVIEW, PENDING_MANAGER, PENDING_GM (existing backend rule).
 * - E-Form ICT: any non-terminal state (until AWAITING_CONFIRMATION, i.e. not CONFIRMED/REJECTED/CANCELLED).
 */
export const HARDWARE_REQUESTER_CANCEL_STATES: readonly RequestStatus[] = [
    RequestStatus.SUBMITTED,
    RequestStatus.UNDER_REVIEW,
];

export const HARDWARE_IT_CANCEL_STATES: readonly RequestStatus[] = [
    RequestStatus.SUBMITTED,
    RequestStatus.UNDER_REVIEW,
    RequestStatus.APPROVED,
    RequestStatus.PROCUREMENT,
    RequestStatus.AWAITING_DELIVERY,
    RequestStatus.INSTALLATION,
];

export const EFORM_REQUESTER_CANCEL_STATES: readonly EFormStatus[] = [
    EFormStatus.DRAFT,
    EFormStatus.PENDING_REVIEW,
    EFormStatus.PENDING_MANAGER,
    EFormStatus.PENDING_GM,
];

export const EFORM_IT_BLOCKED_CANCEL_STATES: readonly EFormStatus[] = [
    EFormStatus.CONFIRMED,
    EFormStatus.REJECTED,
    EFormStatus.CANCELLED,
];

export function canCancelFlow(input: {
    kind: RequestKind;
    status: string;
    role: string;
}): boolean {
    const { kind, status, role } = input;
    if (role !== 'REQUESTER' && role !== 'ICT') return false;
    if (kind === 'HARDWARE') {
        const allowed = role === 'ICT' ? HARDWARE_IT_CANCEL_STATES : HARDWARE_REQUESTER_CANCEL_STATES;
        return allowed.includes(status as RequestStatus);
    }
    if (role === 'ICT') {
        return !EFORM_IT_BLOCKED_CANCEL_STATES.includes(status as EFormStatus);
    }
    return EFORM_REQUESTER_CANCEL_STATES.includes(status as EFormStatus);
}
