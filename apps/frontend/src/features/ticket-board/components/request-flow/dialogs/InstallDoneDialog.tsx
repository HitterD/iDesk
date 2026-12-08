import { Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { SignaturePicker, toSignaturePayload, type SignatureSelection } from '@/components/ui/SignaturePicker';
import { BarcodeScannerModal } from '@/features/hardware-request/components/barcode/BarcodeScannerModal';
import { FlowDialog } from './FlowDialog';
import '../request-flow-handover.css';

export interface InstallItem { id: string; name: string; quantity: number; recipient: string; /** False for accessories: the asset code is optional. Defaults to true. */ assetTracked?: boolean; /** True when the unit may be reported as having no asset code. */ codeWaivable?: boolean }

const CODE_MIN = 4;
const NOTES_MIN = 5;
const PHOTO_BYTES_MAX = 5 * 1024 * 1024;
const CODE_PATTERN = /^[A-Za-z0-9_-]+$/;

/** What is wrong with each asset code (null = fine). Same rules as the backend: 4+ characters, letters, digits, - and _, no repeats. */
export function assetCodeErrors(codes: string[]): Array<string | null> {
    const seen = new Map<string, number>();
    codes.forEach((raw) => { const key = raw.trim().toLowerCase(); if (key) seen.set(key, (seen.get(key) ?? 0) + 1); });
    return codes.map((raw) => {
        const code = raw.trim();
        if (!code) return 'Isi kode aset';
        if ((seen.get(code.toLowerCase()) ?? 0) > 1) return 'Kode ganda';
        if (code.length < CODE_MIN) return `Minimal ${CODE_MIN} karakter`;
        return CODE_PATTERN.test(code) ? null : 'Hanya huruf, angka, - dan _';
    });
}

interface InstallDoneDialogProps {
    open: boolean;
    complete?: boolean;
    directHandover?: boolean;
    withoutRequester?: boolean;
    onClose: () => void;
    signerName: string;
    items: InstallItem[];
    onSubmit: (payload: {
        assets: Array<{ itemId: string; code: string }>;
        noAssetItemIds?: string[];
        signatureData?: string;
        useSavedSignature?: boolean;
        signatureSource?: 'saved' | 'draw' | 'upload';
        saveForNext?: boolean;
        photoUrl?: string;
        notes?: string;
    }) => Promise<unknown>;
}

/** The technician's report: one asset code per installed unit, handover photo, notes, and signature. */
export function InstallDoneDialog({ open, onClose, signerName, items, complete, directHandover, withoutRequester, onSubmit }: InstallDoneDialogProps) {
    const units = useMemo(
        () => items.flatMap((item) => Array.from({ length: item.quantity }, (_, index) => ({ item, index }))),
        [items],
    );
    const [codes, setCodes] = useState<string[]>(() => units.map(() => ''));
    const [noCode, setNoCode] = useState<boolean[]>(() => units.map(() => false));
    const [notes, setNotes] = useState('');
    const [signature, setSignature] = useState<SignatureSelection | null>(null);
    const [scanning, setScanning] = useState<number | null>(null);
    const [photoUrl, setPhotoUrl] = useState<string | null>(null);
    const [photoName, setPhotoName] = useState<string | null>(null);
    const [uploading, setUploading] = useState(false);
    const uploadPhoto = async (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith('image/') || file.size > PHOTO_BYTES_MAX) { toast.error('Foto harus gambar dan maksimal 5MB.'); return; }
        setUploading(true);
        try {
            const body = new FormData();
            body.append('files', file);
            const res = await api.post('/uploads', body, { headers: { 'Content-Type': 'multipart/form-data' } });
            const url = res.data?.urls?.[0];
            if (res.data?.success && typeof url === 'string') {
                setPhotoUrl(url);
                setPhotoName(file.name);
            } else {
                toast.error('Gagal mengunggah foto.');
            }
        } catch { toast.error('Gagal mengunggah foto.'); } finally { setUploading(false); }
    };
    // Only asset-tracked units must have a code; for the rest an empty field is fine (a filled one is still checked).
    const errors = assetCodeErrors(codes).map((error, position) => (
        error === 'Isi kode aset' && (units[position]?.item.assetTracked === false || noCode[position]) ? null : error
    ));
    const touched = codes.map((code) => code !== '');
    const trimmedNotes = notes.trim();
    const notesValid = !withoutRequester || trimmedNotes.length >= NOTES_MIN;
    const photoReady = Boolean(withoutRequester || photoUrl);
    const signatureReady = Boolean(withoutRequester || (signature && (signature.useSavedSignature || signature.signatureData)));
    const canSubmit = errors.every((error) => error === null) && notesValid && photoReady && signatureReady && !uploading;
    const missing = [
        ...errors.flatMap((error, position) => {
            if (error === null) return [];
            const { item, index } = units[position];
            const hint = error === 'Isi kode aset' && item.codeWaivable ? ' (atau centang "Barang ini tidak berkode aset")' : '';
            return [`Kode aset ${item.name}${item.quantity > 1 ? ` unit ${index + 1}` : ''}: ${error.toLowerCase()}${hint}`];
        }),
        ...(notesValid ? [] : [`Keterangan penyelesaian minimal ${NOTES_MIN} karakter`]),
        ...(photoReady ? [] : ['Foto serah terima belum diunggah']),
        ...(signatureReady ? [] : ['Tanda tangan belum dibuat']),
        ...(uploading ? ['Foto sedang diunggah'] : []),
    ];

    const title = withoutRequester
        ? 'Selesaikan tanpa respons pemohon'
        : directHandover
            ? 'Serahkan langsung & selesai'
            : complete ? 'Resolved · Tahap akhir' : 'Selesaikan pemasangan';
    const intro = withoutRequester
        ? 'Pemohon belum merespons jadwal. Isi kode aset tiap unit dan keterangan penyelesaian. Foto serah terima dan tanda tangan bersifat opsional.'
        : directHandover
            ? 'Barang dari Stok IT diserahkan sekarang tanpa jadwal pemasangan. Isi kode aset tiap unit, foto serah terima, lalu tanda tangan.'
            : 'Isi kode aset (barcode / serial) tiap unit, unggah foto serah terima, lalu tanda tangan.';
    const submitLabel = withoutRequester ? 'Selesaikan tanpa respons' : directHandover ? 'Serahkan & selesaikan' : 'Selesaikan pemasangan';

    return (
        <FlowDialog
            open={open} onClose={onClose} title={title} intro={intro}
            submitLabel={submitLabel} canSubmit={canSubmit}
            onSubmit={() => onSubmit({
                assets: units.flatMap(({ item }, index) => (codes[index].trim() ? [{ itemId: item.id, code: codes[index].trim() }] : [])),
                ...(noCode.some(Boolean) ? { noAssetItemIds: units.flatMap(({ item }, index) => (noCode[index] && !codes[index].trim() ? [item.id] : [])) } : {}),
                ...(signature ? toSignaturePayload(signature) : {}),
                ...(photoUrl ? { photoUrl } : {}),
                ...(trimmedNotes ? { notes: trimmedNotes } : {}),
            })}
        >
            {withoutRequester && (
                <div className="req-warn req-warn--info">
                    <span className="req-warn__ic"><Info aria-hidden="true" /></span>
                    <div>
                        <b>Menunggu konfirmasi pemohon</b>
                        <p>Jadwal yang belum berjalan dibatalkan/dilewati dan pengingat jadwal dihentikan. Setelah disimpan, permintaan masuk ke tahap konfirmasi pemohon (tertutup otomatis 1 hari kerja).</p>
                    </div>
                </div>
            )}
            {directHandover && !withoutRequester && (
                <div className="req-warn req-warn--info">
                    <span className="req-warn__ic"><Info aria-hidden="true" /></span>
                    <div>
                        <b>Langkah jadwal dilewati</b>
                        <p>Usulan jadwal, pilih slot oleh pemohon, dan &quot;Mulai pemasangan&quot; tidak diperlukan. Setelah disimpan permintaan menunggu konfirmasi pemohon (tertutup otomatis 1 hari kerja) dan langkah yang dilewati dicatat di riwayat.</p>
                    </div>
                </div>
            )}
            {complete && !directHandover && !withoutRequester && <p className="req-warn">Permintaan langsung selesai. Konfirmasi pemohon dilewati dan dicatat di riwayat.</p>}
            {missing.length > 0 && (
                <ul className="req-dialog__hint ho-why" role="status" aria-label="Yang masih kurang">
                    {missing.map((text) => <li key={text}>{text}</li>)}
                </ul>
            )}
            <div className="req-dialog__units">
                {units.map(({ item, index }, position) => (
                    <label key={`${item.id}-${index}`} className="req-dialog__field ho-unit">
                        <span>{item.name}{item.quantity > 1 ? ` · unit ${index + 1}` : ''}{item.recipient ? ` · ${item.recipient}` : ''}{item.assetTracked === false ? ' · kode aset opsional' : ''}</span>
                        <input
                            aria-label={`Kode aset ${item.name}${item.quantity > 1 ? ` unit ${index + 1}` : ''}`}
                            value={codes[position]} autoComplete="off" disabled={noCode[position]}
                            onChange={(event) => setCodes((current) => current.map((code, i) => (i === position ? event.target.value : code)))}
                        />
                        {item.codeWaivable && item.assetTracked !== false && (
                            <span className="ho-nocode">
                                <input
                                    type="checkbox" checked={noCode[position]}
                                    aria-label={`Barang ini tidak berkode aset${item.quantity > 1 ? ` unit ${index + 1}` : ''} ${item.name}`}
                                    onChange={(event) => {
                                        const on = event.target.checked;
                                        setNoCode((current) => current.map((v, i) => (i === position ? on : v)));
                                        if (on) setCodes((current) => current.map((code, i) => (i === position ? '' : code)));
                                    }}
                                />
                                {' '}Barang ini tidak berkode aset
                            </span>
                        )}
                        <button type="button" className="req-btn" disabled={noCode[position]} aria-label={`Scan kode aset ${item.name}${item.quantity > 1 ? ` unit ${index + 1}` : ''}`} onClick={() => setScanning(position)}>Scan</button>
                        {touched[position] && errors[position] && <small className="req-dialog__hint">{errors[position]}</small>}
                    </label>
                ))}
            </div>
            <label className="req-dialog__field">
                <span>{withoutRequester ? `Keterangan penyelesaian * (minimal ${NOTES_MIN} karakter)` : 'Keterangan penyelesaian (opsional)'}</span>
                <textarea
                    aria-label="Keterangan penyelesaian"
                    placeholder="Jelaskan kondisi pemasangan atau serah terima..."
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                />
                {withoutRequester && notes.length > 0 && !notesValid && (
                    <small className="req-dialog__hint">Minimal {NOTES_MIN} karakter</small>
                )}
            </label>
            <label className="req-dialog__field">
                <span>{withoutRequester ? 'Foto serah terima (opsional)' : 'Foto serah terima *'}</span>
                <input type="file" accept="image/*" aria-label="Foto serah terima" onChange={(event) => void uploadPhoto(event.target.files?.[0])} />
                {uploading && <small>Mengunggah foto...</small>}
                {photoUrl && !uploading && (
                    <small className="ho-file">
                        <span>Foto terlampir{photoName ? ` (${photoName})` : ''}</span>
                        <button type="button" className="req-btn req-btn--ghost" onClick={(e) => { e.preventDefault(); setPhotoUrl(null); setPhotoName(null); }}>Hapus</button>
                    </small>
                )}
            </label>
            {withoutRequester && <p className="req-dialog__hint">Tanda tangan ICT (opsional)</p>}
            <SignaturePicker signerName={signerName} submitActionLabel={submitLabel} onChange={setSignature} />
            <BarcodeScannerModal open={scanning !== null} onClose={() => setScanning(null)}
                onCapture={(code) => setCodes((current) => current.map((value, i) => (i === scanning ? code : value)))} />
        </FlowDialog>
    );
}
