-- Tiruan bagian Supabase yang dipakai QueueUp, mengikuti dokumentasi resminya.
-- Hanya untuk pengujian. Lulus di sini tidak membuktikan Supabase sungguhan bekerja.
DROP SCHEMA IF EXISTS realtime CASCADE;
CREATE SCHEMA realtime;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;

CREATE TABLE realtime.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic text NOT NULL,
  extension text NOT NULL,
  payload jsonb,
  event text,
  private boolean DEFAULT false,
  inserted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA realtime TO authenticated;
GRANT SELECT, INSERT ON realtime.messages TO authenticated;

CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('realtime.topic', true), '') $$;

CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO realtime.messages (payload, event, topic, private, extension) VALUES (payload, event, topic, private, 'broadcast');
  -- Pengganti pembacaan WAL: NOTIFY juga baru terkirim setelah COMMIT.
  PERFORM pg_notify('realtime_tiruan', json_build_object('topic', topic, 'event', event, 'payload', payload, 'private', private)::text);
END $$;
