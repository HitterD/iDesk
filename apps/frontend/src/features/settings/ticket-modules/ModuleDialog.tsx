import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { ModuleAssigneePicker } from '@/features/settings/components/ModuleAssigneePicker';
import { SetChecks, SetGroup, SetLine } from '@/features/settings/components/SettingsLayout';
import { SERVICE_SCOPES, SERVICE_SCOPE_LABELS, type ServiceScope } from '@/lib/constants/service-scope';
import type { TicketModule } from '@/types/ticket.types';
import { ALL_HANDLING_TEAMS, ALL_ROLES, ICON_MAP, MODULE_HUE, draftFromModule, emptyDraft, hueStyle, slugify, toggleIn, type ModuleDraft } from './moduleModel';

interface ModuleDialogProps {
    open: boolean;
    module: TicketModule | null;
    saving: boolean;
    onClose: () => void;
    onSave: (draft: ModuleDraft) => void;
}

type Patch = (p: Partial<ModuleDraft>) => void;

const IdentityGroup: React.FC<{ draft: ModuleDraft; isNew: boolean; patch: Patch }> = ({ draft, isNew, patch }) => (
    <SetGroup title="Identitas">
        <SetLine label="Nama modul" htmlFor="tm-name">
            <input id="tm-name" className="mg-input" required value={draft.name} placeholder="Contoh: Network & Infrastructure"
                onChange={(e) => patch(isNew ? { name: e.target.value, slug: slugify(e.target.value) } : { name: e.target.value })} />
        </SetLine>
        <SetLine label="Slug URL" htmlFor="tm-slug" sub="Huruf kecil, angka dan tanda hubung.">
            <input id="tm-slug" className="mg-input font-mono" required value={draft.slug} placeholder="network-infra"
                onChange={(e) => patch({ slug: e.target.value })} />
        </SetLine>
        <SetLine label="Deskripsi" htmlFor="tm-desc">
            <textarea id="tm-desc" className="mg-input" rows={2} style={{ height: 'auto', paddingTop: 8, paddingBottom: 8 }}
                value={draft.description} placeholder="Untuk apa antrian ini" onChange={(e) => patch({ description: e.target.value })} />
        </SetLine>
        <SetLine label="Lingkup departemen" htmlFor="module-scope" hint="Hanya agent dari lingkup ini yang bisa ditugaskan, manual maupun otomatis.">
            <select id="module-scope" className="mg-input" value={draft.scope} onChange={(e) => patch({ scope: e.target.value as ServiceScope })}>
                {SERVICE_SCOPES.map((s) => <option key={s} value={s}>{SERVICE_SCOPE_LABELS[s]}</option>)}
            </select>
        </SetLine>
        <SetLine label="Ikon">
            <div className="tm-pickers" role="radiogroup" aria-label="Ikon modul">
                {Object.entries(ICON_MAP).map(([key, Icon]) => (
                    <button key={key} type="button" role="radio" aria-checked={draft.icon === key} aria-label={key} title={key}
                        className="tm-pick" onClick={() => patch({ icon: key })}>
                        <Icon />
                    </button>
                ))}
            </div>
        </SetLine>
        <SetLine label="Warna">
            <div className="tm-pickers" role="radiogroup" aria-label="Warna modul">
                {Object.keys(MODULE_HUE).map((key) => (
                    <button key={key} type="button" role="radio" aria-checked={draft.color === key} aria-label={key} title={key}
                        className="tm-pick" style={hueStyle(key)} onClick={() => patch({ color: key })}>
                        <span className="tm-swatch" />
                    </button>
                ))}
            </div>
        </SetLine>
    </SetGroup>
);

const SourceGroup: React.FC<{ draft: ModuleDraft; patch: Patch }> = ({ draft, patch }) => (
    <SetGroup title="Sumber tiket">
        <SetLine label="Tim penanganan">
            <SetChecks label="Tim penanganan" stacked options={ALL_HANDLING_TEAMS} value={draft.handlingTeams}
                onToggle={(v) => patch({ handlingTeams: toggleIn(draft.handlingTeams, v) })} />
        </SetLine>
        <SetLine label="Kategori" htmlFor="tm-cats" sub="Opsional" hint="Pisahkan dengan koma. Tiket dengan kategori ini ikut masuk ke antrian modul.">
            <input id="tm-cats" className="mg-input" value={draft.categories} placeholder="Website, Web Portal, API Backend"
                onChange={(e) => patch({ categories: e.target.value })} />
        </SetLine>
    </SetGroup>
);

const AccessGroup: React.FC<{ draft: ModuleDraft; patch: Patch }> = ({ draft, patch }) => (
    <SetGroup title="Akses dan penugasan">
        <SetLine label="Boleh membuka modul">
            <SetChecks label="Peran yang boleh membuka modul" options={ALL_ROLES} value={draft.allowedRoles}
                onToggle={(v) => patch({ allowedRoles: toggleIn(draft.allowedRoles, v) })} />
        </SetLine>
        <SetLine label="Bisa ditugaskan" hint="Hanya akun dengan peran ini yang muncul di pilihan petugas tiket modul ini.">
            <SetChecks label="Peran yang bisa ditugaskan" options={ALL_ROLES.filter((r) => r.value !== 'USER')} value={draft.assigneeRoles}
                onToggle={(v) => patch({ assigneeRoles: toggleIn(draft.assigneeRoles, v) })} />
        </SetLine>
        <SetLine label="Agent tertentu" sub="Opsional" hint="Kalau diisi, hanya agent ini yang bisa ditugaskan. Kosong berarti ikut peran di atas.">
            <ModuleAssigneePicker selectedIds={draft.assigneeUserIds} onChange={(ids) => patch({ assigneeUserIds: ids })} />
        </SetLine>
        <SetLine label="Tugaskan otomatis" sub="Bagi tiket baru ke agent di atas secara bergiliran." end>
            <MgSwitch checked={draft.autoAssignEnabled} onChange={(v) => patch({ autoAssignEnabled: v })} label="Tugaskan otomatis" />
        </SetLine>
        <SetLine label="Aktif" sub="Modul nonaktif tidak tampil di sidebar." end>
            <MgSwitch checked={draft.isActive} onChange={(v) => patch({ isActive: v })} label="Modul aktif" />
        </SetLine>
    </SetGroup>
);

export const ModuleDialog: React.FC<ModuleDialogProps> = ({ open, module, saving, onClose, onSave }) => {
    const [draft, setDraft] = useState<ModuleDraft>(emptyDraft);
    useEffect(() => {
        if (open) setDraft(module ? draftFromModule(module) : emptyDraft());
    }, [open, module]);
    const patch: Patch = (p) => setDraft((d) => ({ ...d, ...p }));

    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="tm-dialog">
                <DialogHeader>
                    <DialogTitle>{module ? `Ubah modul ${module.name}` : 'Tambah modul tiket'}</DialogTitle>
                    <DialogDescription>Antrian tiket khusus yang tampil di sidebar.</DialogDescription>
                </DialogHeader>
                <form id="tm-form" onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
                    <IdentityGroup draft={draft} isNew={!module} patch={patch} />
                    <SourceGroup draft={draft} patch={patch} />
                    <AccessGroup draft={draft} patch={patch} />
                </form>
                <DialogFooter>
                    <Button type="button" variant="subtle" onClick={onClose}>Batal</Button>
                    <Button type="submit" form="tm-form" variant="primary" disabled={saving}>
                        {saving ? 'Menyimpan…' : module ? 'Simpan perubahan' : 'Tambah modul'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
