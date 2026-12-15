import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SlaClockInfo } from '@/lib/slaCountdown';
import { PriorityHoverTip, PRIORITY_GUIDELINES } from '../PriorityHoverTip';

let mockClock: SlaClockInfo | null = null;

vi.mock('@/lib/slaCountdown', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/slaCountdown')>(),
    useSlaClock: () => mockClock,
}));

// Render TooltipContent inline so tooltip body is directly assertable in unit tests.
vi.mock('@/components/ui/tooltip', () => ({
    TooltipProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    TooltipContent: ({ children }: { children: React.ReactNode }) => <div role="tooltip">{children}</div>,
}));

describe('PriorityHoverTip', () => {
    beforeEach(() => {
        mockClock = null;
    });

    it('contains no hardcoded slaDefault durations on PRIORITY_GUIDELINES', () => {
        for (const key of Object.keys(PRIORITY_GUIDELINES)) {
            expect('slaDefault' in PRIORITY_GUIDELINES[key]).toBe(false);
        }
    });

    it('renders resolution and response duration chips dynamically from SLA config', () => {
        mockClock = {
            schedule: {
                workDays: [1, 2, 3, 4, 5],
                startTime: 480,
                endTime: 1020,
                timezone: 'Asia/Jakarta',
                holidays: [],
            },
            businessHoursOnly: { LOW: true, MEDIUM: true, HIGH: true, CRITICAL: true },
            targets: {
                LOW: { resolutionTimeMinutes: 5400, responseTimeMinutes: 1080, businessHoursOnly: true },
                CRITICAL: { resolutionTimeMinutes: 2160, responseTimeMinutes: 240, businessHoursOnly: true },
            },
        };

        const { rerender } = render(
            <PriorityHoverTip priority="LOW">
                <button type="button">Low</button>
            </PriorityHoverTip>,
        );
        expect(screen.getByText('SLA 10 hari kerja')).toBeInTheDocument();
        expect(screen.getByText('Respon 2 hari kerja')).toBeInTheDocument();
        expect(screen.getByText(/Sen–Jum 08\.00–17\.00 WIB/)).toBeInTheDocument();

        rerender(
            <PriorityHoverTip priority="CRITICAL">
                <button type="button">Blocker</button>
            </PriorityHoverTip>,
        );
        expect(screen.getByText('SLA 4 hari kerja')).toBeInTheDocument();
        expect(screen.getByText('Respon 4 jam kerja')).toBeInTheDocument();
    });
});
