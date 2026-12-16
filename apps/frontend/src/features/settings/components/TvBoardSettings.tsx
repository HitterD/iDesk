import { useEffect, useState } from 'react';
import { Copy, Play, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { MgSwitch } from '@/components/management/MgmtParts';
import { ConfirmDialog } from '@/features/admin/components/ConfirmDialog';
import { resolveAudioUrl } from '@/lib/media';
import { SetHead } from './SettingsParts';
import { SetEmpty, SetGroup, SetLine, SetSeg, SetTable, SetTd, SetTr } from './SettingsLayout';
import { RINGTONE_SLOTS, boardUrl, fileName, slotState, type Site } from '../tv-board/tvModel';
import { copyText, useTvSites } from '../tv-board/useTvSites';

type Tv = ReturnType<typeof useTvSites>;
const THEMES = [{ value: 'light' as const, label: 'Terang' }, { value: 'dark' as const, label: 'Gelap' }];
const play = (url: string) => new Audio(resolveAudioUrl(url)).play().catch(() => toast.error('Gagal memutar. Cek apakah file masih ada.'));

const ClosingTime: React.FC<{ site: Site; onSave: (v: string) => void }> = ({ site, onSave }) => {
    const [v, setV] = useState(site.closingTime ?? '');
    useEffect(() => setV(site.closingTime ?? ''), [site.closingTime]);
    return <input type="time" className="mg-input" style={{ maxWidth: 140 }} aria-label="Jam pulang" value={v}
        onChange={(e) => setV(e.target.value)} onBlur={() => v !== (site.closingTime ?? '') && onSave(v)} />;
};

const BoardGroup: React.FC<{ site: Site; tv: Tv; onAskNew: () => void; onAskRevoke: () => void }> = ({ site, tv, onAskNew, onAskRevoke }) => {
    const busy = tv.busyId === site.id;
    return (
        <SetGroup title="Layar">
            <SetLine label="Link layar" sub="Buka di browser TV. Tidak perlu login.">
                {site.tvToken ? (
                    <span className="set-input-row" style={{ alignItems: 'center' }}>
                        <span className="set-mono truncate" style={{ flex: 1 }} title={boardUrl(site.tvToken)}>{boardUrl(site.tvToken)}</span>
                        <button type="button" className="res-icon-btn" aria-label="Salin link" onClick={() => copyText(boardUrl(site.tvToken!))}><Copy /></button>
                        <Button variant="subtle" size="sm" onClick={onAskNew} disabled={busy}>Ganti link</Button>
                        <Button variant="subtle" size="sm" onClick={onAskRevoke} disabled={busy}>Cabut</Button>
                    </span>
                ) : (
                    <span className="set-input-row" style={{ alignItems: 'center' }}>
                        <span className="text-ink-3" style={{ flex: 1 }}>Belum ada link</span>
                        <Button variant="soft" size="sm" onClick={() => tv.newToken(site.id)} loading={busy}>Buat link</Button>
                    </span>
                )}
            </SetLine>
            <SetLine label="Tema" sub="Bawaan layar. Tiap TV masih bisa menggantinya sendiri.">
                <SetSeg label="Tema board" value={site.tvTheme ?? 'light'} options={THEMES} disabled={busy} onChange={(v) => tv.setTheme(site.id, v)} />
            </SetLine>
            <SetLine label="Tiket tim Dev" sub="Tampilkan tiket Oracle/K2, Web Dev dan Mobile Dev dari semua site di layar ini. Layar site lain hanya menampilkan tiket Support miliknya." end>
                <MgSwitch checked={Boolean(site.tvShowsDevTickets)} disabled={busy} label="Tampilkan tiket tim Dev semua site" onChange={(v) => tv.setDevTickets(site.id, v)} />
            </SetLine>
            <SetLine label="Jam pulang" sub="Suara jam pulang berbunyi di jam ini.">
                <ClosingTime site={site} onSave={(v) => tv.setClosing(site.id, v)} />
            </SetLine>
        </SetGroup>
    );
};

const SoundsGroup: React.FC<{ site: Site; tv: Tv }> = ({ site, tv }) => (
    <SetGroup flush title="Suara" sub="Berbunyi per divisi saat tiket masuk, saat mulai dikerjakan, dan di jam pulang.">
        <SetTable cols="150px minmax(200px,1fr) 112px" head={['Kejadian', 'Suara', '']} label="Suara TV board">
            {RINGTONE_SLOTS.map((cfg) => {
                const s = slotState(site, cfg);
                return (
                    <SetTr key={cfg.slot}>
                        <SetTd label="Kejadian" main>{cfg.label}</SetTd>
                        <SetTd label="Suara">
                            {s.url ? (
                                <span className="set-two"><span>{s.inherits ? 'Kustom umum' : 'Kustom'}</span><small title={s.url}>{fileName(s.url)}</small></span>
                            ) : <span className="text-ink-3">{cfg.defaultLabel}</span>}
                        </SetTd>
                        <SetTd end>
                            <button type="button" className="res-icon-btn" aria-label={`Putar suara ${cfg.label}`} onClick={() => play(s.playUrl)}><Play /></button>
                            <label className="res-icon-btn" title={`Unggah suara ${cfg.label}`} style={{ cursor: 'pointer' }}>
                                <Upload />
                                <input type="file" accept="audio/*" className="sr-only" aria-label={`Unggah suara ${cfg.label}`}
                                    onChange={(e) => { const f = e.target.files?.[0]; if (f) tv.upload(site.id, cfg.slot, f); e.target.value = ''; }} />
                            </label>
                            {s.url && (
                                <button type="button" className="res-icon-btn" disabled={tv.busyId === site.id} onClick={() => tv.clear(site.id, s.clearSlot)}
                                    title={s.inherits ? 'Hapus kustom umum (berlaku untuk semua divisi yang belum punya suara sendiri)' : 'Hapus kustom (kembali ke bawaan)'}
                                    aria-label={s.inherits ? 'Hapus kustom umum' : `Hapus suara kustom ${cfg.label}`}><Trash2 /></button>
                            )}
                        </SetTd>
                    </SetTr>
                );
            })}
        </SetTable>
    </SetGroup>
);

export function TvBoardSettings() {
    const tv = useTvSites();
    const [siteId, setSiteId] = useState<string>('');
    const [ask, setAsk] = useState<'new' | 'revoke' | null>(null);
    const site = tv.sites.find((s) => s.id === siteId) ?? tv.sites[0];

    if (tv.loading) return <SetEmpty>Memuat site…</SetEmpty>;
    return (
        <div>
            <SetHead title="TV Board" sub="Antrian kanban per site untuk layar TV."
                actions={tv.sites.length > 1 && <SetSeg label="Site" value={site?.id ?? ''} onChange={setSiteId} options={tv.sites.map((s) => ({ value: s.id, label: s.code }))} />} />
            {!site ? <SetEmpty>Belum ada site.</SetEmpty> : (
                <>
                    <p className="set-note" style={{ margin: '-4px 0 12px' }}>{site.code} · {site.name}</p>
                    <BoardGroup site={site} tv={tv} onAskNew={() => setAsk('new')} onAskRevoke={() => setAsk('revoke')} />
                    <SoundsGroup site={site} tv={tv} />
                    <ConfirmDialog isOpen={ask !== null} onClose={() => setAsk(null)} variant={ask === 'revoke' ? 'danger' : 'warning'}
                        title={ask === 'revoke' ? 'Cabut link TV board?' : 'Ganti link TV board?'}
                        message={ask === 'revoke' ? `Layar yang memakai link ${site.code} sekarang langsung berhenti tampil.` : `Link lama ${site.code} berhenti bekerja. Layar TV perlu dibuka ulang dengan link baru.`}
                        confirmText={ask === 'revoke' ? 'Cabut' : 'Ganti link'}
                        onConfirm={() => { if (ask === 'revoke') tv.revoke(site.id); else tv.newToken(site.id); setAsk(null); }} />
                </>
            )}
        </div>
    );
}
