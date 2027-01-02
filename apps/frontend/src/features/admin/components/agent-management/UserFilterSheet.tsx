import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { ROLE_MENU } from './RolePicker';
import { getRoleLabel } from './agent-types';
import type { RoleFilter } from './useAgentPageParams';
import type { SortDirection, UserSortKey } from './user-views';

const SORT_CHOICES: ReadonlyArray<{ sort: UserSortKey; dir: SortDirection; label: string }> = [
    { sort: 'fullName', dir: 'ASC', label: 'Nama A sampai Z' },
    { sort: 'lastActiveAt', dir: 'DESC', label: 'Login paling baru' },
    { sort: 'lastActiveAt', dir: 'ASC', label: 'Paling lama tidak login' },
    { sort: 'access', dir: 'ASC', label: 'Akses paling tinggi' },
    { sort: 'site', dir: 'ASC', label: 'Site' },
];
const sortValue = (sort: UserSortKey, dir: SortDirection) => `${sort}:${dir}`;

interface UserFilterSheetProps {
    open: boolean;
    onClose: () => void;
    sites: readonly { code: string; name: string }[];
    site: string;
    isSiteLocked: boolean;
    role: RoleFilter;
    sort: UserSortKey;
    sortDirection: SortDirection;
    total: number;
    onChange: (changes: { site?: string; role?: string; sort?: UserSortKey; dir?: SortDirection }) => void;
    onReset: () => void;
}

/** Site, role and order on a phone, where the list has no column heads to sort by. */
export function UserFilterSheet({ open, onClose, sites, site, isSiteLocked, role, sort, sortDirection, total, onChange, onReset }: UserFilterSheetProps) {
    const current = sortValue(sort, sortDirection);
    const isListed = SORT_CHOICES.some((choice) => sortValue(choice.sort, choice.dir) === current);
    return (
        <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
            <SheetContent side="bottom" className="mg-u-sheet">
                <div>
                    <SheetTitle>Filter dan urutan</SheetTitle>
                    <SheetDescription className="sr-only">Saring daftar user menurut site dan role, dan pilih urutannya.</SheetDescription>
                </div>
                <label>Site
                    <select className="mg-u-select" value={site} disabled={isSiteLocked} onChange={(e) => onChange({ site: e.target.value })}>
                        {sites.map((s) => <option key={s.code} value={s.code}>{s.code === 'ALL' ? 'Semua site' : `${s.code} · ${s.name}`}</option>)}
                    </select>
                </label>
                <label>Role
                    <select className="mg-u-select" value={role} onChange={(e) => onChange({ role: e.target.value })}>
                        <option value="ALL">Semua role</option>
                        {ROLE_MENU.flatMap(({ roles }) => roles).map((r) => <option key={r} value={r}>{getRoleLabel(r)}</option>)}
                    </select>
                </label>
                <label>Urutkan
                    <select className="mg-u-select" value={current} onChange={(e) => {
                        const choice = SORT_CHOICES.find((c) => sortValue(c.sort, c.dir) === e.target.value);
                        if (choice) onChange({ sort: choice.sort, dir: choice.dir });
                    }}>
                        {!isListed && <option value={current}>Urutan kolom</option>}
                        {SORT_CHOICES.map((choice) => <option key={choice.label} value={sortValue(choice.sort, choice.dir)}>{choice.label}</option>)}
                    </select>
                </label>
                <div className="mg-u-dlg-foot">
                    <Button variant="soft" onClick={onReset}>Reset</Button>
                    <Button variant="primary" onClick={onClose}>Lihat {total.toLocaleString('id-ID')} user</Button>
                </div>
            </SheetContent>
        </Sheet>
    );
}
