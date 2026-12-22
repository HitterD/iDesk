# Panduan Reverse Proxy untuk iDesk (Zoraxy)

Domain **`idesk.santos.co.id`** dilayani **Zoraxy** (`192.168.2.2`) yang meneruskan ke server Production iDesk di Coolify.

---

## Arsitektur Koneksi
```text
Browser Client
     │
     ▼
Zoraxy (192.168.2.2) : HTTPS, menambahkan X-Forwarded-For
     │
     ▼ (Forward ke IP Coolify:Port Frontend)
http://192.168.2.136:3080
     │
     └──> [Frontend Nginx Container] (Port 8080) -> SPA React
              └──> [Backend NestJS Container] (Port 5050) -> /v1, /api/v1, /uploads, /socket.io
```

---

## Setup di Zoraxy

- Aturan HTTP Proxy: host `idesk.santos.co.id` ke target `192.168.2.136:3080` (target tanpa TLS).
- Sertifikat SSL perusahaan, dan paksa redirect HTTP ke HTTPS.
- WebSocket (Socket.io) harus tetap diteruskan.
- Header `X-Forwarded-For` bawaan Zoraxy **jangan dihapus atau ditimpa**.

## IP asli user

- `apps/frontend/nginx.conf` hanya mempercayai `X-Forwarded-For` dari `192.168.2.2` (`set_real_ip_from`), lalu meneruskan **satu** alamat itu ke backend. Karena itu `TRUSTED_PROXY_COUNT` tetap `1`.
- Akses langsung ke `:3080` memakai IP PC itu sendiri; `X-Forwarded-For` kiriman browser dibuang.
- **Kalau IP Zoraxy berubah**, ubah `set_real_ip_from` lalu build ulang image frontend.
- **Kalau Zoraxy tidak meneruskan `X-Forwarded-For`**, semua user lewat domain tercatat sebagai `192.168.2.2` (audit, iPop, rate limit).
- Kalau ada proxy atau NAT lain **di depan** Zoraxy, yang tercatat adalah alamat proxy/NAT tersebut.
- Cek setelah deploy: login sebagai ADMIN lalu buka `https://idesk.santos.co.id/v1/auth/ip-debug`; `expressIp` harus IP PC Anda.

---

## Alternatif: Nginx Standalone

Hanya bila Zoraxy diganti. `idesk.santos.co.id.conf` adalah contoh konfigurasinya; sesuaikan sertifikat, jalankan `sudo nginx -t`, lalu reload. Ganti juga `set_real_ip_from` di `apps/frontend/nginx.conf` dengan IP host Nginx itu.

---

## Notifikasi Browser Wajib HTTPS

Browser hanya mengizinkan notifikasi (Web Push / Windows toast) di koneksi aman. User yang membuka iDesk lewat `http://192.168.2.136:3080` atau `http://idesk.santos.co.id` tidak akan pernah menerima notifikasi chat. Di halaman itu iDesk menampilkan banner yang mengarahkan ke `https://idesk.santos.co.id`.

- Pastikan `http://idesk.santos.co.id` di-redirect ke HTTPS (di Zoraxy, atau blok `listen 80` di `idesk.santos.co.id.conf`).
- Sebaiknya port `3080` di `192.168.2.136` hanya bisa diakses dari Zoraxy `192.168.2.2` (firewall), supaya user tidak terbiasa membuka lewat IP.

### Kunci VAPID (sekali saja)

Web Push butuh pasangan kunci VAPID di environment backend (Coolify):

```bash
cd apps/backend && node scripts/generate-vapid-keys.js
```

Tempel hasilnya ke env backend di Coolify: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mis. `mailto:ict@santos.co.id`), lalu redeploy backend. Jangan pernah mengganti kunci setelah dipakai: semua browser harus mendaftar ulang.
