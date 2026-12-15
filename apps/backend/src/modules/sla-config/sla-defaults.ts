import { TicketPriority } from '../ticketing/entities/ticket.entity';

/** 1 HK (hari kerja) = 9 jam kerja (08:00 - 17:00). */
export const WORK_MINUTES_PER_DAY = 540;

/** Shared cache key for `sla_configs` rows read by SlaConfigService / BusinessHoursController. */
export const SLA_CONFIG_CACHE_KEY = 'sla-config:all';

export interface DefaultSlaConfigRow {
    priority: TicketPriority;
    resolutionTimeMinutes: number;
    responseTimeMinutes: number;
    businessHoursOnly: boolean;
}

/**
 * Single source of truth for default SLA targets per priority (BIGIS #51).
 * Used by both SlaConfigService seeds/resets and the database migration.
 */
export const DEFAULT_SLA_CONFIGS: ReadonlyArray<DefaultSlaConfigRow> = [
    {
        priority: TicketPriority.LOW,
        resolutionTimeMinutes: 10 * WORK_MINUTES_PER_DAY, // 5400 (10 HK)
        responseTimeMinutes: 2 * WORK_MINUTES_PER_DAY,    // 1080 (2 HK)
        businessHoursOnly: true,
    },
    {
        priority: TicketPriority.MEDIUM,
        resolutionTimeMinutes: 7 * WORK_MINUTES_PER_DAY,  // 3780 (7 HK)
        responseTimeMinutes: 2 * WORK_MINUTES_PER_DAY,    // 1080 (2 HK)
        businessHoursOnly: true,
    },
    {
        priority: TicketPriority.HIGH,
        resolutionTimeMinutes: 4 * WORK_MINUTES_PER_DAY,  // 2160 (4 HK)
        responseTimeMinutes: 1 * WORK_MINUTES_PER_DAY,    // 540 (1 HK)
        businessHoursOnly: true,
    },
    {
        priority: TicketPriority.CRITICAL,
        resolutionTimeMinutes: 4 * WORK_MINUTES_PER_DAY,  // 2160 (4 HK)
        responseTimeMinutes: 240,                         // 240 (4 jam kerja)
        businessHoursOnly: true,
    },
];
