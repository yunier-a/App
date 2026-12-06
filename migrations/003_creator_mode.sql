ALTER TABLE users
  ADD COLUMN IF NOT EXISTS creator_mode_enabled boolean NOT NULL DEFAULT false;
