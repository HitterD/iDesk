# Batalkan request macet (tiket CLOSED, request masih berjalan)

Skrip satu kali: `apps/backend/scripts/cancel-stuck-requests.ts`. Aturan seleksi: `src/modules/request-flow/maintenance/stuck-request-selection.ts`.

Yang dipilih: request Hardware (`SUBMITTED`, `UNDER_REVIEW`, `APPROVED`, `PROCUREMENT`, `AWAITING_DELIVERY`, `INSTALLATION`) atau E-Form (`PENDING_REVIEW`, `PENDING_MANAGER`, `PENDING_GM`, `PENDING_ICT`) yang tiketnya `CLOSED`/`CANCELLED`. Tahap konfirmasi pemohon tidak dihitung.

Yang dilakukan `--apply`: request menjadi `CANCELLED` dengan alasan "Dibatalkan otomatis: tiket sudah ditutup sebelum alur selesai (rekonsiliasi 2026-12-05)" (E-Form: `rejectionReason` + approval PENDING ditolak; Hardware: activity `CANCELLED` + jadwal terbuka dibatalkan), dokumen final dikunci (revisi FIN). Tidak ada notifikasi/email, status tiket tidak berubah. Idempoten: setelah apply, request sudah `CANCELLED` sehingga tidak terpilih lagi.

## Langkah

1. Backup dulu:
   `pg_dump -h <host> -U <user> -d idesk_db -F c -f idesk_db_before_cancel_stuck.dump`
2. Dry-run (transaksi `BEGIN READ ONLY` lalu `ROLLBACK`, tidak mengubah apa pun):
   `cd apps/backend && DB_HOST=... DB_PORT=5432 DB_USERNAME=... DB_PASSWORD=... DB_DATABASE=idesk_db npx ts-node scripts/cancel-stuck-requests.ts --out=stuck-requests`
   Menghasilkan `stuck-requests.csv` dan `.md`. Owner menyetujui daftar (acuan audit: 16 = 2 Hardware + 14 E-Form).
3. Apply, satu transaksi:
   `npx ts-node scripts/cancel-stuck-requests.ts --apply`
4. Ulangi dry-run: hasil harus 0.
