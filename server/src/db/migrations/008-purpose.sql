-- What a block is for, which goes with each of its attempts as evidence. Every block made so far is a plain question on its
-- angle, `first`; the others answer a miss, or check again what was right earlier.
ALTER TABLE question ADD COLUMN purpose TEXT NOT NULL DEFAULT 'first'
  CHECK (purpose IN ('first', 'recognise', 'setup', 'check', 'stepback', 'variation', 'recheck'));
