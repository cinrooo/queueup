-- Jaminan yang dipegang database, bagian 4 dokumen "Rancangan QueueUp".
-- Aturan di sini tetap berlaku walaupun kode aplikasi keliru.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- 1. Batas nilai
-- ---------------------------------------------------------------------------

ALTER TABLE clinics
  ADD CONSTRAINT clinics_timezone_check CHECK (timezone = 'Asia/Jakarta'),
  ADD CONSTRAINT clinics_tv_code_check CHECK (tv_code ~ '^[A-Za-z0-9_-]{22,}$'),
  ADD CONSTRAINT clinics_demo_duration_check
    CHECK (demo_expires_at <= created_at + interval '2 hours'),
  ADD CONSTRAINT clinics_demo_columns_check
    CHECK (demo_expires_at IS NOT NULL
           OR num_nonnulls(demo_last_active_at, demo_lease_holder, demo_lease_until, demo_last_tick_at) = 0),
  ADD CONSTRAINT clinics_demo_lease_check
    CHECK (num_nonnulls(demo_lease_holder, demo_lease_until) <> 1);

ALTER TABLE users
  ADD CONSTRAINT users_email_lowercase_check CHECK (email = lower(email));

ALTER TABLE doctors
  ADD CONSTRAINT doctors_queue_letter_check CHECK (queue_letter ~ '^[A-Z]$'),
  ADD CONSTRAINT doctors_consult_minutes_check CHECK (consult_minutes BETWEEN 5 AND 120);

ALTER TABLE clinic_hours
  ADD CONSTRAINT clinic_hours_day_check CHECK (day_of_week BETWEEN 1 AND 7),
  ADD CONSTRAINT clinic_hours_time_check
    CHECK (open_minute >= 0 AND close_minute <= 1440 AND close_minute > open_minute);

ALTER TABLE doctor_schedules
  ADD CONSTRAINT doctor_schedules_day_check CHECK (day_of_week BETWEEN 1 AND 7),
  ADD CONSTRAINT doctor_schedules_time_check
    CHECK (start_minute >= 0 AND end_minute <= 1440 AND end_minute > start_minute),
  ADD CONSTRAINT doctor_schedules_quota_check CHECK (quota > 0);

ALTER TABLE practice_sessions
  ADD CONSTRAINT practice_sessions_time_check CHECK (ends_at > starts_at),
  ADD CONSTRAINT practice_sessions_date_check
    CHECK (session_date = (starts_at AT TIME ZONE 'Asia/Jakarta')::date),
  ADD CONSTRAINT practice_sessions_quota_check CHECK (quota > 0 AND extra_quota >= 0),
  ADD CONSTRAINT practice_sessions_booked_count_check
    CHECK (booked_count >= 0 AND booked_count <= quota + extra_quota),
  ADD CONSTRAINT practice_sessions_last_number_check CHECK (last_number >= booked_count);

-- Pembatalan oleh selain pasien wajib beralasan.
ALTER TABLE appointments
  ADD CONSTRAINT appointments_cancel_check
    CHECK (CASE
             WHEN cancelled_by IS NULL THEN cancel_reason IS NULL
             WHEN cancelled_by = 'PATIENT' THEN true
             ELSE length(trim(coalesce(cancel_reason, ''))) > 0
           END);

ALTER TABLE queue_records
  ADD CONSTRAINT queue_records_number_check CHECK (number > 0),
  -- Panggilan pertama ditambah paling banyak satu panggilan ulang.
  ADD CONSTRAINT queue_records_call_count_check CHECK (call_count BETWEEN 0 AND 2),
  ADD CONSTRAINT queue_records_skip_count_check CHECK (skip_count BETWEEN 0 AND 1),
  ADD CONSTRAINT queue_records_present_check CHECK (NOT is_present OR checked_in_at IS NOT NULL),
  -- Yang dipanggil hanya pasien yang tercatat hadir.
  ADD CONSTRAINT queue_records_called_check
    CHECK (status <> 'CALLED' OR (is_present AND call_count > 0 AND called_at IS NOT NULL)),
  ADD CONSTRAINT queue_records_consultation_check
    CHECK (status NOT IN ('IN_CONSULTATION', 'COMPLETED') OR (is_present AND started_at IS NOT NULL)),
  ADD CONSTRAINT queue_records_finished_check
    CHECK (status <> 'COMPLETED' OR finished_at >= started_at AND finished_at IS NOT NULL),
  ADD CONSTRAINT queue_records_strike_check CHECK (strike_voided_at IS NULL OR status = 'NO_SHOW');

ALTER TABLE notifications
  ADD CONSTRAINT notifications_sequence_check CHECK (sequence > 0);

-- ---------------------------------------------------------------------------
-- 2. Jadwal dokter dan ruangan tidak bisa bentrok
-- ---------------------------------------------------------------------------

ALTER TABLE doctor_schedules
  ADD CONSTRAINT doctor_schedules_doctor_overlap EXCLUDE USING gist
    (doctor_id WITH =, day_of_week WITH =, int4range(start_minute, end_minute) WITH &&),
  ADD CONSTRAINT doctor_schedules_room_overlap EXCLUDE USING gist
    (room_id WITH =, day_of_week WITH =, int4range(start_minute, end_minute) WITH &&);

-- Sesi yang dibatalkan tidak lagi memakai waktu dokter maupun ruangannya.
ALTER TABLE practice_sessions
  ADD CONSTRAINT practice_sessions_doctor_overlap EXCLUDE USING gist
    (doctor_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status <> 'CANCELLED'),
  ADD CONSTRAINT practice_sessions_room_overlap EXCLUDE USING gist
    (room_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status <> 'CANCELLED');

-- ---------------------------------------------------------------------------
-- 3. Paling banyak satu nomor aktif, dipanggil, dan sedang konsultasi
-- ---------------------------------------------------------------------------

CREATE UNIQUE INDEX queue_records_one_active_per_patient
  ON queue_records (practice_session_id, patient_id)
  WHERE status IN ('WAITING', 'CALLED', 'IN_CONSULTATION');

CREATE UNIQUE INDEX queue_records_one_called_per_session
  ON queue_records (practice_session_id) WHERE status = 'CALLED';

CREATE UNIQUE INDEX queue_records_one_consultation_per_session
  ON queue_records (practice_session_id) WHERE status = 'IN_CONSULTATION';

-- ---------------------------------------------------------------------------
-- 4. Nomor antrean dan kuota
-- ---------------------------------------------------------------------------

-- Nomor hanya bisa disimpan bila baru saja diambil dari sesi yang masih buka.
CREATE FUNCTION queue_records_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  session_row record;
BEGIN
  SELECT status, last_number INTO session_row
  FROM practice_sessions WHERE id = NEW.practice_session_id FOR UPDATE;

  -- Sesi yang tidak ada ditolak oleh foreign key, dengan pesan yang lebih jelas.
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF session_row.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Sesi tidak lagi menerima pasien' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number <> session_row.last_number THEN
    RAISE EXCEPTION 'Nomor antrean harus diambil dari sesi praktik' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'WAITING' THEN
    RAISE EXCEPTION 'Nomor baru harus berstatus menunggu' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER queue_records_before_insert BEFORE INSERT ON queue_records
  FOR EACH ROW EXECUTE FUNCTION queue_records_before_insert();

-- Identitas nomor tidak bisa diubah, dan status akhir tidak bisa dibuka kembali.
CREATE FUNCTION queue_records_before_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (NEW.id, NEW.clinic_id, NEW.appointment_id, NEW.practice_session_id, NEW.patient_id, NEW.number)
     IS DISTINCT FROM
     (OLD.id, OLD.clinic_id, OLD.appointment_id, OLD.practice_session_id, OLD.patient_id, OLD.number) THEN
    RAISE EXCEPTION 'Identitas nomor antrean tidak bisa diubah' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status AND OLD.status IN ('COMPLETED', 'CANCELLED', 'NO_SHOW') THEN
    RAISE EXCEPTION 'Status akhir tidak bisa diubah' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER queue_records_before_update BEFORE UPDATE ON queue_records
  FOR EACH ROW EXECUTE FUNCTION queue_records_before_update();

-- Satu-satunya tempat yang mengubah booked_count.
-- Selesai tetap memakai kuota; dibatalkan dan tidak hadir melepasnya.
CREATE FUNCTION queue_records_sync_booked_count() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  used_before boolean := false;
  used_after boolean := NEW.status NOT IN ('CANCELLED', 'NO_SHOW');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    used_before := OLD.status NOT IN ('CANCELLED', 'NO_SHOW');
  END IF;
  IF used_before <> used_after THEN
    UPDATE practice_sessions
    SET booked_count = booked_count + CASE WHEN used_after THEN 1 ELSE -1 END
    WHERE id = NEW.practice_session_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER queue_records_sync_booked_count AFTER INSERT OR UPDATE OF status ON queue_records
  FOR EACH ROW EXECUTE FUNCTION queue_records_sync_booked_count();

CREATE FUNCTION practice_sessions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.booked_count <> 0 OR NEW.last_number <> 0 THEN
      RAISE EXCEPTION 'Sesi baru harus mulai dari nomor nol' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Kedalaman 1 berarti perintah datang langsung, bukan dari trigger queue_records.
  IF NEW.booked_count <> OLD.booked_count AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'booked_count hanya diubah oleh database' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.last_number < OLD.last_number THEN
    RAISE EXCEPTION 'Nomor terakhir tidak bisa turun' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF OLD.status IN ('COMPLETED', 'CANCELLED') THEN
      RAISE EXCEPTION 'Status akhir sesi tidak bisa diubah' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'COMPLETED' AND EXISTS (
      SELECT 1 FROM queue_records
      WHERE practice_session_id = NEW.id AND status IN ('WAITING', 'CALLED', 'IN_CONSULTATION')
    ) THEN
      RAISE EXCEPTION 'Masih ada nomor aktif di sesi ini' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER practice_sessions_guard BEFORE INSERT OR UPDATE ON practice_sessions
  FOR EACH ROW EXECUTE FUNCTION practice_sessions_guard();

-- ---------------------------------------------------------------------------
-- 5. Larangan hapus, dengan satu pengecualian: demo yang sudah kedaluwarsa
-- ---------------------------------------------------------------------------

CREATE FUNCTION clinics_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.demo_expires_at IS NULL OR OLD.demo_expires_at > clock_timestamp() THEN
      RAISE EXCEPTION 'Hanya demo kedaluwarsa yang bisa dihapus' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  -- Klinik utama tidak bisa dijadikan demo, dan masa demo tidak bisa diperpanjang.
  IF (OLD.demo_expires_at IS NULL) <> (NEW.demo_expires_at IS NULL)
     OR NEW.demo_expires_at > OLD.demo_expires_at THEN
    RAISE EXCEPTION 'Masa berlaku demo hanya bisa dipercepat' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER clinics_guard BEFORE UPDATE OR DELETE ON clinics
  FOR EACH ROW EXECUTE FUNCTION clinics_guard();

-- Saat klinik demo dihapus, barisnya sudah tidak ada ketika hapus beruntun sampai
-- ke tabel ini. Selama kliniknya masih ada, penghapusan selalu ditolak.
CREATE FUNCTION reject_delete_while_clinic_exists() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM clinics WHERE id = OLD.clinic_id) THEN
    RAISE EXCEPTION 'Baris % tidak bisa dihapus', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END $$;

CREATE TRIGGER queue_records_no_delete BEFORE DELETE ON queue_records
  FOR EACH ROW EXECUTE FUNCTION reject_delete_while_clinic_exists();
CREATE TRIGGER activity_logs_no_delete BEFORE DELETE ON activity_logs
  FOR EACH ROW EXECUTE FUNCTION reject_delete_while_clinic_exists();

CREATE FUNCTION reject_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION '% pada % tidak diizinkan', TG_OP, TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER activity_logs_no_update BEFORE UPDATE ON activity_logs
  FOR EACH ROW EXECUTE FUNCTION reject_change();

-- TRUNCATE melewati trigger per baris, jadi perlu dijaga sendiri.
CREATE TRIGGER clinics_no_truncate BEFORE TRUNCATE ON clinics
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER queue_records_no_truncate BEFORE TRUNCATE ON queue_records
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER activity_logs_no_truncate BEFORE TRUNCATE ON activity_logs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- ---------------------------------------------------------------------------
-- 6. updated_at diisi jam database
-- ---------------------------------------------------------------------------

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'clinics', 'users', 'patient_profiles', 'clinic_staff', 'specializations', 'doctors', 'rooms',
    'clinic_services', 'clinic_hours', 'doctor_schedules', 'practice_sessions', 'appointments',
    'queue_records', 'notifications'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      table_name || '_set_updated_at', table_name
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Tabel tidak bisa dibaca lewat API publik Supabase
-- ---------------------------------------------------------------------------

-- RLS aktif tanpa satu pun kebijakan berarti semua ditolak. Aplikasi masuk sebagai
-- pemilik tabel, sehingga tidak terpengaruh. Tabel baru wajib melakukan hal yang sama,
-- dan pengujian memeriksanya.
DO $$
DECLARE
  table_name text;
BEGIN
  FOR table_name IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END $$;
