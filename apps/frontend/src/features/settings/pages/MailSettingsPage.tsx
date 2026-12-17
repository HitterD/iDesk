import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SetHead } from '../components/SettingsParts';
import { SetEmpty, SetGroup, SetLine, SetSwitchLine } from '../components/SettingsLayout';
import { SetSaveBar, useReportUnsaved } from '../components/SettingsUnsaved';
import { addressOf, savePayload, useMailSettings, type MailForm } from '../mail/useMailSettings';
import { EmailOutboxGroup } from '../mail/EmailOutboxGroup';

const PRESET = { host: 'mail.kapalapi.co.id', port: 465, secure: true, authRequired: true };

/** The relay rejects any sender other than the signed-in mailbox, at MAIL FROM and again at the From header. */
const Mismatch: React.FC<{ used: string; account: string; stage: string; fix: () => void; fixLabel: string }> = ({ used, account, stage, fix, fixLabel }) => (
    <span className="set-warn" style={{ display: 'block', marginTop: 6 }}>
        Alamat <b>{used}</b> berbeda dengan akun SMTP <b>{account}</b>. Relay seperti mail.kapalapi.co.id menolaknya ({stage}) walau tes koneksi berhasil.{' '}
        <button type="button" className="underline font-medium" onClick={fix}>{fixLabel}</button>
    </span>
);

const SenderLines: React.FC<{ f: MailForm; set: ReturnType<typeof useMailSettings>['set'] }> = ({ f, set }) => {
    const account = addressOf(f.username);
    const header = addressOf(f.fromAddress);
    const envelope = addressOf(f.envelopeFrom) || header;
    return (
        <SetGroup title="Pengirim" sub="Nama tampilan bebas, tapi alamatnya harus sama dengan akun SMTP.">
            <SetLine label="Alamat From" htmlFor="mail-from"
                hint={account && header && header !== account && <Mismatch used={header} account={account} stage="550 saat DATA" fixLabel={`Pakai iDesk Support <${account}>`} fix={() => set('fromAddress', `iDesk Support <${account}>`)} />}>
                <input id="mail-from" className="mg-input" value={f.fromAddress || ''} placeholder={`"iDesk Support" <${account || 'akun@domain'}>`} onChange={(e) => set('fromAddress', e.target.value)} />
            </SetLine>
            <SetLine label="Envelope sender" htmlFor="mail-env" sub="Opsional"
                hint={account && envelope && envelope !== account
                    ? <Mismatch used={envelope} account={account} stage="550 saat MAIL FROM" fixLabel={`Pakai ${account}`} fix={() => set('envelopeFrom', account)} />
                    : <>Alamat untuk perintah <span className="set-mono">MAIL FROM</span>. Kosong berarti sama dengan alamat From.</>}>
                <input id="mail-env" className="mg-input" value={f.envelopeFrom || ''} placeholder={account || ''} onChange={(e) => set('envelopeFrom', e.target.value)} />
            </SetLine>
        </SetGroup>
    );
};

export const MailSettingsPage = () => {
    const m = useMailSettings();
    const [showPass, setShowPass] = useState(false);
    const [testTo, setTestTo] = useState('');
    useReportUnsaved(m.isDirty);
    if (m.isLoading || !m.form) return <SetEmpty>Memuat pengaturan email…</SetEmpty>;
    const f = m.form;
    const applyPreset = () => Object.entries(PRESET).forEach(([k, v]) => m.set(k as keyof MailForm, v as never));

    return (
        <form onSubmit={(e) => { e.preventDefault(); m.save.mutate(savePayload(f)); }}>
            <SetHead title="Email" sub="Server SMTP untuk notifikasi dan balas lewat email." />
            {m.verifyError && <p className="set-warn" style={{ marginBottom: 16 }}>Tersimpan, tapi koneksi SMTP gagal: {m.verifyError}</p>}
            <SetGroup>
                <SetSwitchLine label="Kirim notifikasi lewat email" checked={!!f.enabled} onChange={(v) => m.set('enabled', v)} />
            </SetGroup>
            <EmailOutboxGroup />
            <SetGroup title="Server" actions={<Button type="button" variant="subtle" size="sm" onClick={applyPreset}>Isi untuk mail.kapalapi.co.id</Button>}>
                <SetLine label="Host" htmlFor="mail-host">
                    <input id="mail-host" className="mg-input" value={f.host || ''} placeholder="mail.kapalapi.co.id" onChange={(e) => m.set('host', e.target.value)} />
                </SetLine>
                <SetLine label="Port" htmlFor="mail-port">
                    <input id="mail-port" type="number" className="mg-input" style={{ maxWidth: 120 }} value={f.port ?? 465} onChange={(e) => m.set('port', Number(e.target.value))} />
                </SetLine>
                <SetSwitchLine label="TLS langsung" sub="Biasanya untuk port 465." checked={!!f.secure} onChange={(v) => m.set('secure', v)} />
                <SetSwitchLine label="Pakai login" checked={!!f.authRequired} onChange={(v) => m.set('authRequired', v)} />
                <SetSwitchLine label="Terima sertifikat self-signed" sub="Hanya untuk relay internal." checked={!!f.allowSelfSignedCert} onChange={(v) => m.set('allowSelfSignedCert', v)} />
            </SetGroup>
            <SetGroup title="Akun">
                <SetLine label="Username" htmlFor="mail-user">
                    <input id="mail-user" className="mg-input" autoComplete="off" value={f.username || ''} placeholder="noreply@kapalapi.co.id" onChange={(e) => m.set('username', e.target.value)} />
                </SetLine>
                <SetLine label="Password" htmlFor="mail-pass" sub={f.passwordSet ? 'Kosongkan kalau tidak diganti' : undefined}>
                    <span className="set-input-row">
                        <input id="mail-pass" className="mg-input" autoComplete="new-password" type={showPass ? 'text' : 'password'} value={f.password || ''}
                            placeholder={f.passwordSet ? 'Tersimpan' : ''} onChange={(e) => m.set('password', e.target.value)} />
                        <button type="button" className="res-icon-btn" aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'} onClick={() => setShowPass((v) => !v)}>
                            {showPass ? <EyeOff /> : <Eye />}
                        </button>
                    </span>
                </SetLine>
            </SetGroup>
            <SenderLines f={f} set={m.set} />
            <SetSaveBar isDirty={m.isDirty} saving={m.save.isPending} onCancel={m.reset} saveLabel="Simpan"
                left={<Button type="button" variant="soft" onClick={() => m.verify.mutate(f)} loading={m.verify.isPending}>Tes koneksi</Button>} />
            <SetGroup title="Kirim email tes" sub={m.isDirty ? 'Simpan dulu, karena email tes memakai pengaturan yang tersimpan.' : 'Memakai pengaturan yang tersimpan.'}>
                <SetLine label="Kirim ke" htmlFor="mail-test">
                    <span className="set-input-row">
                        <input id="mail-test" type="email" className="mg-input" value={testTo} placeholder="admin@kapalapi.co.id" onChange={(e) => setTestTo(e.target.value)} />
                        <Button type="button" variant="soft" disabled={!testTo || m.isDirty} loading={m.test.isPending} onClick={() => m.test.mutate(testTo)}>Kirim</Button>
                    </span>
                </SetLine>
            </SetGroup>
        </form>
    );
};

export default MailSettingsPage;
