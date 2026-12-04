CREATE TABLE topic_pair_judgments (
  left_id TEXT NOT NULL,
  right_id TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('same', 'different')),
  attempts INTEGER NOT NULL DEFAULT 1,
  judged_at INTEGER NOT NULL,
  PRIMARY KEY (left_id, right_id)
);

CREATE INDEX topic_pair_judgments_by_right ON topic_pair_judgments(right_id);
