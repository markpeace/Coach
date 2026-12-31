CREATE TABLE everyday_records (
  athlete_id uuid NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  on_date date,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (athlete_id, item_key, version)
);
CREATE INDEX everyday_period ON everyday_records (athlete_id,on_date);
