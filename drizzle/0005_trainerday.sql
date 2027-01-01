CREATE TABLE trainerday_auth (
  athlete_id uuid PRIMARY KEY REFERENCES athletes(id) ON DELETE CASCADE,
  challenge text NOT NULL UNIQUE,
  phase text NOT NULL CHECK (phase IN ('ticket','state','pair')),
  browser_hash text,
  pending text,
  expires_at timestamptz NOT NULL
);
CREATE TABLE trainerday_links (
  athlete_id uuid PRIMARY KEY REFERENCES athletes(id) ON DELETE CASCADE,
  account text NOT NULL UNIQUE,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  grant_box text NOT NULL,
  connected_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE trainerday_deliveries (
  athlete_id uuid NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  account text NOT NULL,
  session_ref text NOT NULL,
  receipt_id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_key text NOT NULL UNIQUE,
  fingerprint text NOT NULL,
  snapshot jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','verified','review','uncertain','rejected')),
  event_id text,
  workout_id text,
  issues jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  PRIMARY KEY (athlete_id,account,session_ref),
  UNIQUE (account,event_id)
);
