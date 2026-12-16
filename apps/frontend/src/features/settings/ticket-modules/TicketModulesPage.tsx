import React, { useState } from 'react';
import { Pencil, Plus, Ticket, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import { SetHead } from '@/features/settings/components/SettingsParts';
import { SetEmpty, SetGroup, SetTable, SetTd, SetTr } from '@/features/settings/components/SettingsLayout';
import { DEFAULT_SERVICE_SCOPE } from '@/lib/constants/service-scope';
import type { TicketModule } from '@/types/ticket.types';
import { ModuleDialog } from './ModuleDialog';
import { ICON_MAP, assigneeSummary, hueStyle, teamLabel } from './moduleModel';
import { useModuleActions, useTicketModules } from './useTicketModules';

const COLS = 'minmax(200px,1.6fr) 70px minmax(150px,1.3fr) minmax(140px,1fr) 56px 76px';
const HEAD = ['Modul', 'Lingkup', 'Tim', 'Penugasan', 'Aktif', ''];

interface RowProps {
    mod: TicketModule;
    nameOf: (id: string) => string | undefined;
    onEdit: () => void;
    onDelete: () => void;
    onToggle: (active: boolean) => void;
}

const ModuleRow: React.FC<RowProps> = ({ mod, nameOf, onEdit, onDelete, onToggle }) => {
    const Icon = ICON_MAP[mod.icon] || Ticket;
    const teams = (mod.handlingTeams || []).map(teamLabel);
    return (
        <SetTr muted={!mod.isActive}>
            <SetTd label="Modul" main>
                <span className="tm-name" style={hueStyle(mod.color)}>
                    <Icon />
                    <span className="min-w-0">
                        <b>{mod.name}</b>
                        {mod.isSystem && <span className="tm-tag">Sistem</span>}
                        <small>{mod.slug}</small>
                    </span>
                </span>
            </SetTd>
            <SetTd label="Lingkup">{mod.scope ?? DEFAULT_SERVICE_SCOPE}</SetTd>
            <SetTd label="Tim">{teams.length ? teams.join(', ') : '—'}</SetTd>
            <SetTd label="Penugasan">
                {assigneeSummary(mod, nameOf)}
                {mod.autoAssignEnabled && <span className="tm-tag">otomatis</span>}
            </SetTd>
            <SetTd label="Aktif">
                <MgSwitch checked={mod.isActive} onChange={onToggle} label={`Aktifkan ${mod.name}`} />
            </SetTd>
            <SetTd end>
                <button type="button" className="res-icon-btn" aria-label={`Ubah ${mod.name}`} onClick={onEdit}><Pencil /></button>
                {!mod.isSystem && (
                    <button type="button" className="res-icon-btn" aria-label={`Hapus ${mod.name}`} onClick={onDelete}><Trash2 /></button>
                )}
            </SetTd>
        </SetTr>
    );
};

export const TicketModulesSettingsTab: React.FC = () => {
    const { modules, isLoading, nameOf } = useTicketModules();
    const [editing, setEditing] = useState<TicketModule | null>(null);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [toDelete, setToDelete] = useState<TicketModule | null>(null);
    const { save, remove, setActive } = useModuleActions(() => setDialogOpen(false));

    const openEditor = (mod: TicketModule | null) => { setEditing(mod); setDialogOpen(true); };

    return (
        <div>
            <SetHead
                title="Modul tiket"
                sub="Antrian khusus di sidebar: tim penanganan, kategori, siapa yang boleh membuka dan siapa yang bisa ditugaskan."
                actions={<Button variant="primary" onClick={() => openEditor(null)}><Plus className="h-4 w-4" />Tambah modul</Button>}
            />
            <SetGroup flush title={`${modules.length} modul`}>
                {isLoading ? (
                    <SetEmpty>Memuat modul…</SetEmpty>
                ) : modules.length === 0 ? (
                    <SetEmpty action={<Button variant="soft" size="sm" onClick={() => openEditor(null)}>Tambah modul</Button>}>
                        Belum ada modul tiket.
                    </SetEmpty>
                ) : (
                    <SetTable cols={COLS} head={HEAD} label="Daftar modul tiket">
                        {modules.map((mod) => (
                            <ModuleRow key={mod.id} mod={mod} nameOf={nameOf} onEdit={() => openEditor(mod)}
                                onDelete={() => setToDelete(mod)} onToggle={(active) => setActive.mutate({ id: mod.id, active })} />
                        ))}
                    </SetTable>
                )}
            </SetGroup>
            <ModuleDialog open={dialogOpen} module={editing} saving={save.isPending} onClose={() => setDialogOpen(false)}
                onSave={(draft) => save.mutate({ id: editing?.id, draft })} />
            <ConfirmDialog
                isOpen={toDelete !== null}
                onClose={() => setToDelete(null)}
                onConfirm={() => { if (toDelete) remove.mutate(toDelete.id); setToDelete(null); }}
                title="Hapus modul tiket?"
                message={`Modul "${toDelete?.name ?? ''}" akan dihapus dari sidebar. Tiket di dalamnya tidak ikut terhapus.`}
                confirmText="Hapus"
                variant="danger"
            />
        </div>
    );
};
