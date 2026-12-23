-- Why a question was chosen for the student, and whether it follows up a miss: worked out when the question is planned and
-- again when it is served. `reason` is a cue, and leaves the server only with the feedback of a committed question. It is null
-- for a question given by the older rules, which do not have one.
ALTER TABLE question ADD COLUMN reason TEXT;
ALTER TABLE question ADD COLUMN follow_up INTEGER NOT NULL DEFAULT 0;
