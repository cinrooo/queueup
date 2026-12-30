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
- Supabase (Singapura, PostgreSQL 17.12): TESTED dari laptop Dariel. 6 migrasi masuk, `db:check`
  lulus, channel publik ditolak. Klinik utama belum dibuat, baru demo.
- Supabase Realtime sungguhan: TESTED di browser laptop. Halaman pasien, loket, dan layar TV
  bertuliskan "Langsung", dan panggilan loket tampil di TV dalam waktu kurang dari 1 detik.
- Preview Vercel dari `main`: TESTED. Demo, keempat peran, dan layar TV jalan, dan panggilan loket
  tampil di TV dalam waktu kurang dari 1 detik. Database-nya sama dengan yang dipakai laptop.
- Production Vercel: TESTED, tayang di https://queueup-delta.vercel.app dari commit 2c18da2. Demo,
  keempat peran, dan layar TV jalan, dan panggilan loket biasanya tampil di TV dalam kurang dari
  1 detik. Pekerjaan harian lulus saat dipanggil manual. Isinya hanya demo fiktif, tanpa klinik utama.
- Push ke branch `production` langsung merilis. Jangan push atau merge ke sana tanpa persetujuan
  Dariel. Database-nya project Supabase sendiri, dan rahasianya di `.env.produksi`.
- CI GitHub: lulus untuk commit 2c18da2 di `main`.
- Cadangan dari Supabase: TESTED dipulihkan ke PostgreSQL 17 lokal.
- NOT TESTED: jadwal otomatis pekerjaan harian, HP dan TV sungguhan, pemulihan ke project Supabase baru.
- `.env` di laptop Dariel sekarang mengarah ke Supabase. `TEST_DATABASE_URL` tetap lokal.

## Cara kerja yang diminta Dariel

- Bertahap: uji tiap bagian sebelum lanjut. Jangan menyebut sesuatu selesai atau lulus bila
  belum benar-benar dijalankan. Pakai status IMPLEMENTED, TESTED, NOT TESTED, dan BLOCKED.
- Hanya data fiktif, termasuk di production. Rilis production hanya dengan persetujuan Dariel.
- Rahasia hanya di `.env` dan `.env.produksi`. Jangan meminta atau menampilkannya di obrolan.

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
- Tabel `_prisma_migrations` dibuat Prisma tanpa RLS; migrasi `tutup_riwayat_migrasi` menutupnya.
- pg tidak mengenkripsi sambungan bila tidak diminta. `databaseConnection` di `src/lib/env.ts` mewajibkannya.
- Zona waktu database tidak ikut tersalin saat dipulihkan dari cadangan. `npm run db:check` memeriksanya.
- `headers()` harus dibaca sebelum rahasia di `page-guard.ts`, supaya halaman terlindungi tidak
  dibuat saat build.
- Jangan menyalakan RLS di `realtime.messages`. Supabase menolaknya dan migrasinya gagal.
