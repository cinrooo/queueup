# QueueUp

Aplikasi antrean klinik: pasien mengambil nomor dari rumah, loket memanggil, dan layar TV
menampilkannya. Dibuat dengan Next.js, Prisma, PostgreSQL, dan Better Auth.
Seluruh data di dalamnya fiktif.

Milestone 1 sampai 5 sudah dibuat dan diuji. Database dan real-time Supabase
juga sudah diuji, dari laptop dan dari preview Vercel. Production tayang di
https://queueup-delta.vercel.app, hanya dengan data demo fiktif.

## Isi aplikasi

| Peran | Yang bisa dilakukan |
| --- | --- |
| Pasien | Memilih dokter dan sesi, mengambil nomor, memantau giliran, membatalkan |
| Resepsionis | Check-in, memanggil, melewati, mendaftarkan walk-in, menambah kuota, menutup sesi |
| Dokter | Memanggil pasiennya sendiri, mengajukan libur, membaca ringkasan sesinya |
| Admin | Semua di loket, ditambah dokter, jadwal mingguan, akun, koreksi ketidakhadiran, laporan, dan catatan aktivitas |
| Layar TV | Nomor, nama depan, ruangan, dan status |

Yang membuatnya menarik secara teknis:

- Nomor tidak pernah dobel atau melebihi kuota, juga saat puluhan orang memesan bersamaan. Yang
  menjaganya adalah kunci baris dan constraint PostgreSQL, bukan pemeriksaan di aplikasi.
- Setiap relasi menyertakan `clinic_id`, jadi database sendiri menolak data dua klinik tercampur.
- Sinyal real-time dikirim trigger database di transaksi yang sama, tanpa data pasien. Bila
  sambungannya putus, layar kembali memeriksa data tiap 15 detik.
- Laporan, grafik, dan unduhan CSV berasal dari satu query, dan pengujian mencocokkannya dengan
  data mentah.

## Menjalankan di Windows

Butuh Node.js 22.12 atau lebih baru dan Docker Desktop yang sudah menyala.
Jalankan di PowerShell, dari folder project:

1. `Copy-Item .env.example .env`
2. `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`, lalu tempel
   hasilnya sebagai `BETTER_AUTH_SECRET` di `.env`. Isi juga `SEED_PASSWORD`, minimal 8 karakter.
3. `npm install`
4. `npm run db:up`
5. `npm run db:generate`
6. `npm run db:deploy`
7. `npm run db:seed`, yang juga mengisi riwayat fiktif 30 hari untuk halaman Laporan
8. `npm run dev`, lalu buka http://localhost:3000

Akun contoh: `pasien@queueup.test`, `dokter@queueup.test`, `resepsionis@queueup.test`, dan
`admin@queueup.test`. Kata sandinya adalah isi `SEED_PASSWORD`.
Tombol "Coba demo" bekerja tanpa akun.

Bila PowerShell menolak menjalankan `npm`, pakai `npm.cmd`, atau jalankan dari Command Prompt.

Tanpa Docker, PostgreSQL 16 atau 17 yang dipasang sendiri juga bisa. Buat database
`queueup_dev` dan `queueup_test`, lalu sesuaikan alamatnya di `.env`.

## Pengujian

| Perintah | Butuh | Isi |
| --- | --- | --- |
| `npm run check` | Tidak ada | Lint, tipe, dan pengujian unit |
| `npm run test:integration` | PostgreSQL | Layanan, transaksi, request bersamaan, login, izin |
| `npm run test:e2e` | PostgreSQL, Chrome atau Edge | Alur penuh dan aksesibilitas di browser, lewat hasil build |
| `npm run check:all` | Keduanya | Semuanya berurutan |

Pengujian database mengosongkan `TEST_DATABASE_URL` setiap kali berjalan, dan menolak
berjalan bila nama databasenya tidak berakhiran `_test`.

## Real-time dan deployment

Langkah Supabase, Vercel, dan database baru ada di [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
`npm run db:check` memeriksa konfigurasi dan database tanpa menampilkan rahasia.

## Foto dokter

Ada dua foto di `public/foto`, dan daftarnya di `src/lib/photos.ts`. Untuk menambah foto, taruh
berkas WebP persegi di sana, lalu tambahkan ke daftar itu. Alamat dari luar daftar ditolak server.
Keduanya ilustrasi yang dibuat khusus untuk project ini, bukan foto orang sungguhan. Periksa
lisensi setiap foto baru sebelum dipakai.

## Aturan kode

- Urutannya selalu komponen, action, policy, service, database.
- Aturan bisnis ada di `src/lib/rules` dan `src/server/services`. Izin hanya ada di
  `src/server/policies/permissions.ts`.
- Setiap perubahan antrean mengunci baris `practice_sessions` lebih dulu, lalu dokter, lalu pasien.
- Sinyal real-time dikirim trigger database, satu per sesi per transaksi. Jangan mengirimnya dari
  kode aplikasi, dan jangan menambah data pasien ke isinya.
- `booked_count` hanya diubah oleh trigger database.
- Waktu selalu dari jam database lewat `databaseNow`, tidak pernah dari jam server atau browser.
- Setiap relasi baru wajib menyertakan `clinic_id`, dan setiap tabel baru wajib mengaktifkan
  RLS. Keduanya diperiksa pengujian.
- Angka laporan hanya berasal dari `getSessionTallies` dan `summarize`. Jangan menghitungnya di tempat lain.
- Halaman terlindungi baru wajib masuk ke `PROTECTED` di `src/proxy.ts` dan memanggil `requirePageRole`.
- Script dari situs lain ditolak Content Security Policy di `src/lib/csp.ts`.
- Migrasi yang sudah dijalankan tidak diedit. Buat migrasi baru.
