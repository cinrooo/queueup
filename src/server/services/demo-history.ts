import "server-only";
import type { Tx } from "./locks";

/**
 * Riwayat fiktif supaya laporan di demo punya isi. Ditulis sebagai satu blok SQL karena
 * nomor harus diambil satu per satu dari sesinya, dan ratusan perintah terpisah terlalu lambat.
 * Semua constraint dan trigger tetap berlaku. Hasilnya selalu sama untuk masukan yang sama.
 *
 * Pasien digilir, jadi tidak ada yang mencapai batas tiga kali tidak hadir.
 */
export async function addPastSessions(tx: Tx, input: { clinicId: string; days: number; patients: number }) {
  if (![input.days, input.patients].every((value) => Number.isInteger(value) && value > 0)) throw new Error("Masukan riwayat tidak sah.");
  // Blok DO tidak menerima parameter, jadi nilainya dititipkan ke pengaturan transaksi ini.
  await tx.$queryRaw`
    SELECT set_config('queueup.clinic', ${input.clinicId}, true), set_config('queueup.days', ${String(input.days)}, true),
           set_config('queueup.patients', ${String(input.patients)}, true)`;
  await tx.$executeRawUnsafe(BLOCK);
}

const BLOCK = `
DO $$
DECLARE
  clinic uuid := current_setting('queueup.clinic')::uuid;
  days int := current_setting('queueup.days')::int;
  people int := current_setting('queueup.patients')::int;
  first_names text[] := ARRAY['Andini','Bayu','Candra','Dewi','Erlangga','Farah','Galih','Hesti','Irfan','Kartika','Lukman','Melati'];
  last_names text[] := ARRAY['Prasetyo','Rahayu','Santoso','Utami','Wibowo'];
  today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  patient_ids uuid[] := '{}';
  user_ids uuid[] := '{}';
  person_name text;
  new_user uuid;
  new_patient uuid;
  pattern record;
  day date;
  opens timestamptz;
  session uuid;
  appointment uuid;
  record_id uuid;
  issued int;
  total int;
  counter int := 0;
  who int;
  clock timestamptz;
  arrived timestamptz;
  outcome int;
BEGIN
  FOR i IN 1..people LOOP
    person_name := first_names[(i - 1) % 12 + 1] || ' ' || last_names[(i - 1) % 5 + 1];
    INSERT INTO users (clinic_id, name, email, role) VALUES (clinic, person_name, gen_random_uuid() || '@' || clinic || '.demo.test', 'PATIENT') RETURNING id INTO new_user;
    INSERT INTO patient_profiles (clinic_id, user_id, name, phone) VALUES (clinic, new_user, person_name, '08000' || lpad(i::text, 7, '9')) RETURNING id INTO new_patient;
    user_ids := user_ids || new_user;
    patient_ids := patient_ids || new_patient;
  END LOOP;

  FOR offset_days IN REVERSE days..1 LOOP
    day := today - offset_days;
    CONTINUE WHEN extract(isodow FROM day) = 7;
    FOR pattern IN
      SELECT DISTINCT ON (doctor_id) doctor_id, room_id, slot, start_minute, end_minute, quota
      FROM doctor_schedules WHERE clinic_id = clinic ORDER BY doctor_id, day_of_week, start_minute
    LOOP
      opens := (day + make_interval(mins => pattern.start_minute)) AT TIME ZONE 'Asia/Jakarta';
      INSERT INTO practice_sessions (clinic_id, doctor_id, room_id, session_date, slot, starts_at, ends_at, quota)
      VALUES (clinic, pattern.doctor_id, pattern.room_id, day, pattern.slot, opens,
              (day + make_interval(mins => pattern.end_minute)) AT TIME ZONE 'Asia/Jakarta', pattern.quota)
      RETURNING id INTO session;
      total := least(pattern.quota, people, pattern.quota / 2 + (counter * 7 + offset_days * 3) % (pattern.quota / 2 + 1));
      clock := opens;
      FOR i IN 1..total LOOP
        counter := counter + 1;
        who := counter % people + 1;
        outcome := counter % 23; -- 2 tidak hadir, 3 batal, sisanya selesai.
        UPDATE practice_sessions SET last_number = last_number + 1 WHERE id = session RETURNING last_number INTO issued;
        INSERT INTO appointments (clinic_id, patient_id, practice_session_id, source, created_by_id, created_at)
        VALUES (clinic, patient_ids[who], session, CASE WHEN counter % 3 = 0 THEN 'WALK_IN' ELSE 'ONLINE' END::appointment_source, user_ids[who], opens - interval '1 day')
        RETURNING id INTO appointment;
        INSERT INTO queue_records (clinic_id, appointment_id, practice_session_id, patient_id, number, created_at)
        VALUES (clinic, appointment, session, patient_ids[who], issued, opens - interval '1 day') RETURNING id INTO record_id;
        IF outcome IN (4, 13) THEN
          UPDATE queue_records SET status = 'NO_SHOW', finished_at = opens + interval '3 hours' WHERE id = record_id;
        ELSIF outcome IN (7, 16, 20) THEN
          UPDATE queue_records SET status = 'CANCELLED', finished_at = opens - interval '5 hours' WHERE id = record_id;
          UPDATE appointments SET cancelled_by = CASE WHEN outcome = 7 THEN 'RECEPTIONIST' ELSE 'PATIENT' END::cancelled_by,
                 cancel_reason = CASE WHEN outcome = 7 THEN 'Pasien menelepon' END WHERE id = appointment;
        ELSE
          arrived := greatest(opens - interval '15 minutes', clock - make_interval(mins => 6 + counter * 5 % 19));
          clock := greatest(clock, arrived);
          UPDATE queue_records SET status = 'COMPLETED', is_present = true, checked_in_at = arrived, call_count = 1, called_at = clock,
                 started_at = clock + interval '1 minute', finished_at = clock + make_interval(mins => 9 + counter * 3 % 8) WHERE id = record_id;
          clock := clock + make_interval(mins => 9 + counter * 3 % 8);
        END IF;
      END LOOP;
      UPDATE practice_sessions SET status = 'COMPLETED', closed_at = ends_at WHERE id = session;
    END LOOP;
  END LOOP;
END $$`;
