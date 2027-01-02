import { EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { canCancelFlow } from './cancel-policy';

describe('cancel-policy', () => {
    describe('HARDWARE', () => {
        it.each([RequestStatus.SUBMITTED, RequestStatus.UNDER_REVIEW])('allows REQUESTER to cancel at %s', (status) => {
            expect(canCancelFlow({ kind: 'HARDWARE', status, role: 'REQUESTER' })).toBe(true);
        });

        it.each([
            RequestStatus.APPROVED,
            RequestStatus.PROCUREMENT,
            RequestStatus.AWAITING_DELIVERY,
            RequestStatus.INSTALLATION,
            RequestStatus.AWAITING_USER_CONFIRMATION,
            RequestStatus.COMPLETED,
            RequestStatus.CLOSED,
            RequestStatus.REJECTED,
            RequestStatus.CANCELLED,
        ])('denies REQUESTER cancel at %s', (status) => {
            expect(canCancelFlow({ kind: 'HARDWARE', status, role: 'REQUESTER' })).toBe(false);
        });

        it.each([
            RequestStatus.SUBMITTED,
            RequestStatus.UNDER_REVIEW,
            RequestStatus.APPROVED,
            RequestStatus.PROCUREMENT,
            RequestStatus.AWAITING_DELIVERY,
            RequestStatus.INSTALLATION,
        ])('allows ICT to cancel up to %s', (status) => {
            expect(canCancelFlow({ kind: 'HARDWARE', status, role: 'ICT' })).toBe(true);
        });

        it.each([
            RequestStatus.AWAITING_USER_CONFIRMATION,
            RequestStatus.COMPLETED,
            RequestStatus.CLOSED,
            RequestStatus.REJECTED,
            RequestStatus.CANCELLED,
        ])('denies ICT cancel at %s', (status) => {
            expect(canCancelFlow({ kind: 'HARDWARE', status, role: 'ICT' })).toBe(false);
        });
    });

    describe('EFORM', () => {
        it.each([EFormStatus.DRAFT, EFormStatus.PENDING_REVIEW, EFormStatus.PENDING_MANAGER, EFormStatus.PENDING_GM])(
            'allows REQUESTER to cancel at %s',
            (status) => {
                expect(canCancelFlow({ kind: 'EFORM', status, role: 'REQUESTER' })).toBe(true);
            },
        );

        it.each([
            EFormStatus.AWAITING_SIGNED_UPLOAD,
            EFormStatus.PENDING_ICT,
            EFormStatus.AWAITING_CONFIRMATION,
            EFormStatus.CONFIRMED,
            EFormStatus.REJECTED,
            EFormStatus.CANCELLED,
        ])('denies REQUESTER cancel at %s', (status) => {
            expect(canCancelFlow({ kind: 'EFORM', status, role: 'REQUESTER' })).toBe(false);
        });

        it.each([
            EFormStatus.DRAFT,
            EFormStatus.AWAITING_SIGNED_UPLOAD,
            EFormStatus.PENDING_REVIEW,
            EFormStatus.PENDING_MANAGER,
            EFormStatus.PENDING_GM,
            EFormStatus.PENDING_ICT,
            EFormStatus.AWAITING_CONFIRMATION,
        ])('allows ICT to cancel non-terminal %s', (status) => {
            expect(canCancelFlow({ kind: 'EFORM', status, role: 'ICT' })).toBe(true);
        });

        it.each([EFormStatus.CONFIRMED, EFormStatus.REJECTED, EFormStatus.CANCELLED])(
            'denies ICT cancel at terminal %s',
            (status) => {
                expect(canCancelFlow({ kind: 'EFORM', status, role: 'ICT' })).toBe(false);
            },
        );
    });

    it('denies non-REQUESTER/ICT roles', () => {
        expect(canCancelFlow({ kind: 'HARDWARE', status: RequestStatus.SUBMITTED, role: 'APPROVER_CURRENT' })).toBe(false);
        expect(canCancelFlow({ kind: 'EFORM', status: EFormStatus.PENDING_REVIEW, role: 'OBSERVER' })).toBe(false);
    });
});
