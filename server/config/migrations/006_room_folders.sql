ALTER TABLE room_files
  ADD COLUMN IF NOT EXISTS is_folder BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE room_files
  ALTER COLUMN name TYPE VARCHAR(240);

ALTER TABLE room_files
  DROP CONSTRAINT IF EXISTS room_files_language_check;

ALTER TABLE room_files
  ADD CONSTRAINT room_files_language_check
  CHECK (language IN ('python', 'cpp', 'folder'));
