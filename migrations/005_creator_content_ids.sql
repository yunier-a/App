ALTER TABLE creator_video_watch_sessions
  ADD COLUMN IF NOT EXISTS content_id text;

UPDATE creator_video_watch_sessions
SET content_id = 'thread:' || thread_id
WHERE content_id IS NULL;

ALTER TABLE creator_video_watch_sessions
  ALTER COLUMN content_id SET NOT NULL;

ALTER TABLE creator_video_qualified_views
  ADD COLUMN IF NOT EXISTS content_id text;

UPDATE creator_video_qualified_views
SET content_id = 'thread:' || thread_id
WHERE content_id IS NULL;

ALTER TABLE creator_video_qualified_views
  ALTER COLUMN content_id SET NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'creator_video_qualified_views'::regclass
      AND contype = 'p'
      AND pg_get_constraintdef(oid) = 'PRIMARY KEY (viewer_id, thread_id)'
  ) THEN
    ALTER TABLE creator_video_qualified_views
      DROP CONSTRAINT creator_video_qualified_views_pkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'creator_video_qualified_views'::regclass
      AND contype = 'p'
      AND pg_get_constraintdef(oid) = 'PRIMARY KEY (viewer_id, content_id)'
  ) THEN
    ALTER TABLE creator_video_qualified_views
      ADD CONSTRAINT creator_video_qualified_views_pkey
      PRIMARY KEY (viewer_id, content_id);
  END IF;
END $$;
