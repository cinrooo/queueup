-- Adapter PostgreSQL milik Prisma membuang keterangan zona waktu dan menganggap koneksi
-- selalu UTC. Di database berzona WIB, misalnya PostgreSQL yang dipasang di Windows,
-- semua waktu akan meleset 7 jam. Supabase sudah UTC, jadi di sana tidak mengubah apa pun.
-- Tampilan dan aturan bisnis tetap WIB, karena keduanya menyebut 'Asia/Jakarta' secara eksplisit.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
END $$;
