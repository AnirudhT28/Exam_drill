import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

export type Db = Database.Database;

const schemaPath = fileURLToPath(new URL("./schema.sql", import.meta.url));

/** Opens (creating if needed) the database at `path`; ":memory:" is accepted. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const empty = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
  // One transaction, so a crash part way cannot leave half a schema behind.
  if (empty.n === 0) db.transaction(() => db.exec(readFileSync(schemaPath, "utf8")))();
  return db;
}
