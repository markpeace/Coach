-- Optional, account-scoped recording consent. No current profile is opted in by migration.
ALTER TABLE trainerday_sync ADD COLUMN detail_since timestamptz;
ALTER TABLE trainerday_sync ADD COLUMN detail_revision integer NOT NULL DEFAULT 0;
ALTER TABLE trainerday_sync ADD COLUMN detail_zones jsonb NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX trainerday_ride_owner ON trainerday_rides (athlete_id,id);
CREATE TABLE cycling_streams (
  ride_id uuid PRIMARY KEY,
  athlete_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  start_at timestamptz NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  info jsonb,
  packed text,
  notes jsonb NOT NULL DEFAULT '[]',
  issue text,
  FOREIGN KEY (athlete_id,ride_id) REFERENCES trainerday_rides(athlete_id,id) ON DELETE CASCADE,
  CHECK ((packed IS NULL) = (info IS NULL))
);
CREATE INDEX cycling_stream_owner ON cycling_streams(athlete_id,start_at);
