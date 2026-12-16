import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { SetGroup, SetLine, SetSeg } from '@/features/settings/components/SettingsLayout';
import type { IpDraft, IpWhitelistEntry } from './ipModel';
import { EMPTY_IP, SCOPE_OPTIONS, TYPE_OPTIONS, draftFromEntry, typeOf } from './ipModel';

interface Props { open: boolean; entry: IpWhitelistEntry | null; saving: boolean; onClose: () => void; onSave: (d: IpDraft) => void }

export const IpRuleDialog: React.FC<Props> = ({ open, entry, saving, onClose, onSave }) => {
    const [d, setD] = useState<IpDraft>(EMPTY_IP);
    useEffect(() => { if (open) setD(entry ? draftFromEntry(entry) : EMPTY_IP); }, [open, entry]);
    const patch = (p: Partial<IpDraft>) => setD((x) => ({ ...x, ...p }));
    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="tm-dialog">
                <DialogHeader>
                    <DialogTitle>{entry ? `Ubah aturan ${entry.name}` : 'Tambah aturan IP'}</DialogTitle>
                    <DialogDescription>Akses dari alamat ini diizinkan sesuai cakupannya.</DialogDescription>
                </DialogHeader>
                <form id="ip-form" onSubmit={(e) => { e.preventDefault(); onSave(d); }}>
                    <SetGroup>
                        <SetLine label="Nama" htmlFor="ip-name">
                            <input id="ip-name" className="mg-input" required value={d.name} placeholder="Jaringan kantor SPJ" onChange={(e) => patch({ name: e.target.value })} />
                        </SetLine>
                        <SetLine label="Bentuk alamat">
                            <SetSeg label="Bentuk alamat" value={d.type} onChange={(type) => patch({ type })} options={TYPE_OPTIONS} />
                        </SetLine>
                        <SetLine label="Alamat IP" htmlFor="ip-addr" hint={`Contoh: ${typeOf(d.type).example}`}>
                            <input id="ip-addr" className="mg-input font-mono" required value={d.ipAddress} placeholder={typeOf(d.type).example}
                                onChange={(e) => patch({ ipAddress: e.target.value })} />
                        </SetLine>
                        <SetLine label="Berlaku untuk" hint={SCOPE_OPTIONS.find((s) => s.value === d.scope)?.desc}>
                            <SetSeg label="Berlaku untuk" value={d.scope} onChange={(scope) => patch({ scope })} options={SCOPE_OPTIONS} />
                        </SetLine>
                        <SetLine label="Catatan" htmlFor="ip-desc" sub="Opsional">
                            <input id="ip-desc" className="mg-input" value={d.description} onChange={(e) => patch({ description: e.target.value })} />
                        </SetLine>
                        <SetLine label="Berakhir" htmlFor="ip-exp" sub="Opsional" hint="Kosong berarti berlaku terus.">
                            <input id="ip-exp" type="date" className="mg-input" value={d.expiresAt} onChange={(e) => patch({ expiresAt: e.target.value })} />
                        </SetLine>
                        <SetLine label="Aktif" end>
                            <MgSwitch checked={d.isActive} onChange={(isActive) => patch({ isActive })} label="Aturan aktif" />
                        </SetLine>
                    </SetGroup>
                </form>
                <DialogFooter>
                    <Button variant="subtle" onClick={onClose}>Batal</Button>
                    <Button type="submit" form="ip-form" variant="primary" loading={saving}>{entry ? 'Simpan perubahan' : 'Tambah aturan'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
