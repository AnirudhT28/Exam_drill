<img src="assets/icon.svg" width="64" height="64" alt="">

# Exam_harness

Created in [T3 Code](https://t3.codes).

## Run it

The ingestion pipeline is TypeScript on Node 24 LTS.

1. Install Node 24 LTS from https://nodejs.org (or unpack the `darwin-arm64` tarball to `~/.local/node` and put `~/.local/node/bin` on your `PATH`). Check with `node -v`.
2. `npm install`
3. `npm test` runs the tests; `npm run typecheck` checks types.
4. `npm run gentest -- --course "<name>" [--types 6] [--per-type 4] [--type-ids 3,7,9] [--plant] [--out <dir>]` generates and verifies question blocks for an ingested course and writes `run.json` and `blocks.md` (default `data/gentest/<course-name>`); it makes model requests and spends money.
5. `npm start` serves the drill at http://127.0.0.1:5175 (options: `-- --port <1024-65535>`, `--data <dir>`). It needs `ANTHROPIC_API_KEY` in the environment, listens on 127.0.0.1 only, and serves the built page from `web/dist` when that folder exists. Questions are prepared with model requests and spend money, up to the monthly ceiling.

The Python spike under `spike/` is separate and keeps its own virtual environment.
