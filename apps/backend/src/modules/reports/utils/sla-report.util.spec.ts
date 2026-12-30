import { TicketCancelReasonCode } from '../../ticketing/ticket-cancel.constants';
import {
    describeTicketSlaStatus,
    extractMonthlyPdfExceptions,
    formatTicketKeterangan,
    formatVendorPauseHours,
    summarizePrioritySla,
    type TicketReportInput,
} from './sla-report.util';

const SCHEDULE = {
    workDays: [1, 2, 3, 4, 5],
    startTime: 480,
    endTime: 1020,
    timezone: 'Asia/Jakarta',
    holidays: [],
};

const wib = (iso: string) => new Date(`${iso}+07:00`);

const baseTicket = (overrides: Partial<TicketReportInput> = {}): TicketReportInput => ({
    id: 't-1',
    ticketNumber: 'TKT-001',
    title: 'VPN tidak bisa connect',
    status: 'RESOLVED',
    priority: 'MEDIUM',
    createdAt: wib('2026-10-01T08:00:00'),
    resolvedAt: wib('2026-10-01T14:00:00'),
    slaTarget: wib('2026-10-02T17:00:00'),
    firstResponseAt: wib('2026-10-01T09:00:00'),
    firstResponseTarget: wib('2026-10-02T17:00:00'),
    resolutionNote: 'Profil VPN direset dan terhubung kembali.',
    user: { fullName: 'Sari Dewi' },
    assignedTo: { fullName: 'Budi Santoso' },
    ...overrides,
});

describe('sla-report.util', () => {
    const asOf = wib('2026-10-05T12:00:00');

    describe('describeTicketSlaStatus', () => {
        it('labels compliant, breached (+working hours), running (remaining), and excluded tickets correctly', () => {
            expect(describeTicketSlaStatus(baseTicket(), { asOf, schedule: SCHEDULE }))
                .toEqual({ label: 'Memenuhi SLA', tone: 'met' });

            // Resolved 3 working hours past target (target 14:00 WIB, resolved 17:00 WIB on same Thu)
            expect(describeTicketSlaStatus(baseTicket({
                slaTarget: wib('2026-10-01T14:00:00'),
                resolvedAt: wib('2026-10-01T17:00:00'),
            }), { asOf, schedule: SCHEDULE })).toEqual({
                label: 'Melewati SLA (+3 jam kerja)',
                tone: 'breached',
            });

            // Running active ticket with remaining working hours
            expect(describeTicketSlaStatus(baseTicket({
                status: 'IN_PROGRESS',
                resolvedAt: null,
                slaTarget: wib('2026-10-05T16:00:00'),
            }), { asOf, schedule: SCHEDULE })).toEqual({
                label: 'Berjalan (sisa 4 jam kerja)',
                tone: 'running',
            });

            // Active ticket already past slaTarget counts as breached
            expect(describeTicketSlaStatus(baseTicket({
                status: 'IN_PROGRESS',
                resolvedAt: null,
                slaTarget: wib('2026-10-05T10:00:00'),
            }), { asOf, schedule: SCHEDULE })).toEqual({
                label: 'Melewati SLA (+2 jam kerja)',
                tone: 'breached',
            });

            // Cancelled & Non-SLA hardware/e-form are never evaluated
            expect(describeTicketSlaStatus(baseTicket({ status: 'CANCELLED' }), { asOf, schedule: SCHEDULE }))
                .toEqual({ label: 'Tidak dinilai', tone: 'excluded' });
            expect(describeTicketSlaStatus(baseTicket({ ticketType: 'HARDWARE_REQUEST' }), { asOf, schedule: SCHEDULE }))
                .toEqual({ label: 'Tidak dinilai', tone: 'excluded' });
        });
    });

    describe('formatTicketKeterangan', () => {
        it('formats RESOLVED note, legacy null fallback, WAITING_VENDOR, CANCELLED, and CRITICAL justification prefix', () => {
            expect(formatTicketKeterangan(baseTicket())).toBe('Profil VPN direset dan terhubung kembali.');
            expect(formatTicketKeterangan(baseTicket({ resolutionNote: null }))).toBe('(tidak ada catatan)');
            // ICT's note to the requester of an e-form is not for the managers who read the report.
            expect(formatTicketKeterangan(baseTicket({ ticketType: 'EFORM_REQUEST' }))).toBe('Akses diberikan (catatan ada di tiket)');

            expect(formatTicketKeterangan(baseTicket({
                status: 'WAITING_VENDOR',
                vendorNote: 'Menunggu spare part PSU',
                waitingVendorAt: wib('2026-10-02T10:15:00'),
            }))).toContain('Vendor: Menunggu spare part PSU · sejak 02 Oct 2026 10:15:00 WIB');

            expect(formatTicketKeterangan(baseTicket({
                status: 'CANCELLED',
                cancelReasonCode: TicketCancelReasonCode.DUPLICATE,
                cancelReason: 'Duplikat #TKT-009',
                updatedAt: wib('2026-10-02T11:00:00'),
            }), { name: 'Andi Admin', at: wib('2026-10-02T11:00:00') }))
                .toBe('CANCELLED: Duplikat tiket lain: Duplikat #TKT-009 · oleh Andi Admin · 02 Oct 2026 11:00:00 WIB');

            expect(formatTicketKeterangan(baseTicket({
                priority: 'CRITICAL',
                criticalReason: 'Server produksi utama down',
            }))).toBe('Justifikasi: Server produksi utama down. Profil VPN direset dan terhubung kembali.');
        });
    });

    describe('formatVendorPauseHours & summarizePrioritySla', () => {
        it('formats vendor pause hours and summarizes per priority excluding cancelled and hardware tickets', () => {
            expect(formatVendorPauseHours(0)).toBe('—');
            expect(formatVendorPauseHours(150)).toBe('2,5 jam kerja');

            const tickets: TicketReportInput[] = [
                baseTicket({ id: '1', priority: 'CRITICAL', criticalReason: 'Down', status: 'RESOLVED', resolvedAt: wib('2026-10-01T14:00:00'), slaTarget: wib('2026-10-02T17:00:00') }),
                baseTicket({ id: '2', priority: 'CRITICAL', criticalReason: 'Down', status: 'IN_PROGRESS', resolvedAt: null, slaTarget: wib('2026-10-02T10:00:00') }),
                baseTicket({ id: '3', priority: 'HIGH', status: 'CANCELLED', resolvedAt: null }),
                baseTicket({ id: '4', priority: 'MEDIUM', status: 'RESOLVED', ticketType: 'HARDWARE_REQUEST' }),
            ];

            const summary = summarizePrioritySla(tickets, { asOf });
            const blocker = summary.rows.find((r) => r.priority === 'CRITICAL')!;
            expect(blocker.evaluated).toBe(2);
            expect(blocker.met).toBe(1);
            expect(blocker.breached).toBe(1);
            expect(blocker.complianceRate).toBe(50);

            expect(summary.totals.evaluated).toBe(2);
            expect(summary.totals.complianceRate).toBe(50);

            const exceptions = extractMonthlyPdfExceptions(tickets, { asOf, schedule: SCHEDULE });
            expect(exceptions.breached).toHaveLength(1);
            expect(exceptions.cancelled).toHaveLength(1);
        });
    });
});
