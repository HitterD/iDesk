import { BusinessSchedule } from './business-hours.calc';
import { SlaConfig } from '../ticketing/entities/sla-config.entity';

export interface SlaTargetMinutes {
    resolutionTimeMinutes: number;
    responseTimeMinutes: number;
}

/** What a client needs to run SLA countdowns and priority hints locally. */
export interface SlaClockInfo {
    schedule: BusinessSchedule;
    businessHoursOnly: Record<string, boolean>;
    targets?: Record<string, SlaTargetMinutes>;
}

export function buildSlaClockInfo(
    schedule: BusinessSchedule,
    configs: Pick<SlaConfig, 'priority' | 'businessHoursOnly' | 'resolutionTimeMinutes' | 'responseTimeMinutes'>[],
): SlaClockInfo {
    return {
        schedule,
        businessHoursOnly: Object.fromEntries(configs.map(c => [c.priority, c.businessHoursOnly !== false])),
        targets: Object.fromEntries(
            configs.map(c => [
                c.priority,
                {
                    resolutionTimeMinutes: c.resolutionTimeMinutes,
                    responseTimeMinutes: c.responseTimeMinutes,
                },
            ]),
        ),
    };
}
