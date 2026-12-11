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
