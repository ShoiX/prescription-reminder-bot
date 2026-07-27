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
