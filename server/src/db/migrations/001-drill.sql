ALTER TABLE figure ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0;

CREATE TABLE question (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  type_id INTEGER NOT NULL REFERENCES question_type(id) ON DELETE CASCADE,
  figure_id INTEGER REFERENCES figure(id) ON DELETE SET NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'exam', 'stretch')),
  block_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'served', 'committed', 'reported')),
  created_at TEXT NOT NULL,
  served_at TEXT,
  committed_at TEXT,
  seconds_to_produce REAL NOT NULL,
  answers_json TEXT,
  result_json TEXT
);

CREATE INDEX question_by_course ON question (course_id, status);

CREATE TABLE topic_level (
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  level INTEGER NOT NULL DEFAULT 2,
  streak_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (course_id, topic_id)
);
