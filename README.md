<img src="assets/icon.svg" width="64" height="64" alt="">

# Exam_harness

Created in [T3 Code](https://t3.codes).

## Run it

The ingestion pipeline is TypeScript on Node 24 LTS.

1. Install Node 24 LTS from https://nodejs.org (or unpack the `darwin-arm64` tarball to `~/.local/node` and put `~/.local/node/bin` on your `PATH`). Check with `node -v`.
2. `npm install`
3. `npm test` runs the tests; `npm run typecheck` checks types.
4. `npm run gentest -- --course "<name>" [--types 6] [--per-type 4] [--type-ids 3,7,9] [--plant] [--out <dir>]` generates and verifies question blocks for an ingested course and writes `run.json` and `blocks.md` (default `data/gentest/<course-name>`); it makes model requests and spends money.
5. Start the drill with your key in the environment:

   ```sh
   ANTHROPIC_API_KEY=<your key> npm start
   ```

   then open http://127.0.0.1:5175. `npm start` builds the page into `web/dist` first, then serves it and the API on 127.0.0.1 only (options: `-- --port <1024-65535>`, `--data <dir>`). It stops with a message if the port is already in use. Questions are prepared with model requests and spend money, up to the monthly limit ($20 unless changed); $1 of it is kept back for checking answers.
6. `npm run ceiling -- <dollars>` sets the monthly limit (1 to 500, to the cent) and prints it; the page can raise it too once it is reached.
7. To pay about half as much, prepare questions ahead: on the Questions page, "Prepare a set for later" sends up to 40 questions to Anthropic's batch service, which writes and checks them at half price, usually within minutes to a few hours and within two days at most. The server looks for the finished set once a minute while it runs, and picks it up after a restart. The drill then serves those questions with no wait and no further cost.

The Python spike under `spike/` is separate and keeps its own virtual environment.

### Turn on adaptive practice for an ingested course

An angle is one skill within a question type. To build the course's angle map, set `ANTHROPIC_API_KEY` in the environment and run the following paid command. If you use a custom database directory, append the same `--data <dir>` you use for the drill.

```sh
npx tsx server/src/cli.ts angles --course "<name>"
```

The first build asks once per type with usable questions. Running it again with unchanged input makes no requests. A rebuild can retire an angle when its description changes. The command reports retired angles and how many questions remain on them. That history stays attached to the old angle.

Reload the course to see **Set** and **Mistakes**. Set shows how many angles you have mastered and a lower bound on the questions remaining. Mastery takes three correct parts without help across at least two questions, with at least 48 hours between the first and last qualifying answers. A miss after mastery makes the angle shaky.

After checking an answer, you can describe how you approached each missed part and choose **Find out why**. This can make a paid diagnosis request. You can keep practising while it runs. The drill explains a follow-up after you check it. Progress hides possible clues while you answer and may omit mistakes related to a question you put aside. Courses without a map keep the topic-level drill and retests by type.

### Try it on a made-up course

No paper is needed to see the adaptive drill:

```sh
npm run demo
```

This stores a small made-up course (3 topics, 12 angles) in `data/demo`, builds the page, starts the drill at http://127.0.0.1:5180 and opens it in the browser. Ctrl-C stops it. Storing the course makes no model request and costs nothing. The questions are written by the real model as you go, roughly 10 cents each, up to a monthly limit of $5 that the command sets on a new demo directory; a limit you have set yourself is kept.

It needs a credential and looks for one in this order: `ANTHROPIC_API_KEY` in the environment, `ANTHROPIC_AUTH_TOKEN` in the environment, then a sign-in from the `ant` command (install it, run `ant auth login` once; a sign-in lasts about eight hours). With none of these it stops and says so.

Options go after `--`: `npm run demo -- --port <1024-65535> --data <dir> --no-open`. `npm run demo:seed -- --data <dir>` only stores the course.

### Check the feature with made-up material

- `npm run simulate` runs offline and regenerates the [simulation tables](docs/reports/f7-simulation.md) and [JSON](docs/reports/f7-simulation.json). The [findings](docs/reports/f7-findings.md) explain two missed targets for early identification and questions saved.
- `npm run realcheck -- --budget 5 --out ./fixture-check` **spends money** and requires `ANTHROPIC_API_KEY`. It uses a made-up course in memory. Choose a new or empty directory with an existing parent. Read `results.md` for the questions and scores and `results.json` for the detailed record. The check measures map agreement, 20 diagnoses and six kinds of follow-up. A judge that recognizes just the angle has a one-in-two chance of guessing the intended mistake from the two matching options.

The check needs at least $3.40 to start, including $1 held back for judging. Even $5 can yield a partial report. Exit code 0 means the run finished, 1 means it did not start, and 2 means it stopped early. **Each run starts over.** Before retrying, subtract the maximum possible cost of every earlier run from the $5 allowance. Stop if there is too little left. If interrupted, use the latest JSON record, which can be one save ahead of the Markdown report.
