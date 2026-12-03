CREATE TABLE topic_occurrence_judgments (
  left_id TEXT NOT NULL,
  right_id TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('same', 'different')),
  attempts INTEGER NOT NULL DEFAULT 1,
  judged_at INTEGER NOT NULL,
  PRIMARY KEY (left_id, right_id)
);

CREATE INDEX topic_occurrence_judgments_by_right ON topic_occurrence_judgments(right_id);
