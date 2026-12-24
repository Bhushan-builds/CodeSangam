CREATE TABLE IF NOT EXISTS room_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  language VARCHAR(20) NOT NULL CHECK (language IN ('python', 'cpp')),
  yjs_state BYTEA NOT NULL,
  plain_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_room_files_unique_name
  ON room_files(room_id, LOWER(name));

CREATE INDEX IF NOT EXISTS idx_room_files_room_created
  ON room_files(room_id, created_at ASC);

-- Only fill rooms that have no files yet, preserving existing room_documents
INSERT INTO room_files (room_id, name, language, yjs_state, plain_text, updated_at)
SELECT
  rd.room_id,
  CASE WHEN r.language = 'cpp' THEN 'main.cpp' ELSE 'main.py' END,
  r.language,
  rd.yjs_state,
  rd.plain_text,
  rd.updated_at
FROM room_documents rd
INNER JOIN rooms r ON r.id = rd.room_id
WHERE NOT EXISTS (
  SELECT 1 FROM room_files rf WHERE rf.room_id = rd.room_id
);
