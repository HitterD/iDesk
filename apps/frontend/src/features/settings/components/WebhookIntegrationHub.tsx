import React, { useMemo, useState } from 'react';
import { Copy, Download, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SetHead } from './SettingsParts';
import { SetGroup, SetLine, SetSeg, SetStatus, SetTable, SetTd, SetTr } from './SettingsLayout';
import {
    DISPLAY_OPTIONS, LANG_OPTIONS, NOTIFY_URL, PAYLOAD_FIELDS, PRESETS, PRIORITY_OPTIONS,
    buildPayload, formFromPreset, presetById, snippet, type CodeLang, type WebhookForm,
} from '../webhook/webhookModel';
import { useNotifier, type NotifierState } from '../webhook/useNotifier';

const STATE_TEXT: Record<NotifierState, [React.ComponentProps<typeof SetStatus>['tone'], string]> = {
    checking: ['gray', 'Memeriksa…'],
    on: ['green', 'Terhubung'],
    off: ['orange', 'Belum berjalan di komputer ini'],
};

type Set = <K extends keyof WebhookForm>(k: K, v: WebhookForm[K]) => void;

const Field: React.FC<{ id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string }> = ({ id, label, value, onChange, placeholder }) => (
    <SetLine label={label} htmlFor={id}>
        <input id={id} className="mg-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </SetLine>
);

const TestForm: React.FC<{ form: WebhookForm; set: Set }> = ({ form, set }) => (
    <>
        <Field id="wh-app" label="Aplikasi" value={form.app} onChange={(v) => set('app', v)} placeholder="Santos ERP" />
        <Field id="wh-title" label="Judul" value={form.title} onChange={(v) => set('title', v)} />
        <SetLine label="Pesan" htmlFor="wh-msg" wide>
            <textarea id="wh-msg" className="mg-input" rows={3} value={form.message} onChange={(e) => set('message', e.target.value)} />
        </SetLine>
        <Field id="wh-from" label="Dari" value={form.from} onChange={(v) => set('from', v)} />
        <Field id="wh-to" label="Kepada" value={form.to} onChange={(v) => set('to', v)} />
        <Field id="wh-subject" label="Subjek" value={form.subject} onChange={(v) => set('subject', v)} />
        <Field id="wh-url" label="Link saat diklik" value={form.url} onChange={(v) => set('url', v)} placeholder="https://" />
        <SetLine label="Tampilan">
            <SetSeg label="Tampilan" value={form.display} options={DISPLAY_OPTIONS} onChange={(v) => set('display', v)} />
        </SetLine>
        <SetLine label="Prioritas">
            <SetSeg label="Prioritas" value={form.priority} options={PRIORITY_OPTIONS} onChange={(v) => set('priority', v)} />
        </SetLine>
        <SetLine label="Lampiran" sub="Sertakan satu file contoh di popup.">
            <label className="set-check"><input type="checkbox" className="mg-check" checked={form.attachment} onChange={(e) => set('attachment', e.target.checked)} /> Sertakan contoh lampiran</label>
        </SetLine>
    </>
);

export const WebhookIntegrationHub: React.FC = () => {
    const notifier = useNotifier();
    const [presetId, setPresetId] = useState(PRESETS[0].id);
    const [form, setForm] = useState<WebhookForm>(() => formFromPreset(PRESETS[0]));
    const [lang, setLang] = useState<CodeLang>('fetch');
    const set: Set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
    const payload = useMemo(() => buildPayload(form, presetId), [form, presetId]);
    const code = useMemo(() => snippet(lang, payload), [lang, payload]);
    const downloadUrl = `${import.meta.env.VITE_API_URL || ''}/v1/notifications/desktop-app/download`;
    const [tone, text] = STATE_TEXT[notifier.state];

    const pickPreset = (id: string) => { setPresetId(id); setForm(formFromPreset(presetById(id))); };
    const copy = () => navigator.clipboard.writeText(code).then(() => toast.success('Kode disalin'), () => toast.error('Gagal menyalin kode'));

    return (
        <div>
            <SetHead title="Desktop & Webhook" sub="Aplikasi SJA Notifier menampilkan notifikasi Windows dari iDesk dan dari aplikasi internal lain."
                actions={<a href={downloadUrl} download="SJANotifier-Setup.zip" className="idesk-btn is-soft"><Download aria-hidden="true" />Unduh installer</a>} />
            <SetGroup title="Notifier di komputer ini"
                actions={<Button variant="subtle" size="sm" onClick={notifier.check} disabled={notifier.state === 'checking'}><RefreshCw aria-hidden="true" />Cek lagi</Button>}>
                <SetLine label="Status"><SetStatus tone={tone}>{text}{notifier.state === 'on' && notifier.version ? ` · versi ${notifier.version}` : ''}</SetStatus></SetLine>
                <SetLine label="Alamat webhook" sub="Hanya bisa dipanggil dari komputer yang sama."><span className="set-mono">POST {NOTIFY_URL}</span></SetLine>
            </SetGroup>
            <SetGroup title="Kirim notifikasi uji" sub="Isi contoh, lalu kirim ke notifier di komputer ini."
                actions={<SetSeg label="Contoh" value={presetId} options={PRESETS.map((p) => ({ value: p.id, label: p.label }))} onChange={pickPreset} />}>
                <TestForm form={form} set={set} />
                <div className="set-form-foot">
                    <Button variant="primary" onClick={() => notifier.send(payload)} loading={notifier.sending}><Send aria-hidden="true" />Kirim ke desktop</Button>
                </div>
            </SetGroup>
            <SetGroup title="Kode integrasi" sub="Kode untuk notifikasi di atas. Jalankan dari komputer yang sama dengan notifier."
                actions={<><SetSeg label="Bahasa" value={lang} options={LANG_OPTIONS} onChange={setLang} /><Button variant="subtle" size="sm" onClick={copy}><Copy aria-hidden="true" />Salin</Button></>}>
                <pre className="set-code">{code}</pre>
            </SetGroup>
            <SetGroup flush title="Isi payload">
                <SetTable cols="120px 80px 80px minmax(200px,1fr)" head={['Field', 'Tipe', 'Wajib', 'Keterangan']} label="Isi payload webhook">
                    {PAYLOAD_FIELDS.map(([name, type, req, desc]) => (
                        <SetTr key={name}>
                            <SetTd label="Field" main><span className="set-mono">{name}</span></SetTd>
                            <SetTd label="Tipe"><span className="set-mono">{type}</span></SetTd>
                            <SetTd label="Wajib">{req ? 'Ya' : 'Tidak'}</SetTd>
                            <SetTd label="Keterangan">{desc}</SetTd>
                        </SetTr>
                    ))}
                </SetTable>
            </SetGroup>
        </div>
    );
};

export default WebhookIntegrationHub;
