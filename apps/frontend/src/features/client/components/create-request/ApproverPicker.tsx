import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import api from '@/lib/api';
import { emptyApprover, type ApproverPick } from './eformRules';

interface ApproverOption { id: string; fullName: string; jobTitle: string; department: string }

interface ApproverPickerProps {
    label: string;
    /** This requester may leave the signer out. */
    optional?: boolean;
    /** A short rule under the field (below it, so the fields of both signers stay on one line), such as the lowest rank this signer may have. */
    hint?: string;
    value: ApproverPick;
    onChange: (next: ApproverPick) => void;
}

const SEARCH_DELAY_MS = 250;
const MANUAL_LABEL = '+ Nama tidak ada di daftar (isi manual)';

/** Searchable list of employees of my own site (the server never returns other sites); picking fills name and job title. */
export function ApproverPicker({ label, optional = false, hint, value, onChange }: ApproverPickerProps) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [term, setTerm] = useState('');
    const [query, setQuery] = useState('');
    const boxRef = useRef<HTMLDivElement>(null);
    // The list closes on an outside click or tap, on Escape, and when focus moves out of the picker.
    useEffect(() => {
        if (!open) return undefined;
        const outside = (event: Event) => { if (!boxRef.current?.contains(event.target as Node)) setOpen(false); };
        document.addEventListener('pointerdown', outside);
        document.addEventListener('mousedown', outside);
        return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('mousedown', outside); };
    }, [open]);
    useEffect(() => {
        const timer = window.setTimeout(() => setQuery(term.trim()), SEARCH_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [term]);
    const { data: options = [], isLoading } = useQuery<ApproverOption[]>({
        queryKey: ['eform-approver-options', query],
        enabled: open,
        queryFn: async () => (await api.get('/request-flow/eform/approver-options', { params: { q: query || undefined } })).data,
    });

    const picked = Boolean(value.userId);
    const select = (option: ApproverOption) => {
        onChange({ userId: option.id, name: option.fullName, jobTitle: option.jobTitle, manual: false });
        setOpen(false);
        setTerm('');
    };
    const startManual = () => { onChange({ ...emptyApprover(), manual: true }); setOpen(false); setTerm(''); };
    const clear = () => onChange(emptyApprover());
    const hintId = hint ? `${id}-hint` : undefined;
    const describedBy = [optional && `${id}-optional`, hintId].filter(Boolean).join(' ') || undefined;

    return (
        <div
            ref={boxRef} className="apk" data-testid={`approver-${label}`}
            onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); } }}
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}
        >
            <span className="apk__label"><span id={`${id}-label`}>{label}{optional ? '' : ' *'}</span>{optional && <span className="opt-tag" id={`${id}-optional`}>Opsional</span>}</span>
            {value.manual ? (
                <div className="apk__manual">
                    <input aria-label={`Nama lengkap ${label}`} aria-describedby={describedBy} placeholder="Nama lengkap" maxLength={120} value={value.name}
                        onChange={(event) => onChange({ ...value, userId: undefined, name: event.target.value })} />
                    <input aria-label={`Jabatan ${label}`} placeholder="Jabatan" maxLength={120} value={value.jobTitle}
                        onChange={(event) => onChange({ ...value, userId: undefined, jobTitle: event.target.value })} />
                    <button type="button" className="req-btn req-btn--ghost" onClick={clear}>Pilih dari daftar</button>
                </div>
            ) : picked ? (
                <div className="apk__chosen">
                    <div className="apk__chosen-head">
                        <b>{value.name}</b>
                        <button type="button" className="req-btn req-btn--ghost" onClick={clear}>Ganti</button>
                    </div>
                    {/* Filled from the account, but the requester may type the title that should be printed on the form. */}
                    <input aria-label={`Jabatan ${label}`} placeholder="Jabatan belum tercatat, isi di sini" maxLength={120} value={value.jobTitle}
                        onChange={(event) => onChange({ ...value, jobTitle: event.target.value })} />
                </div>
            ) : (
                <div className="apk__search">
                    <input role="combobox" aria-describedby={describedBy} aria-expanded={open} aria-controls={`${id}-list`} aria-labelledby={`${id}-label`} aria-autocomplete="list"
                        placeholder="Cari nama atau jabatan…" value={term} onFocus={() => setOpen(true)}
                        onChange={(event) => { setTerm(event.target.value); setOpen(true); }} />
                    {open && (
                        <ul id={`${id}-list`} role="listbox" className="apk__list" aria-label={`Daftar ${label}`}>
                            {isLoading && <li className="apk__hint">Memuat…</li>}
                            {!isLoading && options.length === 0 && <li className="apk__hint">Tidak ada nama yang cocok.</li>}
                            {options.map((option) => (
                                <li key={option.id} role="option" aria-selected="false">
                                    <button type="button" onClick={() => select(option)}>
                                        <b>{option.fullName}</b>
                                        <small>{[option.jobTitle, option.department].filter(Boolean).join(' · ')}</small>
                                    </button>
                                </li>
                            ))}
                            <li role="option" aria-selected="false" className="apk__manual-opt">
                                <button type="button" onClick={startManual}>{MANUAL_LABEL}</button>
                            </li>
                        </ul>
                    )}
                </div>
            )}
            {hint && <small className="apk__rule" id={hintId}><Info aria-hidden="true" />{hint}</small>}
        </div>
    );
}
