CREATE TABLE topic_node_interests (
  node_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  interest TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  judged_at INTEGER NOT NULL
);
