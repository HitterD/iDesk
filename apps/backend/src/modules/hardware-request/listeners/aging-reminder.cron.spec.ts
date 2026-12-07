import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BusinessHoursService } from '../../sla-config/business-hours.service';
import { AgingReminderCron } from './aging-reminder.cron';
import { HardwareRequest } from '../domain/entities/hardware-request.entity';

const WORK_SCHEDULE = { workDays: [1, 2, 3, 4, 5], startTime: 480, endTime: 1020, timezone: 'Asia/Jakarta', holidays: ['2026-12-25'] };

describe('AgingReminderCron', () => {
    let cron: AgingReminderCron;
    const repo = { find: jest.fn() };
    const emitter = { emit: jest.fn() };
    const dataSource = { query: jest.fn() };
    const businessHours = { getSchedule: jest.fn(async () => WORK_SCHEDULE) };

    beforeEach(async () => {
        const mod = await Test.createTestingModule({
            providers: [
                AgingReminderCron,
                { provide: getRepositoryToken(HardwareRequest), useValue: repo },
                { provide: EventEmitter2, useValue: emitter },
                { provide: DataSource, useValue: dataSource },
                { provide: BusinessHoursService, useValue: businessHours },
            ],
        }).compile();
        cron = mod.get(AgingReminderCron);
        jest.clearAllMocks();
        dataSource.query.mockResolvedValue([]);
    });

    it('emits AGING_FLAGGED for requests stuck > 7 days in non-terminal', async () => {
        const now = new Date('2026-11-26T00:00:00Z');
        const oldDate = new Date(now.getTime() - 8 * 24 * 3600 * 1000);
        repo.find.mockResolvedValue([{ id: 'r1', status: 'UNDER_REVIEW', updatedAt: oldDate, requesterId: 'u1' }]);
        await cron.runDaily(now); // Thursday morning WIB
        expect(emitter.emit).toHaveBeenCalledWith('hardware-request.aging.flagged', expect.objectContaining({
            requestId: 'r1', daysInStatus: 8, status: 'UNDER_REVIEW',
        }));
    });

    it('ignores terminal statuses', async () => {
        repo.find.mockResolvedValue([]);
        await cron.runDaily(new Date('2026-11-26T00:00:00Z'));
        expect(emitter.emit).not.toHaveBeenCalled();
    });

    it('emits SCHEDULE_MISSED on working days for past CONFIRMED schedules not yet started (#7)', async () => {
        repo.find.mockResolvedValue([]);
        const missedAt = new Date('2026-11-25T05:00:00Z');
        dataSource.query.mockResolvedValue([{ requestId: 'r-missed', scheduleId: 's-1', technicianId: 'tech-1', scheduledAt: missedAt }]);

        await cron.runDaily(new Date('2026-11-26T00:00:00Z')); // Thursday 07:00 WIB

        expect(emitter.emit).toHaveBeenCalledWith('hardware-request.schedule.missed', expect.objectContaining({
            requestId: 'r-missed', scheduleId: 's-1', technicianId: 'tech-1', scheduledAt: missedAt,
        }));
        expect(String(dataSource.query.mock.calls[0][0])).toContain(`r."status"::text = 'INSTALLATION'`);
        expect(String(dataSource.query.mock.calls[0][0])).toContain(`s."status"::text = 'CONFIRMED'`);
    });

    it('skips missed-schedule notifications on weekends and configured holidays (#7)', async () => {
        repo.find.mockResolvedValue([]);
        dataSource.query.mockResolvedValue([{ requestId: 'r-missed', scheduleId: 's-1', technicianId: 'tech-1', scheduledAt: new Date('2026-11-25T05:00:00Z') }]);

        await cron.runDaily(new Date('2026-11-28T00:00:00Z')); // Saturday WIB
        await cron.runDaily(new Date('2026-12-25T00:00:00Z')); // Christmas holiday WIB

        expect(dataSource.query).not.toHaveBeenCalled();
        expect(emitter.emit).not.toHaveBeenCalled();
    });
});
