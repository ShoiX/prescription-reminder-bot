-- Schema is locked as-is for now — no migration tooling. Changing a table
-- shape here is a deliberate decision, not a routine migration; see
-- CLAUDE.md's "Database schema" section before editing.

CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL UNIQUE,
  timezone TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE prescriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id),
  image_key TEXT NOT NULL,
  status TEXT NOT NULL,
  raw_extraction JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX prescriptions_user_id_idx ON prescriptions (user_id);

CREATE TABLE medications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id),
  prescription_id BIGINT NOT NULL REFERENCES prescriptions (id),
  medicine TEXT NOT NULL,
  sig TEXT NOT NULL,
  schedule JSONB NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX medications_user_id_idx ON medications (user_id);
CREATE INDEX medications_prescription_id_idx ON medications (prescription_id);

CREATE TABLE doses (
  id BIGSERIAL PRIMARY KEY,
  medication_id BIGINT NOT NULL REFERENCES medications (id),
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  sent_at TIMESTAMPTZ,
  UNIQUE (medication_id, scheduled_at)
);

CREATE INDEX doses_medication_id_idx ON doses (medication_id);
CREATE INDEX doses_scheduled_at_idx ON doses (scheduled_at);
