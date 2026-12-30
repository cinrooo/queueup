# Supabase dan Vercel

Preview dan production sudah dijalankan pada 30 Desember 2026, kecuali pembuatan klinik utama. Semua langkah di bawah dikerjakan pemilik akun.
Rahasia hanya ditulis di `.env`, `.env.produksi`, dan di pengaturan Vercel, tidak pernah di Git atau obrolan.

## Hati-hati dengan deployment pertama

Vercel menjadikan deployment pertama sebuah project sebagai **production**, walaupun Anda berniat
membuat preview. Baru setelah itu branch lain menjadi preview. Jadi sebelum menghubungkan
repository, putuskan dulu apakah alamat production boleh berisi aplikasi ini. Bila belum, hubungkan
branch utama yang masih kosong lebih dulu, lalu kirim aplikasinya lewat branch lain.

Di project ini jalannya begini: deployment pertama sengaja digagalkan dengan build command `exit 1`,
karena yang gagal pun dihitung sebagai yang pertama. Setelah itu build command dikembalikan ke
bawaan, dan Production Branch diganti ke `production`, yang waktu itu hanya berisi README. Akibatnya push ke
`main` hanya memperbarui preview, dan push ke `production` membuat aplikasi tayang di production.

## Cara singkat

Setelah project Supabase ada, SSL enforcement menyala, dan sertifikatnya terunduh:

1. `npm run supabase:setup -- <project-ref>` meminta password database tanpa menampilkannya, mengisi
   `.env`, menjalankan migrasi, lalu memeriksa hasilnya. Isi `.env` lama disimpan di `.env.cadangan-...`.
2. `npm run supabase:realtime` memandu penyalaan real-time. Kunci privatnya lewat clipboard, tidak tampil.
3. `npm run db:create-clinic`

Bagian 1 dan 2 di bawah menjelaskan langkah yang sama bila dikerjakan manual.

## 1. Database Supabase

1. Buat project Supabase di region Singapura, sama dengan `vercel.json`.
2. Di pengaturan database, nyalakan SSL enforcement dan unduh sertifikatnya.
3. Ubah sertifikat itu menjadi satu baris (PowerShell):
   `((Get-Content prod-ca-2021.crt) -join '\n')`
4. Isi `.env` di laptop. Simpan dulu isi lamanya, supaya bisa kembali ke database lokal.
   - `DATABASE_URL`: Transaction pooler, port 6543
   - `DIRECT_URL`: Session pooler, port 5432, ditambah `?sslmode=require`
   - `DATABASE_CA_CERT`: hasil langkah 3, diapit tanda kutip ganda
5. `npm run db:deploy`
6. `npm run db:check`. Semua barisnya harus OK, kecuali real-time yang masih BLOCKED.
7. `npm run db:create-clinic` membuat klinik utama dan admin pertamanya. Lewati bila hanya
   membutuhkan demo. Kata sandinya diketik langsung dan tidak ditampilkan.

Jangan mengarahkan `TEST_DATABASE_URL` ke sini. Pengujian menghapus seluruh isinya.
`npm run db:seed` memang menolak database selain lokal.

## 2. Real-time

Tanpa langkah ini aplikasi tetap jalan dengan pengecekan tiap 15 detik. Itu bukan real-time.

1. `npm run realtime:key`. Impor JSON-nya di Project Settings > JWT Keys sebagai standby key,
   lalu tekan Rotate key.
2. Di Realtime Settings, matikan "Allow public access".
3. Isi `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, dan `SUPABASE_JWT_KEY` di `.env`.
4. `npm run db:check`. Baris "Supabase Realtime" harus berbunyi sinyal sampai, dan token klinik
   lain ditolak. Itu diuji langsung ke server Supabase, tanpa mengubah data.
5. Buka loket dan layar TV berdampingan. Di bawah judulnya harus tertulis "Langsung".

## 3. Preview Vercel

1. Hubungkan repository. Framework Next.js dan perintah build bawaan sudah cocok.
2. Nyalakan "System Environment Variables", lalu isi untuk lingkungan Preview. Vercel bisa memilih
   Production juga, jadi periksa lingkungannya sebelum dan sesudah menekan Save:

| Variabel | Isi |
| --- | --- |
| `DATABASE_URL`, `DATABASE_CA_CERT` | Sama dengan langkah 1 |
| `BETTER_AUTH_SECRET` | Rahasia baru, bukan yang dari laptop |
| `CRON_SECRET` | Rahasia acak minimal 16 karakter |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_JWT_KEY` | Sama dengan langkah 2 |

`BETTER_AUTH_URL` boleh kosong di Preview: aplikasi memakai alamat branch dari Vercel. Buka
preview lewat alamat branch itu (`...-git-nama-branch-...vercel.app`), karena login dari alamat
lain ditolak. `DIRECT_URL` dan `TEST_DATABASE_URL` tidak diperlukan di Vercel.

3. Setelah tayang, periksa: demo bisa dibuka, keempat peran bisa berganti, layar TV tampil, dan
   satu panggilan di loket langsung terlihat di layar TV.

Pekerjaan harian hanya dijalankan Vercel di production. Di preview, sesi 7 hari ke depan tetap
dibuat saat halamannya dibuka, tetapi sesi yang terlupakan tidak ditutup otomatis.

## Cadangan dan pemulihan

Sudah dicoba di PostgreSQL 16 dan 17 lokal, dan dari Supabase ke PostgreSQL 17 lokal. Memulihkan ke
project Supabase baru belum dicoba. Versi `pg_dump` tidak boleh lebih
lama dari versi servernya. Simpan berkasnya di tempat aman, karena isinya data pasien dan sidik
kata sandi.

1. `pg_dump -Fc --no-owner --no-acl -n public -f cadangan.dump "ALAMAT_ASAL"`
   Tanpa `-n public`, cadangan Supabase memuat ekstensi khusus Supabase dan gagal dipulihkan di
   tempat lain. Pakai alamat Session pooler (port 5432).
2. Buat database baru yang kosong, lalu jalankan di dalamnya `CREATE EXTENSION btree_gist;`
   Setelah itu `pg_restore --no-owner --exit-on-error -n public -d "ALAMAT_BARU" cadangan.dump`
3. `ALTER DATABASE nama_database SET timezone = 'UTC';` Pengaturan ini tidak ikut di cadangan, dan
   tanpa itu semua jam bergeser.
4. Arahkan `DATABASE_URL` ke database baru, lalu `npm run db:check`.

Jangan menguji pemulihan di atas database yang sedang dipakai.

Izin real-time (`queueup_dengar_klinik_sendiri`) berada di luar schema public, jadi tidak ikut di
cadangan. Di project Supabase baru, buat ulang dari migrasi `sinyal_realtime`.

## Database production

Production memakai project Supabase sendiri. Rahasianya disimpan di `.env.produksi`, bukan `.env`,
supaya laptop dan preview tidak ikut mengarah ke production. Git mengabaikan berkas itu, dan Next.js
tidak membacanya. Di PowerShell, dalam satu jendela terminal:

1. `$env:DOTENV_CONFIG_PATH = '.env.produksi'`
2. `npm run supabase:setup -- <project-ref production>`
3. `npm run supabase:realtime`
4. Tutup jendela itu, supaya perintah berikutnya kembali memakai `.env`.
5. Isi variabel di Vercel seperti bagian 3, tetapi untuk lingkungan Production saja, ditambah
   `BETTER_AUTH_URL` berisi alamat production.

Untuk merilis, pastikan CI `main` lulus, lalu `git push origin main:production`.

## Sebelum production

- Persetujuan pemilik, dan `BETTER_AUTH_URL` berisi alamat production.
- Database terpisah dari preview, dengan cadangan yang pernah dicoba dipulihkan dari Supabase.
- Foto dokter bawaan adalah ilustrasi buatan sendiri. Lisensi foto tambahan harus diperiksa.
- Email belum diverifikasi dan belum ada "lupa kata sandi" lewat email. Admin mengganti kata
  sandi dari menu Kelola > Akun.
- Pasien bisa membuat akun kedua untuk menghindari blokir. Mencegahnya butuh verifikasi nomor
  telepon, yang berada di luar cakupan dokumen final.
- Penanganan data pasien sungguhan butuh kebijakan privasi dan persetujuan pasien.
