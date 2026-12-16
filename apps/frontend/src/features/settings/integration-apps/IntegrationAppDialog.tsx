import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SetChecks, SetGroup, SetLine } from '../components/SettingsLayout';
import { Button } from '@/components/ui/button';
import { APP_COLORS, colorForSource, type AppColor } from '@/components/ui/ExternalSourceBadge';
import { PERMISSIONS, useApiModules, type AppPermission, type IntegrationApp, type IntegrationAppInput } from './api';

const CLIENT_ID_PATTERN = /^[a-z][a-z0-9-]{1,19}$/;
const RESERVED = ['ipop', 'web', 'email', 'telegram', 'api', 'idesk'];
const DEFAULT_PERMISSIONS: AppPermission[] = ['tickets:create', 'tickets:read', 'messages:read', 'messages:write'];
const COLOR_LABELS: Record<AppColor, string> = {
    blue: 'Biru', sky: 'Langit', teal: 'Teal', amber: 'Kuning', orange: 'Oranye', red: 'Merah', pink: 'Merah muda', slate: 'Abu-abu',
};

interface IntegrationAppDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Editing an existing app; undefined to add one. */
    app?: IntegrationApp;
    saving: boolean;
    onSubmit: (input: IntegrationAppInput) => void;
}

/** Add or edit a connected app: who it is, which modules it may file into, what it may do, where events go. */
export const IntegrationAppDialog: React.FC<IntegrationAppDialogProps> = ({ open, onOpenChange, app, saving, onSubmit }) => {
    const { data: modules = [] } = useApiModules();
    const [name, setName] = useState('');
    const [clientId, setClientId] = useState('');
    const [description, setDescription] = useState('');
    const [picked, setPicked] = useState<string[]>([]);
    const [permissions, setPermissions] = useState<AppPermission[]>(DEFAULT_PERMISSIONS);
    const [webhookUrl, setWebhookUrl] = useState('');
    /** null = automatic (derived from the client id). */
    const [color, setColor] = useState<AppColor | null>(null);

    useEffect(() => {
        if (!open) return;
        setName(app?.name ?? '');
        setClientId(app?.clientId ?? '');
        setDescription(app?.description ?? '');
        setPicked(app?.modules ?? []);
        setPermissions(app?.permissions ?? DEFAULT_PERMISSIONS);
        setWebhookUrl(app?.webhookUrl ?? '');
        setColor(app?.color ?? null);
    }, [open, app]);

    const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
    const clientIdError = !app && clientId && (!CLIENT_ID_PATTERN.test(clientId) ? '2–20 huruf kecil, angka atau "-", diawali huruf'
        : RESERVED.includes(clientId) ? 'Nama ini dipakai sistem' : '');
    const webhookError = webhookUrl && !/^https?:\/\/\S+$/.test(webhookUrl.trim()) ? 'Harus diawali http:// atau https://' : '';
    const valid = name.trim().length >= 2 && (app || (clientId && !clientIdError)) && picked.length > 0 && permissions.length > 0 && !webhookError;

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (!valid) return;
        onSubmit({
            ...(app ? {} : { clientId }),
            name: name.trim(),
            description: description.trim() || null,
            color,
            modules: picked,
            permissions,
            webhookUrl: webhookUrl.trim() || null,
        });
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="tm-dialog">
                <DialogHeader>
                    <DialogTitle>{app ? `Ubah ${app.name}` : 'Tambah aplikasi'}</DialogTitle>
                    <DialogDescription>Aplikasi ini bisa membuat dan memantau tiket lewat API, hanya di modul dan fitur yang Anda centang.</DialogDescription>
                </DialogHeader>
                <form id="iapp-form" onSubmit={submit}>
                    <SetGroup title="Identitas">
                        <SetLine label="Nama aplikasi" htmlFor="iapp-name">
                            <input id="iapp-name" className="mg-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. EBBK" maxLength={100} autoFocus />
                        </SetLine>
                        <SetLine label="Client ID" htmlFor="iapp-cid" error={clientIdError || undefined}
                            hint={clientIdError ? undefined : app ? 'Tidak bisa diubah.' : 'Dikirim di header x-idesk-client-id, juga jadi label sumber tiket.'}>
                            <input id="iapp-cid" className="mg-input font-mono" value={clientId} onChange={(e) => setClientId(e.target.value.toLowerCase())}
                                placeholder="mis. ebbk" maxLength={20} disabled={Boolean(app)} aria-invalid={Boolean(clientIdError)} />
                        </SetLine>
                        <SetLine label="Keterangan" htmlFor="iapp-desc" sub="Opsional.">
                            <input id="iapp-desc" className="mg-input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="mis. Tiket Web Developer dari aplikasi E-BBK" maxLength={300} />
                        </SetLine>
                        <SetLine label="Warna label" sub="Label sumber di daftar tiket.">
                            <div className="tm-pickers" role="radiogroup" aria-label="Warna label">
                                <button type="button" role="radio" aria-checked={color === null} title="Otomatis" className="tm-pick" style={{ width: 'auto', padding: '0 8px' }} onClick={() => setColor(null)}>Otomatis</button>
                                {APP_COLORS.map((value) => (
                                    <button key={value} type="button" role="radio" aria-checked={color === value} aria-label={COLOR_LABELS[value]}
                                        title={COLOR_LABELS[value]} className="tm-pick" onClick={() => setColor(value)}>
                                        <span className="iapp-swatch" data-src={value} aria-hidden="true" />
                                    </button>
                                ))}
                                <span className="src-badge" data-src={color ?? colorForSource(clientId || name || 'app')}><i aria-hidden="true" />{name.trim() || 'Nama aplikasi'}</span>
                            </div>
                        </SetLine>
                    </SetGroup>
                    <SetGroup title="Akses">
                        <SetLine label="Modul" sub="Hanya modul yang didukung API tiket.">
                            <SetChecks label="Modul yang boleh dipakai" value={picked} onToggle={(v) => setPicked(toggle(picked, v))}
                                options={modules.map((m) => ({ value: m.slug, label: m.name }))} />
                        </SetLine>
                        <SetLine label="Fitur">
                            <SetChecks stacked label="Fitur yang diizinkan" value={permissions} onToggle={(v) => setPermissions(toggle(permissions, v as AppPermission))}
                                options={PERMISSIONS.map((p) => ({ value: p.value, label: p.label, desc: p.hint }))} />
                        </SetLine>
                        <SetLine label="URL webhook" htmlFor="iapp-hook" error={webhookError || undefined}
                            hint={webhookError ? undefined : 'iDesk mengirim perubahan status, PIC dan chat ke URL ini, bertanda tangan. Kosongkan bila tidak perlu.'}>
                            <input id="iapp-hook" className="mg-input font-mono" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)}
                                placeholder="https://ebbk.santos.co.id/api/idesk/webhook" aria-invalid={Boolean(webhookError)} />
                        </SetLine>
                    </SetGroup>
                </form>
                <DialogFooter>
                    <Button type="button" variant="subtle" onClick={() => onOpenChange(false)}>Batal</Button>
                    <Button type="submit" form="iapp-form" variant="primary" disabled={!valid} loading={saving}>{app ? 'Simpan' : 'Tambah & buat secret'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
