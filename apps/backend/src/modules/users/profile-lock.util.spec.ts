import { findLockedProfileChanges } from './profile-lock.util';

describe('findLockedProfileChanges', () => {
    const hrisUser = { employeeId: '00000024', fullName: 'Ani', jobTitle: 'Staff', departmentId: 'dept-1' };

    it('allows any change on an account without a NIK', () => {
        expect(findLockedProfileChanges({ employeeId: null, fullName: 'Ani' }, { fullName: 'Ani Baru', departmentId: 'dept-2' })).toEqual([]);
    });

    it('allows a phone-only update on an HRIS account', () => {
        expect(findLockedProfileChanges(hrisUser, { phoneNumber: '+62 812' })).toEqual([]);
    });

    it('allows resending the current values unchanged', () => {
        expect(findLockedProfileChanges(hrisUser, { fullName: ' Ani ', jobTitle: 'Staff', departmentId: 'dept-1' })).toEqual([]);
    });

    it('reports every locked field the update would change on an HRIS account', () => {
        expect(findLockedProfileChanges(hrisUser, { fullName: 'Ani B', jobTitle: 'Manager', departmentId: 'dept-2' }))
            .toEqual(['fullName', 'jobTitle', 'departmentId']);
    });

    it('treats clearing a locked field as a change', () => {
        expect(findLockedProfileChanges(hrisUser, { departmentId: null })).toEqual(['departmentId']);
    });
});
