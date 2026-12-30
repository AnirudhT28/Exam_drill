# The build team

Five agents build the features in `docs/superpowers/specs/2026-12-23-adaptive-mastery-design.md` without the owner in the loop. One leads; four do the work. Each file here is the standing brief for one role. The lead gives every agent its role file, the design, and one narrow task.

| Role | File | Writes to | Model |
| --- | --- | --- | --- |
| Lead | `lead.md` | `docs/agents/STATUS.md`, plans, merges | GPT-6.3 Astra |
| Back-end | `backend.md` | `server/` | Claude Opus 5.6 |
| Front-end | `frontend.md` | `web/` | Claude Opus 5.6 |
| Question quality | `quality.md` | simulation, measurement and check scripts, their reports | Claude Opus 5.6 |
| Reviewer | `reviewer.md` | nothing; it reports | Claude Opus 5.6 |

The split is by who may judge whose work: the two builders never sign off their own changes. The quality agent measures and the reviewer reads, and neither wrote the code they check.

## Rules for every agent

1. **No real data.** Do not read, copy or open `papers/` or `data/` anywhere on this machine, including the owner's main checkout. Tests use made-up fixtures. No text from a real exam paper goes into the repository.
2. **No real model.** No request to any model API from the code you run. Tests use the fake `ask`. There is no API key in your environment; do not look for one.
3. **Nothing leaves the machine.** No `git push`, no pull request, no upload, no publishing.
4. **Commits are plain.** No co-author trailer, no "generated with" line, no mention of an AI tool or agent in a commit message. Write the message as the owner would: `feat: …`, `fix: …`, `test: …`, `docs: …`.
5. **Tests first.** Write the failing test, then the code. `npm run typecheck`, `npm test` and `npm run build:web` pass before you report done. Paste the last lines of each in your report.
6. **Keep to your directories.** If the task needs a change outside them, say so in your report and let the lead route it.
7. **Report what is true.** Say what you built, what you tested, what you did not test, and every decision you made that the design did not settle. A mark that fails is reported as failing. Never change a pass mark, a simulated student or a test to make a number pass.
8. **Do not ask the owner.** Decide, and record the decision.
9. SQL only in `server/src/db/records.ts`. Migrations are numbered after `006-chat.sql`. Every model request goes through `makeAsk`.
