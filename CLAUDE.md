# QueueUp

Aplikasi antrean untuk satu klinik: Next.js 16, TypeScript, Prisma 7.10.1, PostgreSQL, Better Auth.
Pemiliknya Dariel. Jawab dalam bahasa Indonesia yang santai dan jelas. Laptopnya Windows.

Perintah, aturan kode, dan langkah menyalakan real-time ada di README.md dan docs/DEPLOYMENT.md. Baca itu lebih dulu.

## Acuan

Dokumen "Rancangan QueueUp" (https://claude.ai/artifact/VjoTR8hG8Ju6buCZERwiew) berstatus FINAL
APPROVED dan menjadi acuan tunggal. Bila tidak bisa dibuka, minta Dariel mengekspornya. Jangan
mengubah business rules di sana tanpa alasan teknis yang disetujui Dariel.

## Status per 30 Desember 2026

- Milestone 1 sampai 5: IMPLEMENTED dan TESTED di cloud dengan PostgreSQL 17 dan 16.
- Terakhir lulus dari paket bersih: 193 unit, 268 integrasi, 32 browser.
- BLOCKED: Supabase Realtime sungguhan dan Vercel. Butuh akun Dariel, lihat docs/DEPLOYMENT.md.
  Server tiruan (`tests/helpers/fake-realtime.ts`) tidak membuktikan Supabase bekerja.
- Menurut Dariel, versi Milestone 3 sudah berjalan di laptopnya. Belum pernah dijalankan: CI
  GitHub, HP dan TV sungguhan.
- Belum ada commit Git.

## Cara kerja yang diminta Dariel

- Bertahap: uji tiap bagian sebelum lanjut. Jangan menyebut sesuatu selesai atau lulus bila
  belum benar-benar dijalankan. Pakai status IMPLEMENTED, TESTED, NOT TESTED, dan BLOCKED.
- Hanya data fiktif. Jangan deployment production.
- Rahasia hanya di `.env`. Jangan meminta atau menampilkannya di obrolan.

## Keputusan yang tidak ada di dokumen

- Layanan pada reservasi boleh kosong. Sesi yang dibatalkan membebaskan jam dokter dan ruangan.
- Walk-in langsung tercatat hadir pada hari sesinya. Check-in mulai bisa pada hari sesinya.
- "Dalam 30 hari" berarti 30 tanggal kalender, dihitung dari tanggal sesi.
- Membatalkan catatan tidak hadir hanya mencabut blokir bila catatan itu yang memicunya.
- Hari dan sesi pada jadwal mingguan tidak bisa diubah; hapus lalu buat baru.
- Pengelolaan akun dimatikan di demo, karena email unik di seluruh aplikasi.
- Layar TV tetap menampilkan nama depan, dan verifikasi email serta lupa kata sandi lewat email
  ditunda. Keduanya diputuskan Dariel pada 30 Desember 2026 setelah audit luar.
- Login dibatasi 20 percobaan per 15 menit untuk satu akun, di samping batas per alamat IP.
- Pengajuan libur dokter disimpan sebagai activity log, tanpa tabel baru.

## Jebakan yang sudah pernah kena

- Prisma tetap di versi 7, karena Better Auth belum mendukung versi 8.
- Adapter Prisma menganggap koneksi selalu UTC. Migrasi `zona_waktu_database` menguncinya.
- Better Auth mematikan pemeriksaan situs asal saat NODE_ENV=test, jadi dinyalakan eksplisit
  di `src/server/auth/auth.ts`.
- pg tidak mengenkripsi sambungan bila tidak diminta. `databaseConnection` di `src/lib/env.ts` mewajibkannya.
- Zona waktu database tidak ikut tersalin saat dipulihkan dari cadangan. `npm run db:check` memeriksanya.
- `headers()` harus dibaca sebelum rahasia di `page-guard.ts`, supaya halaman terlindungi tidak
  dibuat saat build.
- Jangan menyalakan RLS di `realtime.messages`. Supabase menolaknya dan migrasinya gagal.
