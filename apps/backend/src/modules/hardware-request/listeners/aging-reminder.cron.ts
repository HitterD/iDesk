import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, In } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BusinessHoursService } from '../../sla-config/business-hours.service';
import { isWorkingDay } from '../../sla-config/business-hours.calc';
import { HardwareRequest } from '../domain/entities/hardware-request.entity';
import { RequestStatus } from '../domain/enums/request-status.enum';
import { HR_EVT } from '../domain/events/hardware-request.events';

const DAYS = 24 * 60 * 60 * 1000;

interface MissedScheduleRow {
    requestId: string;
    scheduleId: string;
    technicianId: string;
    scheduledAt: Date | string;
}

@Injectable()
export class AgingReminderCron {
    private readonly log = new Logger(AgingReminderCron.name);
    private readonly thresholdDays = 7;

    constructor(
        @InjectRepository(HardwareRequest) private readonly repo: Repository<HardwareRequest>,
        private readonly emitter: EventEmitter2,
        @Optional() private readonly dataSource?: DataSource,
        @Optional() private readonly businessHours?: BusinessHoursService,
    ) {}

    @Cron('0 7 * * *', { timeZone: 'Asia/Jakarta', name: 'hr-aging-reminder' })
    async runDaily(nowDate: Date = new Date()) {
        const nonTerminal = [
            RequestStatus.SUBMITTED, RequestStatus.UNDER_REVIEW,
            RequestStatus.APPROVED, RequestStatus.PROCUREMENT, RequestStatus.INSTALLATION,
        ];
        const rows = await this.repo.find({ where: { status: In(nonTerminal) } });
        const now = nowDate.getTime();
        for (const r of rows) {
            const days = Math.floor((now - new Date(r.updatedAt).getTime()) / DAYS);
            if (days < this.thresholdDays) continue;
            this.emitter.emit(HR_EVT.AGING_FLAGGED, {
                requestId: r.id, actorId: 'system', requesterId: r.requesterId,
                occurredAt: new Date(now), daysInStatus: days, status: r.status,
            });
        }
        const missedCount = await this.remindMissedSchedules(nowDate);
        this.log.log(`aging reminder scanned ${rows.length} requests, ${missedCount} missed schedules`);
    }

    async remindMissedSchedules(at: Date = new Date()): Promise<number> {
        if (!this.dataSource) return 0;
        if (this.businessHours) {
            const schedule = await this.businessHours.getSchedule();
            if (!isWorkingDay(at, schedule)) return 0;
        }
        const rows: MissedScheduleRow[] = await this.dataSource.query(
            `SELECT r."id" AS "requestId", s."id" AS "scheduleId", s."technicianId" AS "technicianId",
                    COALESCE(s."scheduledEnd", s."scheduledStart") AS "scheduledAt"
             FROM installation_schedules s
             JOIN hardware_requests r ON r."id" = s."requestId"
             WHERE r."status"::text = 'INSTALLATION'
               AND s."status"::text = 'CONFIRMED'
               AND COALESCE(s."scheduledEnd", s."scheduledStart") IS NOT NULL
               AND COALESCE(s."scheduledEnd", s."scheduledStart") < $1`,
            [at],
        );
        for (const row of rows) {
            this.emitter.emit(HR_EVT.SCHEDULE_MISSED, {
                requestId: row.requestId,
                scheduleId: row.scheduleId,
                technicianId: row.technicianId,
                scheduledAt: new Date(row.scheduledAt),
                actorId: 'system',
                occurredAt: at,
            });
        }
        return rows.length;
    }
}
