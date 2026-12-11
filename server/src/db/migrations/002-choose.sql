-- A served question the student skipped goes back to ready with the time it was skipped; it is then only opened by choice.
ALTER TABLE question ADD COLUMN skipped_at TEXT;
-- A block produced because the student asked for its question type; it is served ahead of other ready blocks.
ALTER TABLE question ADD COLUMN requested INTEGER NOT NULL DEFAULT 0;

-- The topics the student chose to drill; none means every topic.
CREATE TABLE course_focus (
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  PRIMARY KEY (course_id, topic_id)
);
