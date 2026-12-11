-- A figure on which a new question of a type came out as a repeat of an earlier one: no more questions of that type are
-- written on it, so the repeat is paid for once.
CREATE TABLE figure_used_up (
  type_id INTEGER NOT NULL REFERENCES question_type(id) ON DELETE CASCADE,
  figure_id INTEGER NOT NULL REFERENCES figure(id) ON DELETE CASCADE,
  PRIMARY KEY (type_id, figure_id)
);

-- A set of questions prepared through the batch service at half price. `stage` is what the open remote batch is doing:
-- writing the questions, then checking them; `done` and `stopped` are final. `reserve` is the dollars still set aside for it.
CREATE TABLE prepared_set (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('writing', 'checking', 'done', 'stopped')),
  remote_id TEXT,
  items_json TEXT NOT NULL,
  asked INTEGER NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0,
  reserve REAL NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  note TEXT
);
