import { Bookmark, Check, ChevronRight, Plus, Star, Trash2, X } from 'lucide-react';
import {
    DropdownMenuItem, DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub,
    DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { SavedFilter, useSavedFilters } from '@/hooks/useSavedFilters';

interface SavedFiltersDropdownProps {
    views: ReturnType<typeof useSavedFilters>;
    onApplyFilter: (filters: SavedFilter['filters'] | null) => void;
    onSaveCurrentView: () => void;
}

function SavedViewRow({ filter, active, views, onApplyFilter }: {
    filter: SavedFilter;
    active: boolean;
    views: SavedFiltersDropdownProps['views'];
    onApplyFilter: SavedFiltersDropdownProps['onApplyFilter'];
}) {
    return (
        <div className={cn('flex items-center gap-1 rounded-lg', active && 'bg-primary/10')}>
            <DropdownMenuItem asChild className="min-w-0 flex-1 gap-2 py-2" onSelect={() => {
                views.applyFilter(filter);
                onApplyFilter(filter.filters);
            }}>
                <button type="button">
                    {active && <Check className="!text-primary" />}
                    <span className="truncate">{filter.name}</span>
                    {filter.isDefault && <Star className="!size-3 fill-amber-400 !text-amber-400" />}
                </button>
            </DropdownMenuItem>
            {!filter.isDefault && (
                <DropdownMenuItem className="p-1" aria-label={`Set ${filter.name} as default`} onSelect={(event) => {
                    event.preventDefault();
                    views.setDefault(filter.id);
                }}>
                    <Star />
                </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" className="p-1" aria-label={`Delete ${filter.name}`} onSelect={(event) => {
                event.preventDefault();
                views.deleteFilter(filter.id);
            }}>
                <Trash2 />
            </DropdownMenuItem>
        </div>
    );
}

export function SavedFiltersDropdown({ views, onApplyFilter, onSaveCurrentView }: SavedFiltersDropdownProps) {
    const { savedFilters, currentFilter, canAddMore } = views;
    return (
        <DropdownMenuSub>
            <DropdownMenuSubTrigger asChild className={cn(
                'max-w-full cursor-pointer gap-2 rounded-xl border px-3 py-2 text-sm font-medium',
                currentFilter
                    ? 'border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 focus:bg-primary/20 data-[state=open]:bg-primary/20'
                    : 'border-border bg-card text-card-foreground hover:bg-fill',
            )}>
                <button type="button">
                    <Bookmark className={cn(currentFilter && 'fill-current')} aria-hidden="true" />
                    <span className="truncate">{currentFilter?.name ?? 'Saved Views'}</span>
                    <ChevronRight aria-hidden="true" />
                </button>
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
                <DropdownMenuSubContent sideOffset={8} collisionPadding={8}
                    className="w-64 max-w-[var(--radix-dropdown-menu-content-available-width)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain rounded-xl">
                    {savedFilters.length ? savedFilters.map((filter) => (
                        <SavedViewRow key={filter.id} filter={filter} active={currentFilter?.id === filter.id}
                            views={views} onApplyFilter={onApplyFilter} />
                    )) : <div className="px-4 py-6 text-center text-sm text-muted-foreground">No saved filters yet</div>}
                    {(currentFilter || canAddMore) && <DropdownMenuSeparator />}
                    {currentFilter && (
                        <DropdownMenuItem onSelect={() => { views.clearFilter(); onApplyFilter(null); }}>
                            <X /> Clear current filter
                        </DropdownMenuItem>
                    )}
                    {canAddMore && (
                        <DropdownMenuItem asChild className="text-primary" onSelect={onSaveCurrentView}>
                            <button type="button" className="w-full"><Plus /> Save current view</button>
                        </DropdownMenuItem>
                    )}
                </DropdownMenuSubContent>
            </DropdownMenuPortal>
        </DropdownMenuSub>
    );
}
