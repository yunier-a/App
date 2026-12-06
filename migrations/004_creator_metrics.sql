CREATE TABLE IF NOT EXISTS creator_video_watch_sessions (
  session_id uuid PRIMARY KEY,
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id text NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 1 AND 14400),
  watched_seconds integer NOT NULL DEFAULT 0 CHECK (watched_seconds BETWEEN 0 AND 3600),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (viewer_id <> creator_id)
);

CREATE INDEX IF NOT EXISTS creator_video_watch_creator_updated_idx
  ON creator_video_watch_sessions (creator_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS creator_video_qualified_views (
  viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id text NOT NULL,
  qualified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (viewer_id, thread_id),
  CHECK (viewer_id <> creator_id)
);

CREATE INDEX IF NOT EXISTS creator_video_views_creator_qualified_idx
  ON creator_video_qualified_views (creator_id, qualified_at DESC);
