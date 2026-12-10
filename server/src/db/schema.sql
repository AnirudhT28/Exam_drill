CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE course (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE paper (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  stem TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('blank', 'solution')),
  blank_id INTEGER REFERENCES paper(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL,
  pdf_path TEXT NOT NULL,
  page_count INTEGER,
  weight REAL NOT NULL DEFAULT 1,
  excluded INTEGER NOT NULL DEFAULT 0,
  facts_json TEXT,
  error TEXT,
  UNIQUE (course_id, sha256)
);

CREATE TABLE page (
  paper_id INTEGER NOT NULL REFERENCES paper(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  image_path TEXT NOT NULL,
  regions_json TEXT NOT NULL,
  PRIMARY KEY (paper_id, number)
);

CREATE TABLE topic (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  toolkit_json TEXT NOT NULL,
  usual_mistakes_json TEXT NOT NULL
);

CREATE TABLE question_type (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  excluded INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE source_question (
  id INTEGER PRIMARY KEY,
  paper_id INTEGER NOT NULL REFERENCES paper(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  ref TEXT NOT NULL,
  first_number INTEGER NOT NULL,
  setup TEXT NOT NULL,
  type_id INTEGER REFERENCES question_type(id) ON DELETE SET NULL
);

CREATE TABLE source_part (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES source_question(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  prompt TEXT NOT NULL,
  kind TEXT NOT NULL,
  choices_json TEXT NOT NULL,
  points REAL,
  official_answer TEXT,
  official_steps_json TEXT,
  answer_legible INTEGER,
  unofficial_answer TEXT,
  mistakes_json TEXT
);

CREATE TABLE figure (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES source_question(id) ON DELETE CASCADE,
  part_id INTEGER REFERENCES source_part(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  page INTEGER NOT NULL,
  box_json TEXT NOT NULL,
  start_box_json TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('region', 'model')),
  slots_json TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('ok', 'two_figures', 'unsettled', 'not_a_figure')),
  reason TEXT,
  image_path TEXT,
  printed_json TEXT,
  description TEXT,
  marked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE spend (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  course_id INTEGER REFERENCES course(id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL,
  dollars REAL NOT NULL
);

CREATE TABLE step_done (
  course_id INTEGER NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  step TEXT NOT NULL,
  signature TEXT NOT NULL,
  PRIMARY KEY (course_id, scope, step)
);
