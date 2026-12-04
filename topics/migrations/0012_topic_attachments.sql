CREATE TABLE topic_attachments (
  story_id TEXT NOT NULL,
  storyline_id TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('yes', 'no')),
  attempts INTEGER NOT NULL DEFAULT 1,
  judged_at INTEGER NOT NULL,
  PRIMARY KEY (story_id, storyline_id)
);

CREATE INDEX topic_attachments_by_storyline ON topic_attachments(storyline_id);
