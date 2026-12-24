ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed'));

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
