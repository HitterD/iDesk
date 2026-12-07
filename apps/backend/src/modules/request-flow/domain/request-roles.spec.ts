import { UserRole } from '../../users/enums/user-role.enum';
import { ForbiddenException } from '@nestjs/common';
import { assertLocalIct, REQUEST_DOCUMENT_VIEWER_ROLES, REQUEST_PROCESSOR_ROLES } from './request-roles';

describe('request roles', () => {
    it('processors are ADMIN, AGENT_ADMIN, AGENT_OPERATIONAL_SUPPORT and AGENT', () => {
        expect([...REQUEST_PROCESSOR_ROLES].sort()).toEqual(
            [UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT].sort(),
        );
    });

    it('document viewers add only MANAGER; other agents are excluded', () => {
        expect(REQUEST_DOCUMENT_VIEWER_ROLES).toEqual([...REQUEST_PROCESSOR_ROLES, UserRole.MANAGER]);
        expect(REQUEST_DOCUMENT_VIEWER_ROLES).not.toContain(UserRole.AGENT_ORACLE);
        expect(REQUEST_DOCUMENT_VIEWER_ROLES).not.toContain(UserRole.USER);
    });

    describe('assertLocalIct', () => {
        it.each(REQUEST_PROCESSOR_ROLES)('allows %s at the request site (same set as the install stage)', (role) => {
            expect(() => assertLocalIct({ role, siteId: 's1' }, 's1', 's1')).not.toThrow();
        });

        it.each([...REQUEST_PROCESSOR_ROLES, UserRole.USER, UserRole.MANAGER])('rejects %s at another site or without site', (role) => {
            expect(() => assertLocalIct({ role, siteId: 's2' }, 's1', 's1')).toThrow(ForbiddenException);
            expect(() => assertLocalIct({ role, siteId: null }, 's1', 's1')).toThrow(ForbiddenException);
        });

        it.each([UserRole.USER, UserRole.MANAGER, UserRole.AGENT_ORACLE])('rejects non-ICT %s even at the same site', (role) => {
            expect(() => assertLocalIct({ role, siteId: 's1' }, 's1', 's1')).toThrow(ForbiddenException);
        });
    });
});
