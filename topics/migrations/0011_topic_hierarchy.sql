CREATE TABLE topic_nodes (
  id TEXT PRIMARY KEY,
  level TEXT NOT NULL CHECK (level IN ('storyline', 'theme')),
  parent_id TEXT,
  interest TEXT NOT NULL,
  name TEXT,
  name_attempts INTEGER NOT NULL DEFAULT 0,
  centroid TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX topic_nodes_by_parent ON topic_nodes(parent_id);

CREATE TABLE topic_story_parents (
  story_id TEXT PRIMARY KEY,
  storyline_id TEXT,
  interest TEXT NOT NULL,
  centroid TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX topic_story_parents_by_storyline ON topic_story_parents(storyline_id);

CREATE TABLE interest_centroids (
  interest TEXT NOT NULL,
  model TEXT NOT NULL,
  revision TEXT NOT NULL,
  centroid TEXT NOT NULL,
  PRIMARY KEY (interest, model, revision)
);

CREATE TABLE topic_placement (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generated_at INTEGER NOT NULL,
  body TEXT NOT NULL
);
