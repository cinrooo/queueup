-- Sinyal "antrean berubah", bagian 2 dan 3 dokumen "Rancangan QueueUp".
--
-- Sinyal dikirim oleh trigger di dalam transaksi yang sama dengan perubahannya. Transaksi
-- yang gagal tidak mengirim apa pun, dan tidak ada layanan yang bisa lupa mengirim.
-- Isinya hanya id sesi dan nomor versi. Nama dan nomor pasien selalu diambil lewat server.

-- AlterTable
ALTER TABLE "practice_sessions" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

CREATE FUNCTION announce_session_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  target uuid;
  announced text := coalesce(current_setting('queueup.announced', true), '');
  clinic uuid;
  new_version integer;
BEGIN
  IF TG_TABLE_NAME = 'queue_records' THEN
    target := NEW.practice_session_id;
  ELSE
    target := NEW.id;
  END IF;

  -- Satu sinyal per sesi per transaksi, walaupun banyak nomor berubah sekaligus.
  -- Pengaturan ini lokal, jadi hilang sendiri saat transaksinya berakhir.
  IF position(target::text IN announced) > 0 THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('queueup.announced', announced || target::text || ',', true);

  UPDATE practice_sessions SET version = version + 1 WHERE id = target
  RETURNING clinic_id, version INTO clinic, new_version;

  -- Di database tanpa Supabase, misalnya di laptop, layar memakai pengecekan berkala.
  IF to_regprocedure('realtime.send(jsonb, text, text, boolean)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT realtime.send($1, $2, $3, $4)'
        USING jsonb_build_object('sessionId', target, 'version', new_version), 'berubah', 'klinik:' || clinic, true;
    EXCEPTION WHEN OTHERS THEN
      -- Gangguan real-time tidak boleh menggagalkan reservasi. Layar tetap menyusul lewat
      -- pengecekan berkalanya.
      RAISE WARNING 'Sinyal real-time gagal dikirim: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER queue_records_announce AFTER INSERT OR UPDATE ON queue_records
  FOR EACH ROW EXECUTE FUNCTION announce_session_change();
CREATE TRIGGER practice_sessions_announce
  AFTER UPDATE OF status, quota, extra_quota, starts_at, ends_at, room_id ON practice_sessions
  FOR EACH ROW EXECUTE FUNCTION announce_session_change();

-- Pemegang token hanya boleh mendengar channel klinik yang tertulis di tokennya. Tidak ada
-- kebijakan INSERT, jadi tidak seorang pun bisa mengirim. RLS di tabel ini sudah dinyalakan
-- Supabase, dan menyalakannya lagi justru menggagalkan migrasi.
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL THEN
    EXECUTE $policy$
      CREATE POLICY queueup_dengar_klinik_sendiri ON realtime.messages FOR SELECT TO authenticated
      USING (
        extension = 'broadcast'
        AND (SELECT realtime.topic()) =
            'klinik:' || (nullif(current_setting('request.jwt.claims', true), '')::json ->> 'clinic_id')
      )
    $policy$;
  END IF;
END $$;
