CREATE TABLE strava_pairings (
  athlete_id uuid PRIMARY KEY REFERENCES athletes(id) ON DELETE CASCADE,
  challenge text NOT NULL UNIQUE,
  browser_hash text NOT NULL,
  phase text NOT NULL CHECK (phase in ('authorize','confirm')),
  box text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE strava_links (
  athlete_id uuid PRIMARY KEY REFERENCES athletes(id) ON DELETE CASCADE,
  account text NOT NULL UNIQUE,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  grant_box text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  lease uuid,
  attempted_at timestamptz,
  checked_at timestamptz,
  retry_at timestamptz,
  issue text,
  cache_box text,
  connected_at timestamptz NOT NULL DEFAULT now()
);
