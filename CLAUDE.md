# Exam Drill

Local, single-user app that writes exam questions from past papers and adapts to the student.
Design: `docs/superpowers/specs/2026-12-23-adaptive-mastery-design.md`. It wins over the older
one beside it. `AGENTS.md` is a symlink to this file.

## Rules

- `papers/` and `data/` never leave this machine. No text from a real paper in the repo.
- Tests use the fake model. Anything that spends money is run by hand, with a cap.
- Every model request goes through `makeAsk` in `server/src/llm/ask.ts`.
- SQL only in `server/src/db/records.ts`. Schema changes are new numbered migrations.
- No course is special in the code.
- Pass marks are written before the measurement. A failed one is reported, not moved.
- `npm run typecheck`, `npm test` and `npm run build:web` pass before a commit.

## House rules

Each of these is a bug we had.

1. **Nothing before commit may hint at the answer.** Searching responses for the key is not
   enough. A figure's alt text named the right picture, and the progress view gave away why a
   question was chosen. Check every new field that reaches the page.
2. **Skipping clears nothing.** A skipped retest used to vanish. What is owed stays owed until
   it is answered.
3. **Save before you pay again.** Checks were sent before the first half was stored, and retries
   paid for the same verdict twice. Record each result as it arrives.
4. **Don't retry with the same input.** Six paid attempts went on one figure that could only give
   repeats. Change something or stop.
5. **The spend limit must never block marking.** A student at the limit could not hand in an
   answer. $1 is held back for it.
6. **Model replies don't match your fixtures.** The model wrote "Part 1", the code expected "1",
   and 74 of 99 answers were dropped in silence. Match labels loosely and count what is missing.
7. **Match on content, not numbers.** Solution copies number questions differently, so answers
   landed on the wrong question.
8. **A late reply belongs to the question that asked.** Otherwise it overwrites newer marking.
9. **Check the baseline as hard as the feature.** The old scheduler scored 0 of 200 because the
   simulation left out its buffer. Fixed, it scored 200 of 200.
10. **Restart the server after `build:web`.** A new page on an old server is a blank screen.
