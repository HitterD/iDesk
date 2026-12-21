import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

const SCROLL_TOLERANCE_PX = 4;

const TERMS = [
    'Akses hanya digunakan untuk keperluan kerja yang disebutkan dalam pengajuan ini.',
    'Pemohon menjaga kerahasiaan akun, kata sandi, dan data perusahaan yang diakses.',
    'Akses tidak boleh dipindahtangankan atau dipakai orang lain.',
    'IT berhak mencabut akses bila ditemukan penyalahgunaan atau masa berlaku berakhir.',
    'Seluruh aktivitas akses dapat dicatat dan diaudit.',
];

interface TermsGateProps {
    kindLabel: string;
    accepted: boolean;
    onAccept: (accepted: boolean) => void;
}

/**
 * The terms of use, shown in full. The agreement box turns on once the whole text was seen:
 * at once when it fits, otherwise after scrolling to the bottom.
 */
export function TermsGate({ kindLabel, accepted, onAccept }: TermsGateProps) {
    const [read, setRead] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    const check = (box: HTMLElement) => {
        if (read) return;
        // A box with no height has not been laid out yet, so it says nothing about what was seen.
        if (box.clientHeight > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - SCROLL_TOLERANCE_PX) setRead(true);
    };
    useEffect(() => {
        const box = boxRef.current;
        if (box && box.clientHeight > 0 && box.scrollHeight - box.clientHeight <= SCROLL_TOLERANCE_PX) setRead(true);
    }, []);
    return (
        <div className="req-terms">
            <div ref={boxRef} className="req-terms__box" data-testid="terms-box" onScroll={(event) => check(event.currentTarget)}>
                <div className="req-terms__head"><ShieldCheck aria-hidden="true" /><b>Syarat penggunaan akses {kindLabel}</b></div>
                <ol className="req-terms__list">
                    {TERMS.map((term, index) => <li key={term}><span className="req-terms__n" aria-hidden="true">{index + 1}</span><span>{term}</span></li>)}
                </ol>
                <p className="req-terms__foot">Pelanggaran dapat dikenai sanksi sesuai peraturan perusahaan.</p>
            </div>
            <label className={`req-terms__check${read ? '' : ' is-off'}${accepted ? ' is-on' : ''}`}>
                <input type="checkbox" checked={accepted} disabled={!read} onChange={(event) => onAccept(event.target.checked)} />
                <span>Saya sudah membaca dan menyetujui syarat di atas {!read && <em>— scroll sampai bawah dulu</em>}</span>
            </label>
        </div>
    );
}
