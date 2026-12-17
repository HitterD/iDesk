import { Search } from 'lucide-react';
import { useState } from 'react';
import type { TechnicianItem } from '../../../api/installation.api';
import type { HardwareRequestItem } from '../../../types';

const CATEGORY_LABEL: Record<string, string> = { LAPTOP: 'Laptop', DESKTOP: 'Desktop', MONITOR: 'Monitor', ACCESSORY: 'Aksesoris', NETWORK: 'Jaringan', SOFTWARE: 'Software', OTHER: 'Lainnya' };
const ROLE_LABEL: Record<string, string> = { AGENT_OPERATIONAL_SUPPORT: 'Ops Support', AGENT_ADMIN: 'Agent Admin', ADMIN: 'Admin', MANAGER: 'Manager', AGENT_ORACLE: 'Oracle' };
/** More technicians than this get a search box. */
const SEARCH_FROM = 6;

const itemName = (item: HardwareRequestItem): string => (item as { name?: string }).name || item.categorySnapshot?.name || 'Perangkat';
const itemQty = (item: HardwareRequestItem): number => item.quantity || (item as { qty?: number }).qty || 1;

/** Step 1: the arrived items, all ticked at first. */
export function ItemPicker({ items, selected, onChange }: { items: HardwareRequestItem[]; selected: string[]; onChange: (ids: string[]) => void }) {
    if (items.length === 0) return <p className="req-dialog__error">Belum ada barang yang sudah tiba. Barang harus ditandai tiba dulu sebelum dijadwalkan.</p>;
    const toggle = (id: string, on: boolean) => onChange(on ? [...selected, id] : selected.filter((s) => s !== id));
    return (
        <div className="pp-list">
            {items.map((item) => (
                <label key={item.id} className={`req-dialog__check pp-item${selected.includes(item.id) ? ' is-on' : ''}`}>
                    <input type="checkbox" checked={selected.includes(item.id)} onChange={(e) => toggle(item.id, e.target.checked)} />
                    <span className="pp-item__name"><b>{itemName(item)}</b><small>{CATEGORY_LABEL[item.categorySnapshot?.category ?? ''] ?? item.categorySnapshot?.category ?? 'Hardware'}</small></span>
                    <span className="pp-qty">{itemQty(item)} unit</span>
                </label>
            ))}
        </div>
    );
}

interface TechnicianPickerProps {
    technicians: TechnicianItem[];
    loading: boolean;
    value: string;
    onChange: (id: string) => void;
    load?: Array<{ technicianId: string; count: number }>;
    lightestId?: string;
}

/** Step 2: one list of technicians, with how many installs each has this week and which is lightest. */
export function TechnicianPicker({ technicians, loading, value, onChange, load, lightestId }: TechnicianPickerProps) {
    const [query, setQuery] = useState('');
    if (loading) return <p className="req-dialog__hint" aria-busy="true">Memuat daftar teknisi…</p>;
    if (technicians.length === 0) return <p className="req-dialog__error">Belum ada teknisi di site ini.</p>;
    const q = query.trim().toLowerCase();
    const shown = technicians.filter((t) => !q || t.fullName.toLowerCase().includes(q));
    const countOf = (id: string) => load?.find((l) => l.technicianId === id)?.count;
    return (
        <div className="pp-list">
            {technicians.length > SEARCH_FROM && (
                <label className="pp-search"><Search aria-hidden="true" /><input aria-label="Cari teknisi" placeholder="Cari nama teknisi" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
            )}
            <div role="radiogroup" aria-label="Teknisi" className="req-dialog__choices pp-techs">
                {shown.map((t) => {
                    const count = countOf(t.id);
                    return (
                        <button key={t.id} type="button" role="radio" aria-checked={value === t.id} className={value === t.id ? 'is-on' : ''} onClick={() => onChange(t.id)}>
                            <b>{t.fullName}{t.id === lightestId && <em className="pp-tag">Paling ringan</em>}</b>
                            <span>{ROLE_LABEL[t.role ?? ''] ?? 'Agent'}{load ? ` · ${count ?? 0} pemasangan minggu ini` : ''}</span>
                        </button>
                    );
                })}
                {shown.length === 0 && <p className="req-dialog__hint">Tidak ada teknisi dengan nama itu.</p>}
            </div>
        </div>
    );
}
