-- The retest queue: a question type the student got something wrong on, waiting to come back as a new block. A type is on it
-- at most once per course. `question_id` is the missed block; the gap before the retest is counted from its commit.
CREATE TABLE retest (
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  type_id INTEGER NOT NULL REFERENCES question_type(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
  PRIMARY KEY (course_id, type_id)
);

-- A block that was served as a retest, so the page can say so for as long as the block is shown.
ALTER TABLE question ADD COLUMN retest INTEGER NOT NULL DEFAULT 0;
