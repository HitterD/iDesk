import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SelectCheckbox } from './BulkActionsBar';
import type { SortField, SortOrder } from './SortableHeader';
import { PersonFilterControl } from './person-filter/PersonFilterControl';
import type { PersonFilterModel } from '../hooks/usePersonFilters';

interface QueueTableHeaderProps {
    showSiteColumn: boolean;
    canEdit: boolean;
    isAllSelected: boolean;
    isIndeterminate: boolean;
    onSelectAll: (selected: boolean) => void;
    sortBy: SortField;
    sortOrder: SortOrder;
    onSort: (field: SortField) => void;
    /** Pemohon / PIC filter shared with the toolbar; without it the headers are plain labels. */
    personFilter?: PersonFilterModel;
}

const SORT_LABELS: Partial<Record<SortField, string>> = { title: 'Tiket', priority: 'Prioritas', status: 'Status', sla: 'SLA', createdAt: 'Dibuat' };

const directionText = (field: SortField, order: SortOrder): string =>
    field === 'sla' ? (order === 'ASC' ? ', tenggat terdekat dulu' : ', tenggat terjauh dulu') : order === 'ASC' ? ', menaik' : ', menurun';

function SortHead({ field, label, sortBy, sortOrder, onSort, className }: {
    field: SortField; label: string; sortBy: SortField; sortOrder: SortOrder; onSort: (f: SortField) => void; className?: string;
}) {
    const active = sortBy === field;
    const Icon = !active ? ArrowUpDown : sortOrder === 'ASC' ? ArrowUp : ArrowDown;
    return (
        <button type="button" className={cn('queue-sort', active && 'is-active', className)} onClick={() => onSort(field)}
            aria-label={`Urutkan menurut ${label}${active ? directionText(field, sortOrder) : ''}`}>
            <span>{label}</span><Icon aria-hidden="true" />
        </button>
    );
}

/**
 * Mockup `.thead`: Tiket · Prioritas · Site · Status · Pemohon · PIC · SLA · Dibuat.
 * Keep the created-date sort in its own column, aligned with each row's date.
 */
export function QueueTableHeader({ showSiteColumn, canEdit, isAllSelected, isIndeterminate, onSelectAll, sortBy, sortOrder, onSort, personFilter }: QueueTableHeaderProps) {
    const sort = { sortBy, sortOrder, onSort };
    return (
        <div className={cn('queue-grid queue-thead', showSiteColumn ? 'queue-grid-sites' : 'queue-grid-default')} role="row" aria-label="Kolom tabel">
            {canEdit ? (
                <SelectCheckbox cell label="Pilih semua tiket yang tampil" checked={isAllSelected}
                    indeterminate={isIndeterminate} onChange={onSelectAll} />
            ) : <span aria-hidden="true" />}
            <SortHead field="title" label="Tiket" {...sort} />
            <SortHead field="priority" label="Prioritas" {...sort} />
            {showSiteColumn && <span>Site</span>}
            <SortHead field="status" label="Status" {...sort} />
            {personFilter ? <PersonFilterControl field="requester" model={personFilter} variant="head" /> : <span>Pemohon</span>}
            {personFilter ? <PersonFilterControl field="pic" model={personFilter} variant="head" /> : <span>PIC</span>}
            <SortHead field="sla" label="SLA" {...sort} />
            <SortHead field="createdAt" label={SORT_LABELS.createdAt ?? 'Dibuat'} {...sort} className="queue-sort-created" />
        </div>
    );
}
