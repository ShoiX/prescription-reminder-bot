CREATE TABLE prescriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id),
  image_key TEXT NOT NULL,
  status TEXT NOT NULL,
  raw_extraction JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX prescriptions_user_id_idx ON prescriptions (user_id);
