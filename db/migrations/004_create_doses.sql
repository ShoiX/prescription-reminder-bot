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
