import { buildUserSearchClause, parseRoleList } from './user-list-search.util';
import { UserRole } from './enums/user-role.enum';

describe('buildUserSearchClause', () => {
    it('returns nothing for an empty or blank search', () => {
        expect(buildUserSearchClause(undefined)).toBeNull();
        expect(buildUserSearchClause('')).toBeNull();
        expect(buildUserSearchClause('   ')).toBeNull();
    });

    it('searches name and email for text, trimmed', () => {
        expect(buildUserSearchClause('  budi ')).toEqual({
            condition: '(user.fullName ILIKE :search OR user.email ILIKE :search)',
            params: { search: '%budi%' },
        });
    });

    it('treats text with digits and letters as name or email', () => {
        expect(buildUserSearchClause('budi2')?.params).toEqual({ search: '%budi2%' });
    });

    it('searches NIK by prefix for digits only, ignoring leading zeros', () => {
        const clause = buildUserSearchClause('00000024');
        expect(clause?.condition).toBe("LTRIM(user.employeeId, '0') LIKE :nikPrefix");
        expect(clause?.params).toEqual({ nikPrefix: '24%', nikExact: '24' });
        expect(clause?.nikRankExpression).toContain(':nikExact');
    });

    it('finds the same NIK with or without the zero padding', () => {
        expect(buildUserSearchClause('24')?.params).toEqual(buildUserSearchClause('00000024')?.params);
    });

    it('does not match every NIK when only zeros are typed', () => {
        expect(buildUserSearchClause('000')).toEqual({
            condition: 'user.employeeId LIKE :nikRaw',
            params: { nikRaw: '000%' },
        });
    });
});

describe('parseRoleList', () => {
    it('keeps known roles and drops unknown ones', () => {
        expect(parseRoleList(`${UserRole.AGENT}, ${UserRole.AGENT_ORACLE},NOPE`)).toEqual([
            UserRole.AGENT,
            UserRole.AGENT_ORACLE,
        ]);
    });

    it('returns an empty list when absent', () => {
        expect(parseRoleList(undefined)).toEqual([]);
        expect(parseRoleList('')).toEqual([]);
    });
});
