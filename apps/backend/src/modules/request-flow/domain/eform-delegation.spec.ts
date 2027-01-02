import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../users/enums/user-role.enum';
import {
    canDelegateEform,
    DELEGATION_MESSAGES,
    EFORM_DELEGATION_ROLES,
    resolveTargetRequester,
} from './eform-delegation';

const TARGET_ID = '22222222-3333-4444-8555-666666666666';
const ACTOR_ID = '11111111-2222-4333-8444-555555555555';

const UNAUTHORIZED_ROLES: UserRole[] = [
    UserRole.USER,
    UserRole.AGENT,
    UserRole.AGENT_ADMIN,
    UserRole.AGENT_ORACLE,
    UserRole.AGENT_MOBILE_DEV,
    UserRole.MANAGER,
];

describe('eform-delegation', () => {
    it('allows only ADMIN and AGENT_OPERATIONAL_SUPPORT', () => {
        expect(EFORM_DELEGATION_ROLES).toEqual([UserRole.ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT]);
        expect(canDelegateEform(UserRole.ADMIN)).toBe(true);
        expect(canDelegateEform(UserRole.AGENT_OPERATIONAL_SUPPORT)).toBe(true);
        for (const role of UNAUTHORIZED_ROLES) {
            expect(canDelegateEform(role)).toBe(false);
        }
    });

    it('returns non-delegated when requesterId is omitted or equals actor.userId', async () => {
        const userRepo = { findOne: jest.fn() };
        const actor = { userId: ACTOR_ID, role: UserRole.USER };

        await expect(resolveTargetRequester(actor, undefined, userRepo as never)).resolves.toEqual({ isDelegated: false, requesterId: ACTOR_ID });
        await expect(resolveTargetRequester(actor, '', userRepo as never)).resolves.toEqual({ isDelegated: false, requesterId: ACTOR_ID });
        await expect(resolveTargetRequester(actor, ACTOR_ID, userRepo as never)).resolves.toEqual({ isDelegated: false, requesterId: ACTOR_ID });
        expect(userRepo.findOne).not.toHaveBeenCalled();
    });

    it.each(UNAUTHORIZED_ROLES)('rejects %s with ForbiddenException before querying users or checking UUID', async (role) => {
        const userRepo = { findOne: jest.fn() };
        const actor = { userId: ACTOR_ID, role };

        await expect(resolveTargetRequester(actor, TARGET_ID, userRepo as never)).rejects.toThrow(
            new ForbiddenException(DELEGATION_MESSAGES.forbidden),
        );
        await expect(resolveTargetRequester(actor, 'not-a-uuid', userRepo as never)).rejects.toThrow(ForbiddenException);
        expect(userRepo.findOne).not.toHaveBeenCalled();
    });

    it('rejects malformed UUID for allowed roles', async () => {
        const userRepo = { findOne: jest.fn() };
        const actor = { userId: ACTOR_ID, role: UserRole.ADMIN };

        await expect(resolveTargetRequester(actor, 'bad-id', userRepo as never)).rejects.toThrow(
            new BadRequestException(DELEGATION_MESSAGES.invalidRequester),
        );
        expect(userRepo.findOne).not.toHaveBeenCalled();
    });

    it('rejects missing or inactive target requester for allowed roles', async () => {
        const userRepo = { findOne: jest.fn(async () => null) };
        const actor = { userId: ACTOR_ID, role: UserRole.AGENT_OPERATIONAL_SUPPORT };

        await expect(resolveTargetRequester(actor, TARGET_ID, userRepo as never)).rejects.toThrow(
            new BadRequestException(DELEGATION_MESSAGES.inactiveRequester),
        );
        expect(userRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: TARGET_ID, isActive: true },
        }));
    });

    it('resolves an active target requester across sites for ADMIN and AGENT_OPERATIONAL_SUPPORT', async () => {
        const target = {
            id: TARGET_ID,
            fullName: 'Rina Kirana',
            email: 'rina@example.test',
            role: UserRole.USER,
            isActive: true,
            siteId: 'site-bdg',
            departmentId: 'dept-sales',
            jobTitle: 'Manager Penjualan',
            employeeId: '99999',
            eformSignerMode: 'AUTO',
            department: { name: 'Penjualan' },
            site: { code: 'BDG', name: 'Bandung' },
        };
        const userRepo = { findOne: jest.fn(async () => target) };

        for (const role of [UserRole.ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT]) {
            const res = await resolveTargetRequester({ userId: ACTOR_ID, role }, TARGET_ID, userRepo as never);
            expect(res).toEqual({ isDelegated: true, requesterId: TARGET_ID, requester: target });
        }
    });
});
