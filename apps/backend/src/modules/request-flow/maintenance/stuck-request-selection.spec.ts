import { isStuck, selectStuck, toCsv, StuckCandidate, RECONCILE_REASON } from './stuck-request-selection';

const row = (over: Partial<StuckCandidate>): StuckCandidate => ({
    kind: 'EFORM', flowId: 'f', requestId: 'r', ticketNumber: 'T-1', requestStatus: 'PENDING_MANAGER', ticketStatus: 'CLOSED',
    createdAt: new Date('2026-10-30T00:00:00Z'), requester: 'Budi', ...over,
});

describe('stuck request selection', () => {
    it('flags a running request whose ticket is CLOSED or CANCELLED', () => {
        expect(isStuck('EFORM', 'PENDING_ICT', 'CLOSED')).toBe(true);
        expect(isStuck('HARDWARE', 'INSTALLATION', 'CANCELLED')).toBe(true);
        expect(isStuck('HARDWARE', 'SUBMITTED', 'CLOSED')).toBe(true);
    });

    it('ignores requests on an open ticket', () => {
        expect(isStuck('EFORM', 'PENDING_MANAGER', 'IN_PROGRESS')).toBe(false);
        expect(isStuck('HARDWARE', 'INSTALLATION', 'RESOLVED')).toBe(false);
    });

    it('ignores finished requests and the normal auto-close of a confirmation step (idempotent)', () => {
        expect(isStuck('HARDWARE', 'CANCELLED', 'CLOSED')).toBe(false);
        expect(isStuck('HARDWARE', 'COMPLETED', 'CLOSED')).toBe(false);
        expect(isStuck('HARDWARE', 'AWAITING_USER_CONFIRMATION', 'CLOSED')).toBe(false);
        expect(isStuck('EFORM', 'AWAITING_CONFIRMATION', 'CLOSED')).toBe(false);
        expect(isStuck('EFORM', 'CANCELLED', 'CLOSED')).toBe(false);
    });

    it('does not apply hardware statuses to e-forms or the reverse', () => {
        expect(isStuck('EFORM', 'INSTALLATION', 'CLOSED')).toBe(false);
        expect(isStuck('HARDWARE', 'PENDING_MANAGER', 'CLOSED')).toBe(false);
    });

    it('keeps only stuck rows, oldest first', () => {
        const rows = [
            row({ ticketNumber: 'B', createdAt: new Date('2026-11-02') }),
            row({ ticketNumber: 'X', ticketStatus: 'IN_PROGRESS' }),
            row({ ticketNumber: 'A', createdAt: new Date('2026-10-01') }),
        ];
        expect(selectStuck(rows).map((r) => r.ticketNumber)).toEqual(['A', 'B']);
    });

    it('writes CSV with quoting', () => {
        const csv = toCsv([row({ requester: 'Doe, John' })]);
        expect(csv.split('\n')[0]).toBe('nomor_tiket,jenis,status_request,status_tiket,tanggal_dibuat,pemohon');
        expect(csv).toContain('"Doe, John"');
    });

    it('uses the agreed reason', () => {
        expect(RECONCILE_REASON).toBe('Dibatalkan otomatis: tiket sudah ditutup sebelum alur selesai (rekonsiliasi 2026-12-05)');
    });
});
