import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

export type Db = Database.Database;

const schemaPath = fileURLToPath(new URL("./schema.sql", import.meta.url));
const defaultMigrationsDir = fileURLToPath(new URL("./migrations/", import.meta.url));

/** Migration files named `NNN-name.sql`, in number order. */
function migrations(migrationsDir: string): Array<{ number: number; file: string }> {
  return readdirSync(migrationsDir)
    .flatMap((file) => {
      const match = /^(\d+)-.+\.sql$/.exec(file);
      return match ? [{ number: Number(match[1]), file }] : [];
    })
    .sort((a, b) => a.number - b.number);
}

/** Opens (creating if needed) the database at `path`; ":memory:" is accepted. `migrationsDir` exists for tests. */
export function openDb(path: string, migrationsDir: string = defaultMigrationsDir): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const empty = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
  // One transaction, so a crash part way cannot leave half a schema behind.
  if (empty.n === 0) db.transaction(() => db.exec(readFileSync(schemaPath, "utf8")))();
  // Each migration and its version stamp commit together, so a crash leaves the database at a whole version.
  const version = db.pragma("user_version", { simple: true }) as number;
  for (const m of migrations(migrationsDir).filter((m) => m.number > version)) {
    db.transaction(() => {
      db.exec(readFileSync(join(migrationsDir, m.file), "utf8"));
      db.pragma(`user_version = ${m.number}`);
    })();
  }
  return db;
}
