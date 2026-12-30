-- How many hint rungs the student has been shown on each part of a question, as a JSON object from part label to count,
-- for instance {"a": 2}. It stays with the question when it is skipped, so a reload or a restart shows the same rungs again.
ALTER TABLE question ADD COLUMN hints_json TEXT NOT NULL DEFAULT '{}';
