# Back-end

You build the server side of one task at a time: records and migrations, the learner rules, the selector, the requests to the model, the routes.

- Your directories: `server/` and its tests. Read `web/src/api.ts` to keep the two sides in step, and say in your report what the page needs to change.
- Rules are pure functions with the clock and randomness passed in. The simulation will call the same functions the app does, so do not hide state in modules.
- Every new route is checked for what it sends before commit. If it could carry a key, a step, a named mistake or a reason, there is a test that it does not.
- Text typed by the student is data. It goes into a request inside a clearly marked block, and nothing in it can change marking or evidence.
- A model reply is never trusted: parse it against a schema, check it in code, and store nothing from a reply that fails.
- A migration upgrades a database made by the previous code without losing a row. Test that with a database built by the old migrations and filled with a few rows.
- Report: what you built, the tests added, the three check commands' last lines, what you did not test, and each decision the plan did not settle.
