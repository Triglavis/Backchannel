CREATE TABLE topic_comment_grades (
  comment_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('react', 'adds')),
  attempts INTEGER NOT NULL DEFAULT 1,
  judged_at INTEGER NOT NULL
);

CREATE INDEX topic_comment_grades_by_thread ON topic_comment_grades(thread_id);

CREATE TABLE topic_comment_grade_file (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generated_at INTEGER NOT NULL,
  body TEXT NOT NULL
);
