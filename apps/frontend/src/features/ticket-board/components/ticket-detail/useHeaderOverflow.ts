import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Tingkat penyempitan header tiket (atribut `data-ovf`, diatur di ticket-detail-compact.css):
 * 0 penuh · 1 chip sekunder hilang · 2 label/ikon dipadatkan · 3 aksi sekunder ke menu "..." ·
 * 4 chip status & penanda tipe hilang · 5 tombol panel hilang · 6 baris boleh membungkus (jaring pengaman).
 * Aksi utama (Selesaikan) tidak pernah masuk daftar ini.
 */
export const MAX_OVERFLOW_LEVEL = 6;

/** Naikkan level satu per satu sampai `overflows()` salah; kembalikan level akhir. Murni, mudah dites. */
export function pickOverflowLevel(apply: (level: number) => void, overflows: () => boolean, max = MAX_OVERFLOW_LEVEL): number {
    for (let level = 0; level <= max; level++) {
        apply(level);
        if (!overflows()) return level;
    }
    return max;
}

/**
 * Mengukur baris header nyata (bukan breakpoint tetap): saat konten melebihi lebar kontainer,
 * level dinaikkan sampai muat. Diukur ulang saat kontainer berubah ukuran (resize/zoom) dan saat render ulang.
 */
export function useHeaderOverflow(headerRef: RefObject<HTMLElement | null>, rowRef: RefObject<HTMLElement | null>): void {
    const lastLevel = useRef(-1);

    const measure = () => {
        const header = headerRef.current;
        const row = rowRef.current;
        if (!header || !row) return;
        const level = pickOverflowLevel(
            (l) => header.setAttribute('data-ovf', String(l)),
            () => row.scrollWidth > row.clientWidth + 1,
        );
        lastLevel.current = level;
    };

    // Setelah setiap render: judul, chip, dan jumlah catatan bisa berubah lebar.
    useLayoutEffect(measure);

    useLayoutEffect(() => {
        const header = headerRef.current;
        if (!header || typeof ResizeObserver === 'undefined') return;
        let lastWidth = header.clientWidth;
        const observer = new ResizeObserver(() => {
            if (header.clientWidth === lastWidth) return;
            lastWidth = header.clientWidth;
            measure();
        });
        observer.observe(header);
        return () => observer.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
}
