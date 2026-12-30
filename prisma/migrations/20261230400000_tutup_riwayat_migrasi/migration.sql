-- Supabase bisa membuka tabel di schema public lewat Data API. Tabel riwayat migrasi dibuat
-- Prisma sendiri, jadi belum ikut tertutup. Pemilik tabel, yaitu migrasi, tidak terpengaruh.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    ALTER TABLE public._prisma_migrations ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
