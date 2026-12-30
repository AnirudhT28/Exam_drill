-- The side chat: one row per exchange, a message the student typed about a question and the reply it got. `before_commit` is 1
-- when the message was sent while the question was still being answered; such a message counts as help. The rows go with
-- their question when it is deleted.
CREATE TABLE chat_exchange (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
  asked TEXT NOT NULL,
  reply TEXT NOT NULL,
  at TEXT NOT NULL,
  before_commit INTEGER NOT NULL
);
CREATE INDEX chat_exchange_question ON chat_exchange (question_id, id);
