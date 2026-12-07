import { useLayoutEffect, type RefObject } from 'react';

/**
 * Tingkat penyempitan header tiket (atribut `data-ovf`, diatur di ticket-detail-compact.css):
 * 0 penuh · 1 chip SLA/Responded/prioritas/sumber hilang · 2 tab jadi ikon, Catatan Internal jadi ikon+badge ·
 * 3 Batalkan/Teruskan/Ubah ke menu "..." · 4 chip status/fase & penanda tipe hilang · 5 tombol panel hilang ·
 * 6 baris boleh membungkus. Judul baru di-ellipsis (di bawah MIN_TITLE_WIDTH) setelah chip/aksi dikorbankan.
 * Selesaikan dan Catatan Internal tidak pernah disembunyikan atau masuk menu.
 */
export const MAX_OVERFLOW_LEVEL = 6;

/** Judul boleh di-ellipsis hanya bila masih selebar ini; di bawahnya ruang diambil dari chip/aksi dulu. */
export const MIN_TITLE_WIDTH = 260;

/** True bila judul terpotong sehingga lebih sempit dari yang dibolehkan. */
export const titleSqueezed = (title: { scrollWidth: number; clientWidth: number } | null): boolean =>
    title != null && title.scrollWidth > title.clientWidth + 1 && title.clientWidth < MIN_TITLE_WIDTH;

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
 * level dinaikkan sampai muat. Diukur ulang hanya saat kontainer berubah lebar (ResizeObserver)
 * atau saat isi baris / kelas header berubah (MutationObserver), bukan di setiap render ulang.
 */
export function useHeaderOverflow(headerRef: RefObject<HTMLElement | null>, rowRef: RefObject<HTMLElement | null>): void {
    useLayoutEffect(() => {
        const header = headerRef.current;
        const row = rowRef.current;
        if (!header || !row) return;

        const measure = () => {
            if (!headerRef.current || !rowRef.current) return;
            pickOverflowLevel(
                (l) => header.setAttribute('data-ovf', String(l)),
                () => row.scrollWidth > row.clientWidth + 1 || titleSqueezed(row.querySelector<HTMLElement>('.ah-title')),
            );
        };

        measure();

        let lastWidth = header.clientWidth;
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                if (header.clientWidth === lastWidth) return;
                lastWidth = header.clientWidth;
                measure();
            })
            : null;
        resizeObserver?.observe(header);

        const mutationObserver = typeof MutationObserver !== 'undefined'
            ? new MutationObserver(measure)
            : null;
        mutationObserver?.observe(row, { childList: true, subtree: true, characterData: true });
        mutationObserver?.observe(header, { attributes: true, attributeFilter: ['class'] });

        return () => {
            resizeObserver?.disconnect();
            mutationObserver?.disconnect();
        };
    }, [headerRef, rowRef]);
}
