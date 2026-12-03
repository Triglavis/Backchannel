CREATE TABLE topic_node_redirects (
  from_id TEXT PRIMARY KEY,
  to_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX topic_node_redirects_by_target ON topic_node_redirects(to_id);
