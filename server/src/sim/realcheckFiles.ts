import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Report } from "./realcheck.js";
import { markdownOf } from "./realcheckReport.js";

/** Puts a whole new file in place of the one at `path`, so that a kill at any moment leaves the old or the new one, never part of one. */
function replaceFile(path: string, text: string): void {
  const temp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`); // beside it, as a rename cannot cross disks
  const file = openSync(temp, "wx");
  try {
    try {
      writeFileSync(file, text);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temp, path);
  } catch (error) {
    quietly(() => rmSync(temp, { force: true }));
    throw error;
  }
}

/** Tidying up after an error, which must not hide that error with one of its own. */
function quietly(act: () => void): void {
  try {
    act();
  } catch {
    // what could not be removed stays
  }
}

/**
 * The two files of one run in `dir`. The first save takes both names only if they are free, and leaves nothing behind when it
 * fails; later saves replace them. The files are replaced one after the other, so a kill between the two leaves
 * results.json one save ahead of results.md. `current` is whether both hold the report last given to `save`.
 */
export function reportFiles(dir: string): { json: string; md: string; save: (report: Report) => void; current: () => boolean } {
  const json = join(dir, "results.json");
  const md = join(dir, "results.md");
  let begun = false;
  let current = false;
  const write = (report: Report) => {
    replaceFile(json, `${JSON.stringify(report, null, 2)}\n`);
    replaceFile(md, markdownOf(report));
  };
  const begin = (report: Report) => {
    const madeDir = mkdirSync(dir, { recursive: true }) !== undefined;
    const taken: string[] = [];
    try {
      for (const path of [json, md]) {
        writeFileSync(path, "", { flag: "wx" });
        taken.push(path);
      }
      write(report);
    } catch (error) {
      for (const path of taken) quietly(() => rmSync(path, { force: true }));
      if (madeDir) quietly(() => rmdirSync(dir));
      throw error;
    }
    begun = true;
  };
  return {
    json, md, current: () => current,
    save: (report) => {
      current = false;
      (begun ? write : begin)(report);
      current = true;
    },
  };
}
