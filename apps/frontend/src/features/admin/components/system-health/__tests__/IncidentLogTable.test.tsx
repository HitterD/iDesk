import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IncidentLogTable } from '../IncidentLogTable';
import { EndToEndTrace } from '../serviceMapTypes';

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    },
}));

const mockErrorTraces: EndToEndTrace[] = [
    {
        traceId: 'trace-err-500',
        operationId: 'op500',
        operationName: 'POST /api/v1/tickets/forward',
        httpMethod: 'POST',
        endpoint: 'https://idesk.santos.co.id/api/v1/tickets/forward',
        totalDurationMs: 1460,
        statusCode: 500,
        statusText: '500 INTERNAL SERVER ERROR',
        timestamp: 'Sep 03 22:45:12.363',
        clientInfo: {
            app: 'idesk-web-client',
            browser: 'Chrome 128.0',
            os: 'Windows 11',
            country: 'Indonesia',
            ip: '192.168.10.45',
        },
        spanCount: 24,
        errorCount: 1,
        activeNodes: ['idesk-web-client', 'api-gateway', 'ticketing-engine', 'postgresql-primary'],
        connections: [],
        nodeMetrics: {},
        events: [],
        exception: {
            type: 'QueryFailedError: LockTimeoutException',
            eventTime: '9/3/2026, 10:45:13 PM',
            localTime: '22:45:13',
            message: 'could not obtain lock on row in relation tickets after 1000ms',
            failedMethod: 'TicketForwardService.autoAssignAgent',
            customProperties: {},
            callStack: 'QueryFailedError: lock timeout at PostgresQueryRunner',
        },
    },
];

describe('IncidentLogTable', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
    });

    it('renders header, incident count, and root cause analysis from live error traces', () => {
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={mockErrorTraces}
                onSelectTrace={vi.fn()}
            />
        );

        expect(screen.getByText(/Incident & Error Diagnostic Logs/i)).toBeInTheDocument();
        expect(screen.getAllByText(/Tersimpan/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/QueryFailedError: LockTimeoutException/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Penyebab Masalah \(Root Cause\)/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Langkah Perbaikan \(Remediation\)/i).length).toBeGreaterThan(0);
    });

    it('filters log items when clicking date filter buttons (Hari Ini vs Kemarin)', () => {
        const now = new Date();
        const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
        const base = { relativeTime: '', severity: 'critical', service: 'svc', message: 'm', rootCause: 'r', remediation: 'x', resolved: false };
        localStorage.setItem('idesk_system_health_incident_logs', JSON.stringify([
            { ...base, id: 'real-today', timestamp: '10:00:00', isoDate: now.toISOString(), errorType: 'TodayError' },
            { ...base, id: 'real-yesterday', timestamp: '10:00:00', isoDate: yesterday.toISOString(), errorType: 'YesterdayError' },
        ]));
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={[]}
                onSelectTrace={vi.fn()}
            />
        );

        expect(screen.getByText(/TodayError/i)).toBeInTheDocument();
        expect(screen.getByText(/YesterdayError/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /^Hari Ini/i }));
        expect(screen.getByText(/TodayError/i)).toBeInTheDocument();
        expect(screen.queryByText(/YesterdayError/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /^Kemarin/i }));
        expect(screen.getByText(/YesterdayError/i)).toBeInTheDocument();
        expect(screen.queryByText(/TodayError/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /^Semua Tanggal/i }));
        expect(screen.getByText(/TodayError/i)).toBeInTheDocument();
        expect(screen.getByText(/YesterdayError/i)).toBeInTheDocument();
    });

    it('filters log items when searching by keyword', () => {
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={mockErrorTraces}
                onSelectTrace={vi.fn()}
            />
        );

        const searchInput = screen.getByPlaceholderText(/Cari service, error, atau Trace ID/i);
        fireEvent.change(searchInput, { target: { value: 'nonexistent-query' } });

        expect(screen.queryByText(/QueryFailedError: LockTimeoutException/i)).not.toBeInTheDocument();
        expect(screen.getByText(/Tidak ada log insiden yang cocok/i)).toBeInTheDocument();
    });

    it('calls onSelectTrace when clicking Investigate in Map button', () => {
        const onSelectTraceMock = vi.fn();
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={mockErrorTraces}
                onSelectTrace={onSelectTraceMock}
            />
        );

        const investigateButtons = screen.getAllByRole('button', { name: /Investigate in Map/i });
        expect(investigateButtons.length).toBeGreaterThan(0);
        fireEvent.click(investigateButtons[0]);

        expect(onSelectTraceMock).toHaveBeenCalled();
    });

    it('shows an empty state and seeds no demo incidents', () => {
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={[]}
                onSelectTrace={vi.fn()}
            />
        );

        expect(screen.getByText('Belum ada insiden')).toBeInTheDocument();
        expect(screen.queryByText(/PostgreSQLConnectionPoolExhausted/i)).not.toBeInTheDocument();
        expect(localStorage.getItem('idesk_system_health_incident_logs')).toBe('[]');
    });

    it('drops demo incidents seeded by earlier builds', () => {
        localStorage.setItem('idesk_system_health_incident_logs', JSON.stringify([
            { id: 'inc-today-01', timestamp: '09:15:30', isoDate: new Date().toISOString(), relativeTime: '', severity: 'critical', service: 'ticketing-engine', errorType: 'SeededError', message: 'm', rootCause: 'r', remediation: 'x' },
        ]));
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={[]}
                onSelectTrace={vi.fn()}
            />
        );

        expect(screen.queryByText(/SeededError/i)).not.toBeInTheDocument();
        expect(screen.getByText('Belum ada insiden')).toBeInTheDocument();
    });

    it('clears all logs', () => {
        localStorage.setItem('idesk_system_health_incident_logs', JSON.stringify([
            { id: 'real-1', timestamp: '10:00:00', isoDate: new Date().toISOString(), relativeTime: '', severity: 'critical', service: 'svc', errorType: 'RealError', message: 'm', rootCause: 'r', remediation: 'x' },
        ]));
        render(
            <IncidentLogTable
                incidents={[]}
                errorTraces={[]}
                onSelectTrace={vi.fn()}
            />
        );

        expect(screen.getByText(/RealError/i)).toBeInTheDocument();
        fireEvent.click(screen.getByTitle('Bersihkan seluruh log'));
        expect(screen.queryByText(/RealError/i)).not.toBeInTheDocument();
        expect(screen.getByText('Belum ada insiden')).toBeInTheDocument();
    });
});
