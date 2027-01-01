import { useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PaginationMeta } from '@/types/admin.types';

interface UserListPagerProps {
    meta: PaginationMeta;
    pageSize: number;
    pageSizeOptions: readonly number[];
    onPageSizeChange: (size: number) => void;
    onPageChange: (page: number) => void;
}

/** Foot of the user list: range, rows per page, and a page number you can type. */
export function UserListPager({ meta, pageSize, pageSizeOptions, onPageSizeChange, onPageChange }: UserListPagerProps) {
    const sizeId = useId();
    const totalPages = Math.max(1, meta.totalPages);
    const from = (meta.page - 1) * meta.limit + 1;
    const to = Math.min(meta.page * meta.limit, meta.total);
    const fmt = (n: number) => n.toLocaleString('id-ID');

    return (
        <nav className="mg-u-pager" aria-label="Halaman daftar user">
            <span className="tabular-nums">{fmt(from)}–{fmt(to)} dari {fmt(meta.total)}</span>
            <span className="res-spacer" />
            <label className="mg-u-pager-size" htmlFor={sizeId}>
                Baris
                <select id={sizeId} value={pageSize} onChange={(e) => onPageSizeChange(Number(e.target.value))} aria-label="Jumlah baris per halaman">
                    {pageSizeOptions.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
            </label>
            <button type="button" className="res-icon-btn" onClick={() => onPageChange(meta.page - 1)} disabled={meta.page <= 1} aria-label="Halaman sebelumnya"><ChevronLeft aria-hidden="true" /></button>
            {/* Remounted per page, so the box always starts from the page that is open. */}
            <PageJump key={meta.page} page={meta.page} totalPages={totalPages} onJump={onPageChange} />
            <button type="button" className="res-icon-btn" onClick={() => onPageChange(meta.page + 1)} disabled={meta.page >= totalPages} aria-label="Halaman berikutnya"><ChevronRight aria-hidden="true" /></button>
        </nav>
    );
}

function PageJump({ page, totalPages, onJump }: { page: number; totalPages: number; onJump: (page: number) => void }) {
    const [typed, setTyped] = useState(String(page));
    const jump = () => {
        const wanted = Number.parseInt(typed, 10);
        if (!Number.isFinite(wanted)) return setTyped(String(page));
        const next = Math.min(Math.max(wanted, 1), totalPages);
        setTyped(String(next));
        if (next !== page) onJump(next);
    };
    return (
        <label className="mg-u-pager-jump">
            Halaman
            <input inputMode="numeric" value={typed} aria-label="Lompat ke halaman" onChange={(e) => setTyped(e.target.value)} onBlur={jump}
                onKeyDown={(e) => { if (e.key === 'Enter') jump(); }} />
            dari {totalPages.toLocaleString('id-ID')}
        </label>
    );
}
