<img src="assets/icon.svg" width="64" height="64" alt="">

# Exam_harness

Created in [T3 Code](https://t3.codes).

## Run it

The ingestion pipeline is TypeScript on Node 24 LTS.

1. Install Node 24 LTS from https://nodejs.org (or unpack the `darwin-arm64` tarball to `~/.local/node` and put `~/.local/node/bin` on your `PATH`). Check with `node -v`.
2. `npm install`
3. `npm test` runs the tests; `npm run typecheck` checks types.

The Python spike under `spike/` is separate and keeps its own virtual environment.
