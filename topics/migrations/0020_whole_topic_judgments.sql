CREATE TABLE whole_topic_judgments (
  left_id TEXT NOT NULL,
  right_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('same', 'different')),
  attempts INTEGER NOT NULL DEFAULT 1,
  judged_at INTEGER NOT NULL,
  PRIMARY KEY (left_id, right_id)
);
