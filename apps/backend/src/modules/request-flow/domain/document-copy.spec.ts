import { UserRole } from '../../users/enums/user-role.enum';
import { copyForViewer } from './document-copy';
import { hasSecret, PASSWORD_KEPT_TEXT, PASSWORD_MASK, passwordText } from './final-access-text';

const FULL_ROLES = [UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT];

describe('copyForViewer', () => {
    it.each(Object.values(UserRole))('%s of the request site: only ICT reads the password', (role) => {
        expect(copyForViewer({ userId: 'x', role, siteId: 'site-1' }, 'req-1', 'site-1')).toBe(FULL_ROLES.includes(role) ? 'FULL' : 'MASKED');
    });

    it.each(Object.values(UserRole))('%s who filed the request reads their own password', (role) => {
        expect(copyForViewer({ userId: 'req-1', role, siteId: 'site-2' }, 'req-1', 'site-1')).toBe('FULL');
    });

    it('ICT of another site, or without a site, gets the masked copy even as approver; ADMIN crosses sites', () => {
        expect(copyForViewer({ userId: 'gm-1', role: UserRole.AGENT, siteId: 'site-2' }, 'req-1', 'site-1')).toBe('MASKED');
        expect(copyForViewer({ userId: 'x', role: UserRole.AGENT_ADMIN, siteId: null }, 'req-1', 'site-1')).toBe('MASKED');
        expect(copyForViewer({ userId: 'x', role: UserRole.AGENT, siteId: 'site-1' }, 'req-1', null)).toBe('MASKED');
        expect(copyForViewer({ userId: 'x', role: UserRole.ADMIN, siteId: 'site-2' }, 'req-1', 'site-1')).toBe('FULL');
    });
});

describe('passwordText', () => {
    const access = { server: '203.0.113.24', username: 'uji.vpn', password: 'Fiktif#1', passwordKept: false };

    it('prints the password only in the full copy', () => {
        expect(passwordText(access, 'FULL')).toBe('Fiktif#1');
        expect(passwordText(access, 'MASKED')).toBe(PASSWORD_MASK);
    });

    it('passwordKept decides the wording, not an empty password', () => {
        // A password stored earlier may still be there: the wording wins and nothing secret is printed.
        const kept = { ...access, passwordKept: true };
        expect(passwordText(kept, 'FULL')).toBe(PASSWORD_KEPT_TEXT);
        expect(passwordText(kept, 'MASKED')).toBe(PASSWORD_KEPT_TEXT);
        expect(hasSecret(kept)).toBe(false);
        expect(passwordText({ ...access, password: '' }, 'FULL')).toBe('');
        expect(hasSecret(access)).toBe(true);
        expect(hasSecret(null)).toBe(false);
    });
});
