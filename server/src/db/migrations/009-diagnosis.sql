-- Why a part of a committed block was missed: one row per missed part, made when the student submits the block's lines.
-- `line_json` is what the student typed, as a JSON string, so every character comes back as it was. `state` is
--   waiting:  the request is out. A row still waiting after a restart has failed; it is not asked again.
--   done:     the cause is settled, which may be `unknown`.
--   failed:   the request failed or was refused.
--   declined: the student said the cause was wrong.
-- `cause` is `unknown`, with no description, in every state but `done`. `asked` is 1 for a part the block's one request was
-- made for. The angle is the part's in `question_part_angle`.
CREATE TABLE diagnosis (
  question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  line_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting', 'done', 'failed', 'declined')),
  asked INTEGER NOT NULL,
  cause TEXT NOT NULL DEFAULT 'unknown' CHECK (cause IN ('method', 'setup', 'slip', 'prerequisite', 'misread', 'unknown')),
  description TEXT,
  confident INTEGER NOT NULL DEFAULT 0,
  prerequisite_angle_id INTEGER REFERENCES angle(id) ON DELETE SET NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (question_id, label)
);
