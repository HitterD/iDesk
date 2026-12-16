import { useMemo, useState } from 'react';
import { draftFromConfig, draftMinutes, isDraftChanged, validateDraft, type BusinessHoursConfig, type RowDraft, type RowErrors, type SlaConfig } from './slaModel';
import { clockToMinutes, hoursDraftFrom, hoursError, isHoursChanged, type HoursDraft } from './workHoursModel';
import type { HoursUpdate, SlaRowUpdate } from './useSlaSettings';

const draftsFrom = (configs: SlaConfig[], workMinutesPerDay: number) =>
    Object.fromEntries(configs.map((c) => [c.id, draftFromConfig(c, workMinutesPerDay)])) as Record<string, RowDraft>;

/** Local edits for the whole SLA page. Drafts reset only when the saved data itself changes, so a background refetch keeps edits. */
export function useSlaDrafts(configs: SlaConfig[], hours: BusinessHoursConfig | undefined, workMinutesPerDay: number) {
    const signature = JSON.stringify([configs, hours?.workDays, hours?.startTime, hours?.endTime, hours?.timezone]);
    const [drafts, setDrafts] = useState<Record<string, RowDraft>>(() => draftsFrom(configs, workMinutesPerDay));
    const [hoursDraft, setHoursDraft] = useState<HoursDraft>(() => hoursDraftFrom(hours));

    const [seen, setSeen] = useState(signature);
    if (seen !== signature) {
        // Saved data changed (after a save or another admin's edit): start over from it, during render as React advises.
        setSeen(signature);
        setDrafts(draftsFrom(configs, workMinutesPerDay));
        setHoursDraft(hoursDraftFrom(hours));
    }

    const { changed, errors } = useMemo(() => {
        const changedMap: Record<string, boolean> = {};
        const errorMap: Record<string, RowErrors> = {};
        for (const c of configs) {
            const d = drafts[c.id];
            if (!d) continue;
            changedMap[c.id] = isDraftChanged(d, c, workMinutesPerDay);
            errorMap[c.id] = validateDraft(d, workMinutesPerDay);
        }
        return { changed: changedMap, errors: errorMap };
    }, [configs, drafts, workMinutesPerDay]);

    const hoursChanged = isHoursChanged(hoursDraft, hours);
    const hoursErr = hoursChanged ? hoursError(hoursDraft) : undefined;
    const changedCount = Object.values(changed).filter(Boolean).length + (hoursChanged ? 1 : 0);
    const hasErrors = Boolean(hoursErr) || configs.some((c) => changed[c.id] && Object.keys(errors[c.id] ?? {}).length > 0);

    const payload = (): { rows: SlaRowUpdate[]; hours: HoursUpdate | null } => ({
        rows: configs.filter((c) => changed[c.id]).map((c) => {
            const m = draftMinutes(drafts[c.id], workMinutesPerDay);
            return { id: c.id, responseTimeMinutes: m.response ?? 0, resolutionTimeMinutes: m.resolution ?? 0, businessHoursOnly: drafts[c.id].businessHoursOnly };
        }),
        hours: hoursChanged
            ? { workDays: hoursDraft.workDays, startTime: clockToMinutes(hoursDraft.start), endTime: clockToMinutes(hoursDraft.end), timezone: hoursDraft.timezone }
            : null,
    });

    const discard = () => { setDrafts(draftsFrom(configs, workMinutesPerDay)); setHoursDraft(hoursDraftFrom(hours)); };
    const setRow = (id: string, draft: RowDraft) => setDrafts((prev) => ({ ...prev, [id]: draft }));

    return { drafts, setRow, hoursDraft, setHoursDraft, changed, errors, hoursErr, changedCount, hasErrors, payload, discard };
}
