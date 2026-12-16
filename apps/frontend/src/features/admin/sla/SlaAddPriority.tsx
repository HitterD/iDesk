import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SlaDurationField } from './SlaDurationField';
import { SlaCountingSelect } from './SlaTargetsTable';
import { draftMinutes, validateDraft, type RowDraft } from './slaModel';
import type { NewPriority } from './useSlaSettings';

const EMPTY: RowDraft = { response: { value: '2', unit: 'hour' }, resolution: { value: '1', unit: 'day' }, businessHoursOnly: true };

interface Props { workMinutesPerDay: number; existing: string[]; saving: boolean; onCreate: (body: NewPriority) => Promise<unknown> }

/** Last row of the table: a quiet button that opens one inline row for a new priority. */
export const SlaAddPriority: React.FC<Props> = ({ workMinutesPerDay, existing, saving, onCreate }) => {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [draft, setDraft] = useState<RowDraft>(EMPTY);
    const [tried, setTried] = useState(false);
    const code = name.trim().toUpperCase().replace(/\s+/g, '_');
    const nameError = !code ? 'Isi nama prioritas' : existing.includes(code) ? 'Nama ini sudah dipakai' : undefined;
    const errors = validateDraft(draft, workMinutesPerDay);
    const minutes = draftMinutes(draft, workMinutesPerDay);
    const close = () => { setOpen(false); setName(''); setDraft(EMPTY); setTried(false); };

    const submit = async () => {
        setTried(true);
        if (nameError || errors.response || errors.resolution || minutes.response === null || minutes.resolution === null) return;
        try {
            await onCreate({ priority: code, responseTimeMinutes: minutes.response, resolutionTimeMinutes: minutes.resolution, businessHoursOnly: draft.businessHoursOnly });
            close();
        } catch {
            // The toast already says what went wrong; keep the row so nothing typed is lost.
        }
    };

    if (!open) {
        return (
            <div className="sla-foot">
                <Button type="button" variant="subtle" onClick={() => setOpen(true)}><Plus aria-hidden="true" />Tambah prioritas</Button>
            </div>
        );
    }
    return (
        <div className="sla-row is-new" role="row">
            <div className="sla-prio" role="cell">
                <span className="sla-cell-label" aria-hidden="true">Nama prioritas</span>
                <input className={tried && nameError ? 'mg-input is-invalid' : 'mg-input'} value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="mis. VIP" aria-label="Nama prioritas baru" autoFocus />
                {tried && nameError && <span className="set-err" role="alert">{nameError}</span>}
            </div>
            <div role="cell"><SlaDurationField id="sla-new-resp" label="Respon awal" value={draft.response} minutes={minutes.response}
                businessHoursOnly={draft.businessHoursOnly} error={tried ? errors.response : undefined} onChange={(response) => setDraft({ ...draft, response })} /></div>
            <div role="cell"><SlaDurationField id="sla-new-res" label="Penyelesaian" value={draft.resolution} minutes={minutes.resolution}
                businessHoursOnly={draft.businessHoursOnly} error={tried ? errors.resolution : undefined} onChange={(resolution) => setDraft({ ...draft, resolution })} /></div>
            <div role="cell"><SlaCountingSelect id="sla-new-count" value={draft.businessHoursOnly} onChange={(businessHoursOnly) => setDraft({ ...draft, businessHoursOnly })} /></div>
            <div className="sla-new-acts">
                <Button type="button" variant="soft" onClick={close} disabled={saving}>Batal</Button>
                <Button type="button" variant="primary" onClick={() => { void submit(); }} loading={saving} disabled={saving}>Tambah</Button>
            </div>
        </div>
    );
};
