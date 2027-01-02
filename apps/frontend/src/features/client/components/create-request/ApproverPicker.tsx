import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import api from '@/lib/api';
import { headerOf } from '@/lib/pdf/downloadFile';
import { emptyApprover, type ApproverPick } from './eformRules';

interface ApproverOption { id: string; fullName: string; jobTitle: string; department: string; site?: string }
interface ApproverSearchResult { items: ApproverOption[]; truncated: boolean }

interface ApproverPickerProps {
    label: string;
    /** This requester may leave the signer out. */
    optional?: boolean;
    /** Optional badge overriding the default "Tidak wajib" / "*" marker (e.g. "Pilih salah satu"). */
    badgeText?: string;
    /** A short rule under the field (below it, so the fields stay on one line). */
    hint?: string;
    /** When filing on behalf of another user (Admin/OPS Support only). */
    requesterId?: string;
    value: ApproverPick;
    onChange: (next: ApproverPick) => void;
}

const SEARCH_DELAY_MS = 250;
const MANUAL_LABEL = '+ Nama tidak ada di daftar (isi manual)';
const TRUNCATED_HINT = '30 hasil pertama. Perjelas nama atau jabatan.';
const RANKING_HINT = 'Site pemohon ditampilkan lebih dulu.';

/** Searchable cross-site employee list (requester's site ranked first); picking fills name and job title. */
export function ApproverPicker({ label, optional = false, badgeText, hint, requesterId, value, onChange }: ApproverPickerProps) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [term, setTerm] = useState('');
    const [query, setQuery] = useState('');
    const [activeIdx, setActiveIdx] = useState(-1);
    const boxRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);

    // Close on outside click/tap.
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

    const { data, isLoading } = useQuery<ApproverSearchResult>({
        queryKey: ['eform-approver-options', requesterId ?? 'self', query],
        enabled: open,
        queryFn: async () => {
            const res = await api.get('/request-flow/eform/approver-options', {
                params: { q: query || undefined, ...(requesterId ? { requesterId } : {}) },
            });
            const items = Array.isArray(res?.data) ? (res.data as ApproverOption[]) : [];
            const truncated = headerOf(res?.headers, 'x-approver-truncated')?.toLowerCase() === 'true';
            return { items, truncated };
        },
    });
    const options = data?.items ?? [];
    const truncated = Boolean(data?.truncated);
    const totalCount = options.length + 1; // options + manual entry

    useEffect(() => {
        if (activeIdx >= totalCount) setActiveIdx(-1);
    }, [activeIdx, totalCount]);

    useEffect(() => {
        if (!open || activeIdx < 0) return;
        document.getElementById(`${id}-opt-${activeIdx}`)?.scrollIntoView?.({ block: 'nearest' });
    }, [open, activeIdx, id]);

    const picked = Boolean(value.userId);
    const select = (option: ApproverOption) => {
        onChange({ userId: option.id, name: option.fullName, jobTitle: option.jobTitle, manual: false });
        setOpen(false);
        setActiveIdx(-1);
        setTerm('');
    };
    const startManual = () => {
        onChange({ ...emptyApprover(), manual: true });
        setOpen(false);
        setActiveIdx(-1);
        setTerm('');
    };
    const clear = () => { setActiveIdx(-1); onChange(emptyApprover()); };

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setOpen(false);
            setActiveIdx(-1);
            return;
        }
        if (!open) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIdx((prev) => (prev + 1) % totalCount);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIdx((prev) => (prev <= 0 ? totalCount - 1 : prev - 1));
        } else if (event.key === 'Enter' && activeIdx >= 0) {
            event.preventDefault();
            if (activeIdx < options.length) select(options[activeIdx]);
            else startManual();
        }
    };

    const showBadge = badgeText ?? (optional ? 'Tidak wajib' : null);
    const showStar = !showBadge && !optional;
    const badgeId = showBadge ? `${id}-badge` : undefined;
    const hintId = hint ? `${id}-hint` : undefined;
    const describedBy = [badgeId, hintId].filter(Boolean).join(' ') || undefined;
    const activeOptionId = activeIdx >= 0 ? `${id}-opt-${activeIdx}` : undefined;

    return (
        <div
            ref={boxRef} className="apk" data-testid={`approver-${label}`}
            onKeyDown={handleKeyDown}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setOpen(false);
                    setActiveIdx(-1);
                }
            }}
        >
            <span className="apk__label">
                <span id={`${id}-label`}>{label}{showStar ? ' *' : ''}</span>
                {showBadge && <span className="opt-tag" id={badgeId}>{showBadge}</span>}
            </span>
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
                    <input aria-label={`Jabatan ${label}`} placeholder="Jabatan belum tercatat, isi di sini" maxLength={120} value={value.jobTitle}
                        onChange={(event) => onChange({ ...value, jobTitle: event.target.value })} />
                </div>
            ) : (
                <div className="apk__search">
                    <input
                        role="combobox"
                        aria-describedby={describedBy}
                        aria-expanded={open}
                        aria-controls={`${id}-list`}
                        aria-labelledby={`${id}-label`}
                        aria-autocomplete="list"
                        aria-activedescendant={open ? activeOptionId : undefined}
                        placeholder="Cari nama atau jabatan…"
                        value={term}
                        onFocus={() => setOpen(true)}
                        onChange={(event) => { setTerm(event.target.value); setActiveIdx(-1); setOpen(true); }}
                    />
                    {open && (
                        <ul id={`${id}-list`} ref={listRef} role="listbox" className="apk__list" aria-label={`Daftar ${label}`}>
                            {!isLoading && truncated && (
                                <li className="apk__meta apk__meta--warn" role="presentation">{TRUNCATED_HINT}</li>
                            )}
                            {!isLoading && !truncated && options.length > 0 && (
                                <li className="apk__meta" role="presentation">{RANKING_HINT}</li>
                            )}
                            {isLoading && <li className="apk__hint">Memuat…</li>}
                            {!isLoading && options.length === 0 && <li className="apk__hint">Tidak ada nama yang cocok.</li>}
                            {options.map((option, idx) => (
                                <li key={option.id} id={`${id}-opt-${idx}`} role="option" aria-selected={activeIdx === idx}>
                                    <button
                                        type="button"
                                        className={activeIdx === idx ? 'is-active' : undefined}
                                        onMouseEnter={() => setActiveIdx(idx)}
                                        onClick={() => select(option)}
                                    >
                                        <b>{option.fullName}</b>
                                        <small>{[option.jobTitle, option.department, option.site].filter(Boolean).join(' · ')}</small>
                                    </button>
                                </li>
                            ))}
                            <li id={`${id}-opt-${options.length}`} role="option" aria-selected={activeIdx === options.length} className="apk__manual-opt">
                                <button
                                    type="button"
                                    className={activeIdx === options.length ? 'is-active' : undefined}
                                    onMouseEnter={() => setActiveIdx(options.length)}
                                    onClick={startManual}
                                >
                                    {MANUAL_LABEL}
                                </button>
                            </li>
                        </ul>
                    )}
                </div>
            )}
            {hint && <small className="apk__rule" id={hintId}><Info aria-hidden="true" />{hint}</small>}
        </div>
    );
}
