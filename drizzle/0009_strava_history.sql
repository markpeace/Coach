ALTER TABLE strava_links
  ADD COLUMN include_private boolean NOT NULL DEFAULT false,
  ADD COLUMN history_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN scan_id uuid,
  ADD COLUMN scan_before timestamptz,
  ADD COLUMN scan_page integer NOT NULL DEFAULT 1 CHECK (scan_page > 0),
  ADD COLUMN full_checked_at timestamptz;
CREATE TABLE strava_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  athlete_id uuid NOT NULL REFERENCES strava_links(athlete_id) ON DELETE CASCADE,
  source_key text NOT NULL,
  sport_key text NOT NULL,
  kind_key text NOT NULL,
  started_at timestamptz NOT NULL,
  day date NOT NULL,
  box text NOT NULL,
  seen_in uuid NOT NULL,
  UNIQUE (athlete_id, source_key)
);
CREATE INDEX strava_history_date ON strava_history(athlete_id, day, started_at, id);
