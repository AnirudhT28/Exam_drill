import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db/open.js";
import { anglesOf, getSetting } from "../src/db/records.js";
import { buildAngles } from "../src/ingest/angles.js";
import { COURSE_NAME, seedAngleFixture } from "./angleFixture.js";
import { fixtureReply } from "./angleModel.js";
import { tmpDir } from "./fixtures.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const tsx = join(root, "node_modules", ".bin", "tsx");

/** Runs the command with no API key, from `cwd`; these runs never reach a model request. */
function cli(cwd: string, ...args: string[]) {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const r = spawnSync(tsx, [join(root, "server", "src", "cli.ts"), ...args], { cwd, env, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe("cli", () => {
  it("ingest reports a paper that fails, exits 1, and export writes the spike shape", () => {
    const dir = tmpDir();
    writeFileSync(join(dir, "notes.pdf"), "not a PDF");
    const ingest = cli(dir, "ingest", "--course", "C", "notes.pdf", "--data", "store");
    expect(ingest.code).toBe(1);
    const report = JSON.parse(ingest.out.slice(ingest.out.indexOf("{\n")));
    expect(report).toMatchObject({ requests: 0, dollars: 0, stopped: null, papers: [{ stem: "notes", questions: 0 }] });
    expect(report.papers[0].error).toMatch(/notes\.pdf/);

    const exported = cli(dir, "export", "--course", "C", "--out", "out/c.json", "--data", "store");
    expect(exported.code).toBe(0);
    const papers = JSON.parse(readFileSync(join(dir, "out", "c.json"), "utf8"));
    expect(papers).toEqual([{ paper: "notes", questions: [], error: report.papers[0].error }]);
  }, 30_000);

  it("prints usage and exits 1 without a course, and export names a missing course", () => {
    const dir = tmpDir();
    const bare = cli(dir, "ingest", "a.pdf");
    expect(bare.code).toBe(1);
    expect(bare.err).toMatch(/--course is required/);
    expect(bare.err).toMatch(/usage:/);
    const missing = cli(dir, "export", "--course", "Nope", "--out", "x.json");
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/no course named "Nope"/);
  }, 30_000);

  it("gentest names a missing course and exits 1, and rejects a bad number", () => {
    const dir = tmpDir();
    const missing = cli(dir, "gentest", "--course", "Nope", "--data", "store");
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/no course named "Nope"/);
    const bad = cli(dir, "gentest", "--course", "Nope", "--per-type", "x");
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/--per-type/);
    const ids = cli(dir, "gentest", "--course", "Nope", "--type-ids", "3,x");
    expect(ids.code).toBe(1);
    expect(ids.err).toMatch(/--type-ids/);
  }, 30_000);

  it("ceiling sets the monthly spend limit and prints it, and refuses a bad amount", () => {
    const dir = tmpDir();
    const set = cli(dir, "ceiling", "35.5", "--data", "store");
    expect(set.err).toBe("");
    expect(set.code).toBe(0);
    expect(set.out.trim()).toBe("monthly spend limit: $35.50");
    expect(getSetting(openDb(join(dir, "store", "exam-drill.sqlite")), "spend_ceiling", "20")).toBe("35.5");
    for (const bad of ["0.5", "501", "10.123", "abc", "1e2"]) {
      const r = cli(dir, "ceiling", bad, "--data", "store");
      expect(r.code, bad).toBe(1);
      expect(r.err).toMatch(/from 1 to 500/);
    }
    const none = cli(dir, "ceiling", "--data", "store");
    expect(none.code).toBe(1);
    expect(none.err).toMatch(/usage:/);
    expect(getSetting(openDb(join(dir, "store", "exam-drill.sqlite")), "spend_ceiling", "20")).toBe("35.5");
  }, 30_000);

  it("angles reports a built map again without a request", async () => {
    const dir = tmpDir();
    const db = openDb(join(dir, "store", "exam-drill.sqlite"));
    await buildAngles(db, seedAngleFixture(db).courseId, async (request) => fixtureReply(request));
    db.close();
    const r = cli(dir, "angles", "--course", COURSE_NAME, "--data", "store");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out.slice(r.out.indexOf("{\n")))).toMatchObject({ types: 6, asked: [], angles: 12, links: 9, parts: 30, retired: [], requests: 0, dollars: 0 });
  }, 30_000);

  it("angles says in one line why no map was stored, and exits 1", () => {
    const dir = tmpDir();
    const db = openDb(join(dir, "store", "exam-drill.sqlite"));
    const { courseId } = seedAngleFixture(db);
    // The lowest limit leaves no room for a request, so none is sent.
    expect(cli(dir, "ceiling", "1", "--data", "store").code).toBe(0);
    const r = cli(dir, "angles", "--course", COURSE_NAME, "--data", "store");
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^the angle map was not stored: spent \$0\.00 .*ceiling \$1\.00.*\n$/);
    expect(anglesOf(db, courseId).some((a) => a.mapped)).toBe(false);
    db.close();
  }, 30_000);

  it("angles needs a course that exists and takes no files", () => {
    const dir = tmpDir();
    const missing = cli(dir, "angles", "--course", "Nope", "--data", "store");
    expect([missing.code, missing.err]).toEqual([1, expect.stringMatching(/no course named "Nope"/)]);
    const bare = cli(dir, "angles");
    expect([bare.code, bare.err]).toEqual([1, expect.stringMatching(/--course is required[^]*angles --course/)]);
    const file = cli(dir, "angles", "--course", "Nope", "a.pdf");
    expect([file.code, file.err]).toEqual([1, expect.stringMatching(/angles takes no files/)]);
  }, 30_000);
});
