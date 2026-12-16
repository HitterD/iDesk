/** SLA settings model: server shapes, priority labels and the one-number duration used by the table. */

export interface SlaConfig {
    id: string;
    priority: string;
    resolutionTimeMinutes: number;
    responseTimeMinutes: number;
    /** False = counts 24/7 calendar time; default priorities use business hours. */
    businessHoursOnly?: boolean;
}

export interface BusinessHoursConfig {
    id: string;
    name: string;
    isDefault: boolean;
    workDays: number[];
    startTime: number;
    endTime: number;
    timezone: string;
    holidays: string[];
    startFormatted: string;
    endFormatted: string;
}

export const DEFAULT_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

/** Same names and hues the ticket screens use (Blocker red, Urgent orange, Normal blue, Low gray). */
const PRIORITY_META: Record<string, { label: string; hue: string }> = {
    CRITICAL: { label: 'Blocker', hue: 'var(--dash-red)' },
    HIGH: { label: 'Urgent', hue: 'var(--dash-orange)' },
    MEDIUM: { label: 'Normal', hue: 'var(--dash-blue)' },
    LOW: { label: 'Low', hue: 'var(--dash-gray)' },
};

const titleCase = (code: string) => code.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

export const priorityMeta = (priority: string) => PRIORITY_META[priority] ?? { label: titleCase(priority), hue: 'var(--dash-teal)' };

const ORDER: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
export const sortConfigs = (configs: SlaConfig[]) =>
    [...configs].sort((a, b) => (ORDER[a.priority] ?? 9) - (ORDER[b.priority] ?? 9) || a.priority.localeCompare(b.priority));

export type DurationUnit = 'minute' | 'hour' | 'day';
export interface Duration { value: string; unit: DurationUnit }

export const DEFAULT_WORK_MINUTES_PER_DAY = 540;

/** Minutes in one "day": a working day when the SLA follows business hours, 24 h otherwise. */
export const dayMinutes = (businessHoursOnly: boolean, workMinutesPerDay: number) =>
    businessHoursOnly ? Math.max(60, workMinutesPerDay) : 1440;

const unitMinutes = (unit: DurationUnit, perDay: number) => (unit === 'day' ? perDay : unit === 'hour' ? 60 : 1);

/** Largest unit that shows the stored minutes as a whole number. */
export function toDuration(minutes: number, perDay: number): Duration {
    if (minutes > 0 && minutes % perDay === 0) return { value: String(minutes / perDay), unit: 'day' };
    if (minutes > 0 && minutes % 60 === 0) return { value: String(minutes / 60), unit: 'hour' };
    return { value: String(minutes), unit: 'minute' };
}

/** Minutes for a typed duration; null when the number is empty, not a number or not above zero. */
export function toMinutes(duration: Duration, perDay: number): number | null {
    const n = Number(duration.value.replace(',', '.'));
    if (!duration.value.trim() || !Number.isFinite(n) || n <= 0) return null;
    return Math.round(n * unitMinutes(duration.unit, perDay));
}

export const unitLabel = (unit: DurationUnit, businessHoursOnly: boolean) =>
    unit === 'day' ? (businessHoursOnly ? 'hari kerja' : 'hari') : unit === 'hour' ? 'jam' : 'menit';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));

/** Small hint under a duration, e.g. "= 36 jam kerja" or "= 4 jam". Empty when it would only repeat the input. */
export function durationHint(minutes: number | null, unit: DurationUnit, businessHoursOnly: boolean): string {
    if (minutes === null) return '';
    const work = businessHoursOnly ? ' kerja' : '';
    if (unit === 'day') return `= ${fmt(minutes / 60)} jam${work}`;
    if (unit === 'minute' && minutes >= 60) return `= ${fmt(minutes / 60)} jam${work}`;
    return '';
}

export interface RowDraft { response: Duration; resolution: Duration; businessHoursOnly: boolean }
export interface RowErrors { response?: string; resolution?: string }

export function draftFromConfig(config: SlaConfig, workMinutesPerDay: number): RowDraft {
    const businessHoursOnly = config.businessHoursOnly !== false;
    const perDay = dayMinutes(businessHoursOnly, workMinutesPerDay);
    return {
        response: toDuration(config.responseTimeMinutes, perDay),
        resolution: toDuration(config.resolutionTimeMinutes, perDay),
        businessHoursOnly,
    };
}

export function draftMinutes(draft: RowDraft, workMinutesPerDay: number) {
    const perDay = dayMinutes(draft.businessHoursOnly, workMinutesPerDay);
    return { response: toMinutes(draft.response, perDay), resolution: toMinutes(draft.resolution, perDay) };
}

export function validateDraft(draft: RowDraft, workMinutesPerDay: number): RowErrors {
    const { response, resolution } = draftMinutes(draft, workMinutesPerDay);
    const errors: RowErrors = {};
    if (response === null) errors.response = 'Isi angka lebih dari 0';
    if (resolution === null) errors.resolution = 'Isi angka lebih dari 0';
    if (response !== null && resolution !== null && response > resolution) errors.response = 'Tidak boleh lebih lama dari penyelesaian';
    return errors;
}

export function isDraftChanged(draft: RowDraft, config: SlaConfig, workMinutesPerDay: number): boolean {
    const { response, resolution } = draftMinutes(draft, workMinutesPerDay);
    return response !== config.responseTimeMinutes
        || resolution !== config.resolutionTimeMinutes
        || draft.businessHoursOnly !== (config.businessHoursOnly !== false);
}
