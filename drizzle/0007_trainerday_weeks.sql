CREATE TABLE trainerday_weeks (
  athlete_id uuid NOT NULL REFERENCES trainerday_links(athlete_id) ON DELETE CASCADE,
  scope text NOT NULL,
  revision uuid NOT NULL,
  enabled boolean NOT NULL,
  plan_version integer NOT NULL DEFAULT 0,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  pending boolean NOT NULL DEFAULT false,
  report jsonb,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (athlete_id,scope)
);
ALTER TABLE trainerday_deliveries ADD COLUMN calendar_hash text;
ALTER TABLE trainerday_deliveries ADD COLUMN pending_change jsonb;
ALTER TABLE trainerday_deliveries ADD COLUMN retired boolean NOT NULL DEFAULT false;
