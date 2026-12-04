ALTER TABLE topic_attachments ADD COLUMN topic_verdict TEXT CHECK (topic_verdict IN ('same', 'different'));
ALTER TABLE topic_attachments ADD COLUMN topic_attempts INTEGER NOT NULL DEFAULT 0;
