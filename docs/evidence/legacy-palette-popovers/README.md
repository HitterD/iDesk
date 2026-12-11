# Bukti visual PR #183

Tangkapan Chromium dari preview Vite lokal yang merender komponen produksi dengan data uji. `before-*` merekam keadaan sebelum PR; `after-*` merekam hasil setelah tindak lanjut review. Preview terisolasi; bukan sesi pengguna atau backend produksi.

| Skenario setelah perbaikan | Dark | Light |
| --- | --- | --- |
| Lainnya: fokus dari Tab → Enter → ↓ dan Saved View aktif | [Dark](after-lainnya-dark.png) | [Light](after-lainnya-light.png) |
| Export: fokus format JSON dengan → ↓ | [Dark](after-export-dark.png) | [Light](after-export-light.png) |
| Export: hover CSV | [Dark](after-export-hover-dark.png) | [Light](after-export-hover-light.png) |
| Saved Views: nama filter aktif dan submenu | [Dark](after-savedviews-dark.png) | [Light](after-savedviews-light.png) |
| Save Current View: input di atas overlay, menu sudah tertutup | [Dark](after-savedialog-dark.png) | [Light](after-savedialog-light.png) |
| Viewport 1092 × 570 CSS px, simulasi area efektif laptop 13 inci pada 125% | [Dark](after-lainnya-125-dark.png) | [Light](after-lainnya-125-light.png) |
| Stress test 1092 × 240 CSS px, Lainnya digulir dan Export tidak terpotong | [Dark](after-lainnya-scroll-dark.png) | [Light](after-lainnya-scroll-light.png) |
| Catatan Internal: hover tombol Close di kanan atas | [Dark](after-notes-dark.png) | [Light](after-notes-light.png) |
| Catatan Internal: fokus menu pengurutan | [Dark](after-notes-sort-dark.png) | [Light](after-notes-sort-light.png) |

- Chromium memeriksa perubahan warna terhitung pada hover/fokus. File CSV uji juga berhasil diunduh dan isinya diverifikasi. Trigger Saved Views dan Export masing-masing tetap setinggi 38 dan 42 CSS px, dengan padding horizontal 12 dan 16 px sesuai kelas sebelum migrasi ke `.idesk-btn`.
- Pada tinggi 240 px, panel induk memiliki konten 257 px dan area gulir 93 px. Opsi Export tetap lolos hit-test pointer di luar panel induk. Pada tinggi efektif 570 px panel muat sepenuhnya, tanpa perlu digulir.
- Save Current View diperiksa juga dengan animasi normal: menu sudah tidak ada saat input menerima fokus, tombol Tutup dapat diklik, dan fokus kembali ke Lainnya. Uji dengan gerak minimum juga memeriksa Tab ke checkbox dan Escape untuk menutup.
- **Catatan Internal:** `NotesDrawer` memakai `SheetContent` dengan `--idesk-surface`. Setelah `dark:bg-slate-900` dihapus dari primitive, warna khusus drawer tidak tertimpa lagi. Garis tepi memakai `border-border`; tombol Close memakai `hover:bg-fill` dan tetap punya ring fokus. Menu urut memakai `DropdownMenuRadioItem`, sehingga ikut mendapatkan `focus:bg-fill`. Tidak ada perubahan pada alur atau izin Catatan Internal.
