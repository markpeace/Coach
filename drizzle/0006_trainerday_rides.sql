ALTER TABLE trainerday_auth ADD COLUMN upgrade_revision uuid;
CREATE TABLE trainerday_sync (
  athlete_id uuid PRIMARY KEY REFERENCES trainerday_links(athlete_id) ON DELETE CASCADE,
  revision uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  since timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  attempted_at timestamptz,
  lease uuid,
  issue text
);
CREATE TABLE trainerday_rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  athlete_id uuid NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  account text NOT NULL,
  source_key text NOT NULL,
  started_at timestamptz NOT NULL,
  day date NOT NULL,
  result jsonb NOT NULL,
  decision text NOT NULL DEFAULT 'review' CHECK (decision IN ('review','linked','unplanned','ignored')),
  workout_id uuid UNIQUE REFERENCES workouts(id) ON DELETE SET NULL,
  managed_version integer,
  version integer NOT NULL DEFAULT 1,
  UNIQUE(athlete_id,account,source_key)
);
CREATE INDEX trainerday_ride_day ON trainerday_rides(athlete_id,day);
