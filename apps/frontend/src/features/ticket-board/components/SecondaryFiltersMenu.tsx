import { useRef, useState } from 'react';
import { MoreHorizontal, RefreshCw, X } from 'lucide-react';
import {
    DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
    DropdownMenuSeparator, DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { SavedFiltersDropdown } from '@/components/ui/SavedFiltersDropdown';
import { SaveViewDialog } from '@/components/ui/SaveViewDialog';
import { ExportMenu } from '@/components/ui/ExportMenu';
import { useSavedFilters, type SavedFilter } from '@/hooks/useSavedFilters';
import { format } from 'date-fns';

interface ExportTicket {
    id: string;
    ticketNumber: string;
    title: string;
    site: string;
    status: string;
    priority: string;
    category: string;
    requester: string;
    assignedTo: string;
    createdAt: string;
}

interface SecondaryFiltersMenuProps {
    currentFilters: SavedFilter['filters'];
    onApplySavedFilter: (filters: SavedFilter['filters'] | null) => void;
    exportData: ExportTicket[];
    onRefresh: () => void;
    hasActiveFilters: boolean;
    onClearFilters: () => void;
}

const EXPORT_COLUMNS: { key: keyof ExportTicket; label: string }[] = [
    { key: 'ticketNumber', label: 'Ticket #' }, { key: 'title', label: 'Title' },
    { key: 'site', label: 'Site' }, { key: 'status', label: 'Status' },
    { key: 'priority', label: 'Priority' }, { key: 'category', label: 'Category' },
    { key: 'requester', label: 'Requester' }, { key: 'assignedTo', label: 'Assigned To' },
    { key: 'createdAt', label: 'Created At' },
];

export function SecondaryFiltersMenu({ currentFilters, onApplySavedFilter, exportData, onRefresh,
    hasActiveFilters, onClearFilters }: SecondaryFiltersMenuProps) {
    const views = useSavedFilters();
    const [saveOpen, setSaveOpen] = useState(false);
    const moreTrigger = useRef<HTMLButtonElement>(null);
    const pendingSave = useRef(false);

    // Radix fires this after unmounting the menu's focus scope and closing animation.
    const handleMenuCloseAutoFocus = (event: Event) => {
        if (!pendingSave.current) return;
        pendingSave.current = false;
        event.preventDefault();
        setSaveOpen(true);
    };

    return (
        <div className="flex items-center gap-2">
            <button type="button" onClick={onRefresh} className="queue-pop queue-pop-icon" title="Muat ulang" aria-label="Muat ulang">
                <RefreshCw aria-hidden="true" />
            </button>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button ref={moreTrigger} type="button" className="queue-pop queue-pop-icon relative" title="Lainnya" aria-label="Lainnya">
                        <MoreHorizontal aria-hidden="true" />
                        {hasActiveFilters && <span className="queue-pop-dot" aria-hidden="true" />}
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" collisionPadding={8} onCloseAutoFocus={handleMenuCloseAutoFocus}
                    className="w-56 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain">
                    <DropdownMenuLabel className="text-xs text-muted-foreground">Lainnya</DropdownMenuLabel>
                    <div className="px-2 py-1.5">
                        <DropdownMenuLabel className="mb-2 p-0 font-normal text-muted-foreground">Filter tersimpan</DropdownMenuLabel>
                        <SavedFiltersDropdown views={views} onApplyFilter={onApplySavedFilter} onSaveCurrentView={() => { pendingSave.current = true; }} />
                    </div>
                    {exportData.length > 0 && <>
                        <DropdownMenuSeparator />
                        <div className="px-2 py-1.5">
                            <DropdownMenuLabel className="mb-2 p-0 font-normal text-muted-foreground">Ekspor data</DropdownMenuLabel>
                            <ExportMenu data={exportData} filename={`tickets-${format(new Date(), 'yyyy-MM-dd')}`} columns={EXPORT_COLUMNS} />
                        </div>
                    </>}
                    {hasActiveFilters && <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => { views.clearFilter(); onClearFilters(); }}>
                            <X /> Reset filter
                        </DropdownMenuItem>
                    </>}
                </DropdownMenuContent>
            </DropdownMenu>
            <SaveViewDialog open={saveOpen} onOpenChange={setSaveOpen}
                onSave={(name, makeDefault) => Boolean(views.createFilter(name, currentFilters, makeDefault))}
                onCloseAutoFocus={(event) => { event.preventDefault(); moreTrigger.current?.focus(); }} />
        </div>
    );
}
