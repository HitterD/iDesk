import { Download, Upload, Layers, UserPlus, RefreshCw, Users, SearchCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResHead } from '@/components/resources/ResourceParts';
import '@/components/management/management.css';

interface AgentManagementHeaderProps {
    onExport: () => void;
    onImport: () => void;
    onSyncSjatr?: () => void;
    isSyncing?: boolean;
    /** Opens the iDesk-vs-HRIS account check (switched-off accounts HRIS still lists as active). */
    onCheckHrisAccounts?: () => void;
    onManagePresets: () => void;
    onAddUser: () => void;
    /** Account buttons (sync, presets, import, export, add) belong to the Pengguna tab only. */
    showAccountActions?: boolean;
}

export function AgentManagementHeader({
    onExport,
    onImport,
    onSyncSjatr,
    isSyncing = false,
    onCheckHrisAccounts,
    onManagePresets,
    onAddUser,
    showAccountActions = true,
}: AgentManagementHeaderProps) {
    return (
        <ResHead icon={Users} tone="navy" title="Agent Management" description="Cari dan kelola akun pengguna, dan pantau kinerja agent support"
            actions={(
                <>
                    {showAccountActions && onSyncSjatr && (
                        <Button variant="soft" onClick={onSyncSjatr} loading={isSyncing} aria-label="Sinkronisasi data user dari SJATR">
                            {!isSyncing && <RefreshCw aria-hidden="true" />}<span className="mg-hide-sm">Sync SJATR</span>
                        </Button>
                    )}
                    {showAccountActions && onCheckHrisAccounts && (
                        <Button variant="soft" onClick={onCheckHrisAccounts} aria-label="Cek status akun dibanding data HRIS">
                            <SearchCheck aria-hidden="true" /><span className="mg-hide-sm">Cek Akun HRIS</span>
                        </Button>
                    )}
                    {showAccountActions && (
                        <>
                            <Button variant="soft" onClick={onManagePresets} title="Manage Permission Presets" aria-label="Manage Permission Presets">
                                <Layers aria-hidden="true" /><span className="mg-hide-sm">Manage Presets</span>
                            </Button>
                            <Button variant="soft" onClick={onImport} aria-label="Import users"><Upload aria-hidden="true" /><span className="mg-hide-sm">Import</span></Button>
                            <Button variant="soft" onClick={onExport} aria-label="Export users"><Download aria-hidden="true" /><span className="mg-hide-sm">Export</span></Button>
                            <Button variant="primary" onClick={onAddUser}><UserPlus aria-hidden="true" />Add User</Button>
                        </>
                    )}
                </>
            )} />
    );
}
