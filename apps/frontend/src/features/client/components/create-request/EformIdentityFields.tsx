import { useEffect, useState } from 'react';
import api from '@/lib/api';

interface EformIdentityFieldsProps {
    dept: string;
    division: string;
    jobTitle: string;
    onChange: (change: { dept?: string; division?: string; jobTitle?: string }) => void;
    /** Shown under the fields when the values were filled from the profile. */
    hint?: boolean;
    hintText?: string;
}

/** Department names from the master list; the fields stay free text, so a name that is not listed can still be typed. */
function useDepartmentNames(): string[] {
    const [names, setNames] = useState<string[]>([]);
    useEffect(() => {
        let alive = true;
        void (async () => {
            try {
                const rows = (await api.get('/departments')).data as Array<{ name?: string }>;
                if (alive) setNames(rows.map((row) => row.name ?? '').filter(Boolean));
            } catch {
                /* the list is a convenience; typing still works */
            }
        })();
        return () => { alive = false; };
    }, []);
    return names;
}

/** Applicant fields printed on the form. Filled from the profile, editable; pick from the list or type your own. */
export function EformIdentityFields({ dept, division, jobTitle, onChange, hint, hintText }: EformIdentityFieldsProps) {
    const names = useDepartmentNames();
    return (
        <>
            <label className="req-dialog__field">
                <span>Departemen *</span>
                <input aria-label="Departemen" list="eform-dept-options" placeholder="Mis. Security & Network Infrastructure" value={dept} maxLength={120} onChange={(event) => onChange({ dept: event.target.value })} />
            </label>
            <label className="req-dialog__field">
                <span>Divisi</span>
                <input aria-label="Divisi" list="eform-dept-options" placeholder="Mis. Divisi Teknologi Informasi" value={division} maxLength={120} onChange={(event) => onChange({ division: event.target.value })} />
            </label>
            <label className="req-dialog__field">
                <span>Jabatan</span>
                <input aria-label="Jabatan" placeholder="Mis. Staff IT Infrastruktur" value={jobTitle} maxLength={120} onChange={(event) => onChange({ jobTitle: event.target.value })} />
            </label>
            <datalist id="eform-dept-options">{names.map((name) => <option key={name} value={name} />)}</datalist>
            {hint && <small className="sp-hint">{hintText ?? 'Terisi otomatis dari profil Anda. Pilih dari daftar atau ketik sendiri; keduanya bisa diubah.'}</small>}
        </>
    );
}
