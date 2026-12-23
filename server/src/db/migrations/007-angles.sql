-- The angle map: the distinct ideas inside each question type. `kind` is
--   type:    the angle that stands for the whole question type. Every type has exactly one, from the start. It is the type's
--            angle for as long as the type has no mapped ones, and keeps the questions written in that time afterwards.
--   mapped:  an angle of the current map.
--   retired: an angle a later map no longer has. It stays because questions were written for it; they are not moved.
--
-- Ids are never used again, even after a new topic map deletes every angle: a question still being written holds its angle's
-- id, and must find it gone rather than find another angle there.
CREATE TABLE angle (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id INTEGER NOT NULL REFERENCES question_type(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('type', 'mapped', 'retired')),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  mistakes_json TEXT NOT NULL
);
CREATE INDEX angle_by_type ON angle (type_id, kind);
CREATE UNIQUE INDEX angle_whole_type ON angle (type_id) WHERE kind = 'type';

-- A student needs `requires_id` before `angle_id`. Both are in one course, and the links have no cycle; the code checks this.
CREATE TABLE angle_requires (
  angle_id INTEGER NOT NULL REFERENCES angle(id) ON DELETE CASCADE,
  requires_id INTEGER NOT NULL REFERENCES angle(id) ON DELETE CASCADE,
  PRIMARY KEY (angle_id, requires_id)
);

-- The mapped angle of a reference part; null while its question type has no map, which reads as the whole-type angle.
ALTER TABLE source_part ADD COLUMN angle_id INTEGER REFERENCES angle(id) ON DELETE SET NULL;

-- A generated question's primary angle, and the angle of each of its parts. They never change once the question is stored.
ALTER TABLE question ADD COLUMN angle_id INTEGER REFERENCES angle(id) ON DELETE CASCADE;
CREATE TABLE question_part_angle (
  question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  angle_id INTEGER NOT NULL REFERENCES angle(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, label)
);

INSERT INTO angle (type_id, kind, name, description, mistakes_json) SELECT id, 'type', name, '', '[]' FROM question_type ORDER BY id;
UPDATE question SET angle_id = (SELECT a.id FROM angle a WHERE a.type_id = question.type_id);
INSERT OR IGNORE INTO question_part_angle (question_id, label, angle_id)
  SELECT q.id, json_extract(p.value, '$.label'), q.angle_id FROM question q, json_each(q.block_json, '$.parts') p;

-- Question type ids can come round again, so a set already out is tied to the angles its types have now.
UPDATE prepared_set SET items_json = (
  SELECT json_group_array(json_set(i.value, '$.angleId', (SELECT a.id FROM angle a WHERE a.type_id = json_extract(i.value, '$.typeId'))))
  FROM json_each(prepared_set.items_json) i
) WHERE stage IN ('writing', 'checking');
