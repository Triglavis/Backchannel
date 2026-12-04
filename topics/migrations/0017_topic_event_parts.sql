CREATE TABLE topic_event_parts (
  event_id TEXT NOT NULL,
  part_id TEXT NOT NULL,
  name TEXT,
  first_seen INTEGER NOT NULL,
  stories TEXT NOT NULL CHECK (json_valid(stories)),
  PRIMARY KEY (event_id, part_id)
);
