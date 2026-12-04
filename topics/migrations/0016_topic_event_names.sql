CREATE TABLE topic_event_names (
  node_id TEXT PRIMARY KEY,
  name TEXT,
  verdict TEXT CHECK (verdict IN ('named', 'none')),
  members INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  named_at INTEGER NOT NULL
);
