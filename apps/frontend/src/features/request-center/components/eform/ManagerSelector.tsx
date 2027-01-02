import React, { useEffect, useRef, useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import api from '@/lib/api';
import { headerOf } from '@/lib/pdf/downloadFile';

interface Manager {
  id: string;
  fullName: string;
  jobTitle: string;
  department?: {
    name: string;
  };
  site?: string;
}

interface ManagerSelectorProps {
  onSelect: (managerId: string) => void;
  selectedId?: string;
  currentUserId?: string;
  /** Reused for the GM: its own label, optional, and clearable. Defaults describe the manager. */
  label?: string;
  placeholder?: string;
  required?: boolean;
  /** Adds a "none" entry that clears the pick (onSelect('')). */
  clearLabel?: string;
  /** Unique when the selector appears twice on a page. */
  idPrefix?: string;
  /**
   * Site-scoped list to read instead of the global `/users/approvers` (which spans every site).
   * Rows are `{ id, fullName, jobTitle, department: string }`.
   */
  optionsUrl?: string;
}

const SEARCH_DELAY_MS = 250;

export const ManagerSelector: React.FC<ManagerSelectorProps> = ({
  onSelect,
  selectedId,
  currentUserId,
  label = 'Atasan yang menyetujui',
  placeholder = 'Pilih atasan…',
  required = true,
  clearLabel,
  idPrefix = 'manager-selector',
  optionsUrl,
}) => {
  const labelId = `${idPrefix}-label`;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  // A site can have hundreds of people but the server returns a short page: with `optionsUrl` the typed text is sent as
  // `?q=` (debounced), so everyone of the site stays findable; the global list is small enough to filter here.
  const [serverQuery, setServerQuery] = useState('');
  useEffect(() => {
    if (!optionsUrl) return undefined;
    const timer = window.setTimeout(() => setServerQuery(search.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search, optionsUrl]);

  const { data: queryResult, isLoading } = useQuery<{ items: Manager[]; truncated: boolean }>({
    queryKey: ['users', 'approvers', optionsUrl ?? currentUserId, optionsUrl ? serverQuery : ''],
    queryFn: async () => {
      if (optionsUrl) {
        const res = await api.get(optionsUrl, { params: { q: serverQuery || undefined } });
        const rows = Array.isArray(res?.data) ? (res.data as Array<{ id: string; fullName: string; jobTitle: string; department?: string; site?: string }>) : [];
        const truncated = headerOf(res?.headers, 'x-approver-truncated')?.toLowerCase() === 'true';
        return {
          items: rows.map((row) => ({ ...row, department: row.department ? { name: row.department } : undefined })),
          truncated,
        };
      }
      const url = currentUserId
        ? `/users/approvers?exclude=${currentUserId}`
        : '/users/approvers';
      const { data } = await api.get(url);
      return { items: Array.isArray(data) ? data : [], truncated: false };
    },
  });
  const managers = queryResult?.items ?? [];
  const truncated = Boolean(queryResult?.truncated);

  const filtered = useMemo(
    () => (optionsUrl
      ? managers
      : managers.filter(m =>
        `${m.fullName} ${m.jobTitle ?? ''}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      )),
    [managers, search, optionsUrl],
  );

  // The pick is remembered on its own: a later search that no longer lists this person must not blank the field.
  const pickedRef = useRef<Manager | undefined>(undefined);
  const listed = managers.find(m => m.id === selectedId);
  if (listed) pickedRef.current = listed;
  if (!selectedId) pickedRef.current = undefined;
  const selectedManager = listed ?? (pickedRef.current?.id === selectedId ? pickedRef.current : undefined);

  return (
    <div className="space-y-2">
      <span id={labelId} className="block text-sm font-semibold text-foreground">
        {label} {required && <span className="text-destructive">*</span>}
      </span>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-labelledby={labelId}
            className="h-auto min-h-11 w-full justify-between rounded-xl px-4 py-2 transition-colors hover:border-primary/30"
          >
            {selectedManager ? (
              <span className="flex flex-col items-start overflow-hidden">
                <span className="w-full truncate text-left text-sm font-bold text-foreground">
                  {selectedManager.fullName}
                </span>
                <span className="w-full truncate text-left text-xs text-muted-foreground">
                  {selectedManager.jobTitle}
                  {selectedManager.department?.name
                    ? ` • ${selectedManager.department.name}`
                    : ''}
                </span>
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">{placeholder}</span>
            )}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>

        <PopoverContent className="w-[var(--radix-popover-trigger-width)] rounded-xl border-border p-2 shadow-lg">
          <Input
            placeholder="Cari nama atau jabatan…"
            aria-label="Cari atasan"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="mb-2 h-9 rounded-xl"
            autoFocus
          />

          <div className="max-h-60 overflow-y-auto">
            {!isLoading && truncated && (
              <p className="px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                30 hasil pertama. Perjelas nama atau jabatan.
              </p>
            )}
            {isLoading && (
              <div className="space-y-1 p-1">
                {Array.from({ length: 3 }, (_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
                ))}
              </div>
            )}
            {!isLoading && filtered.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {search ? 'Tidak ada atasan yang cocok.' : 'Belum ada atasan terdaftar.'}
              </p>
            )}
            {clearLabel && !search && (
              <button
                type="button"
                onClick={() => { onSelect(''); setOpen(false); }}
                className="flex w-full items-center justify-between rounded-xl p-3 text-left text-sm text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {clearLabel}
                <Check className={cn('h-4 w-4 text-primary', selectedId ? 'opacity-0' : 'opacity-100')} />
              </button>
            )}
            {filtered.map(manager => (
              <button
                key={manager.id}
                type="button"
                onClick={() => {
                  onSelect(manager.id);
                  setOpen(false);
                  setSearch('');
                }}
                className="flex w-full items-center gap-3 rounded-xl p-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <User size={16} aria-hidden="true" />
                </span>
                <span className="flex flex-1 flex-col overflow-hidden">
                  <span className="truncate text-sm font-bold text-foreground">{manager.fullName}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[manager.jobTitle, manager.department?.name, manager.site].filter(Boolean).join(' • ')}
                  </span>
                </span>
                <Check
                  className={cn(
                    'ml-auto h-4 w-4 text-primary',
                    selectedId === manager.id ? 'opacity-100' : 'opacity-0',
                  )}
                />
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
};