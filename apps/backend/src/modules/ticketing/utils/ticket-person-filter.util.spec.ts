import { applyPersonFilters, toAssignedToIds, toRequesterIds } from './ticket-person-filter.util';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const makeQb = () => ({ andWhere: jest.fn() }) as any;

describe('ticket-person-filter', () => {
    it('normalizes comma-separated, repeated, duplicate and invalid ids', () => {
        expect(toRequesterIds(`${A}, ${B},${A},bukan-uuid`)).toEqual([A, B]);
        expect(toRequesterIds([A, `${B},`])).toEqual([A, B]);
        expect(toRequesterIds('')).toBeUndefined();
        expect(toRequesterIds('x')).toBeUndefined();
    });

    it('keeps the unassigned value for PIC only', () => {
        expect(toAssignedToIds(`unassigned,${A}`)).toEqual(['unassigned', A]);
        expect(toRequesterIds('unassigned')).toBeUndefined();
    });

    it('filters requesters with IN', () => {
        const qb = makeQb();
        applyPersonFilters(qb, { requesterIds: [A, B] });
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.userId IN (:...requesterIds)', { requesterIds: [A, B] });
    });

    it('filters PIC ids only', () => {
        const qb = makeQb();
        applyPersonFilters(qb, { assignedToIds: [A] });
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.assignedToId IN (:...assignedToIds)', { assignedToIds: [A] });
    });

    it('filters unassigned only', () => {
        const qb = makeQb();
        applyPersonFilters(qb, { assignedToIds: ['unassigned'] });
        expect(qb.andWhere).toHaveBeenCalledWith('ticket.assignedToId IS NULL');
    });

    it('combines unassigned with PIC ids using OR', () => {
        const qb = makeQb();
        applyPersonFilters(qb, { assignedToIds: ['unassigned', A] });
        expect(qb.andWhere).toHaveBeenCalledWith(
            '(ticket.assignedToId IN (:...assignedToIds) OR ticket.assignedToId IS NULL)',
            { assignedToIds: [A] },
        );
    });

    it('does nothing without filters', () => {
        const qb = makeQb();
        applyPersonFilters(qb, {});
        expect(qb.andWhere).not.toHaveBeenCalled();
    });
});
