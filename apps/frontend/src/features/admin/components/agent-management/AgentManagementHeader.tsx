import { ChevronDown, Download, Layers, RefreshCw, SearchCheck, Settings2, Upload, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ResHead } from '@/components/resources/ResourceParts';
import '@/components/management/management.css';

interface AgentManagementHeaderProps {
    onExport: () => void;
    onImport: () => void;
    onSyncSjatr: () => void;
    isSyncing?: boolean;
    /** Opens the iDesk-vs-HRIS account check (switched-off accounts HRIS still lists as active). */
    onCheckHrisAccounts: () => void;
    onManagePresets: () => void;
    onAddUser: () => void;
    /** Account buttons belong to the Pengguna tab only. */
    showAccountActions?: boolean;
}

export function AgentManagementHeader({ onExport, onImport, onSyncSjatr, isSyncing = false, onCheckHrisAccounts, onManagePresets, onAddUser, showAccountActions = true }: AgentManagementHeaderProps) {
    const groups = [
        [
            { icon: RefreshCw, label: 'Sinkron SJATR', hint: 'Ambil user baru dari HRIS', onSelect: onSyncSjatr },
            { icon: SearchCheck, label: 'Cek akun HRIS', hint: 'Cari akun nonaktif yang masih aktif di HRIS', onSelect: onCheckHrisAccounts },
        ],
        [
            { icon: Upload, label: 'Import dari file', hint: 'Tambah banyak user sekaligus', onSelect: onImport },
            { icon: Download, label: 'Export user', hint: 'Sama dengan filter yang sedang tampil', onSelect: onExport },
        ],
        [{ icon: Layers, label: 'Kelola preset', hint: 'Atur halaman mana yang dibuka tiap preset', onSelect: onManagePresets }],
    ];
    return (
        <ResHead icon={Users} tone="navy" title="Pengguna & Agent" description="Cari akun, atur akses, dan pantau beban agent"
            actions={showAccountActions && (
                <>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="soft" loading={isSyncing} aria-label="Kelola data">
                                {!isSyncing && <Settings2 aria-hidden="true" />}<span className="mg-hide-sm">Kelola data</span><ChevronDown className="mg-hide-sm" aria-hidden="true" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" variant="wide" aria-label="Kelola data">
                            {groups.map((items, i) => (
                                <div key={items[0].label} role="group">
                                    {i > 0 && <DropdownMenuSeparator />}
                                    {items.map(({ icon: Icon, label, hint, onSelect }) => (
                                        <DropdownMenuItem key={label} onSelect={onSelect}>
                                            <Icon aria-hidden="true" />
                                            <span className="grid"><span>{label}</span><span className="text-xs font-normal text-muted-foreground">{hint}</span></span>
                                        </DropdownMenuItem>
                                    ))}
                                </div>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <Button variant="primary" onClick={onAddUser}><UserPlus aria-hidden="true" />Tambah user</Button>
                </>
            )} />
    );
}
