import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createClient, type InStatement, type ResultSet, type Transaction } from "@libsql/client/web";
import { config } from "./config.ts";

/**
 * Two homes for the same data. On your computer it is one SQLite file. On a host
 * without a lasting disk, such as Vercel, it is a hosted SQLite database.
 */
type P = string | number | null | Uint8Array;
type Done = { rows: unknown[]; changes: number };
type Store = {
  query: (sql: string, p: P[]) => Promise<Done>;
  many: (sql: string, sets: P[][]) => Promise<void>;
  tx: <T>(fn: () => Promise<T>) => Promise<T>;
  close: () => void;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass_hash TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('exam','skill')), sample INTEGER NOT NULL DEFAULT 0,
  phase TEXT NOT NULL DEFAULT 'test', cycle INTEGER NOT NULL DEFAULT 1,
  map_stale INTEGER NOT NULL DEFAULT 0, map_status TEXT NOT NULL DEFAULT 'idle', map_error TEXT,
  focus TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS projects_user ON projects(user_id, updated);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, title TEXT NOT NULL, origin TEXT, text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, error TEXT, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sources_project ON sources(project_id);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(body, source_id UNINDEXED, project_id UNINDEXED, tokenize='porter unicode61');
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES topics(id) ON DELETE CASCADE,
  name TEXT NOT NULL, summary TEXT NOT NULL, weight REAL NOT NULL, hue REAL NOT NULL, pos INTEGER NOT NULL,
  a REAL NOT NULL DEFAULT 0, b REAL NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS topics_project ON topics(project_id);
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  topic_id TEXT REFERENCES topics(id) ON DELETE SET NULL,
  kind TEXT NOT NULL, score REAL NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_project ON evidence(project_id, created);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  text TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scores (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, percent REAL NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase TEXT NOT NULL, cycle INTEGER NOT NULL, status TEXT NOT NULL, stage TEXT NOT NULL DEFAULT '', error TEXT,
  topics TEXT NOT NULL DEFAULT '[]', data TEXT, result TEXT, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS activities_project ON activities(project_id, phase, created);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  mime TEXT NOT NULL, bytes BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS media_parts (
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE, n INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (media_id, n)
);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  bytes BLOB NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (id, user_id, n)
);
CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL);
`;

// Added later, so databases made before it need the column.
const HAS_STAGE = "SELECT 1 FROM pragma_table_info('projects') WHERE name='map_stage'";
const ADD_STAGE = "ALTER TABLE projects ADD COLUMN map_stage TEXT";

async function hosted(url: string, authToken: string): Promise<Store> {
  const client = createClient({ url, authToken });
  await client.executeMultiple(SCHEMA);
  if (!(await client.execute(HAS_STAGE)).rows.length) await client.execute(ADD_STAGE).catch((e) => { if (!/duplicate/i.test(String(e))) throw e; });
  const inside = new AsyncLocalStorage<Transaction>();
  const read = (r: ResultSet): Done => ({
    rows: r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i] instanceof ArrayBuffer ? new Uint8Array(row[i]) : row[i]]))),
    changes: r.rowsAffected,
  });
  return {
    query: async (sql, args) => read(await (inside.getStore() ?? client).execute({ sql, args })),
    many: async (sql, sets) => {
      const t = inside.getStore();
      const list: InStatement[] = sets.map((args) => ({ sql, args }));
      for (let i = 0; i < list.length; i += 200) await (t ? t.batch(list.slice(i, i + 200)) : client.batch(list.slice(i, i + 200), "write"));
    },
    tx: async (fn) => {
      const t = await client.transaction("write");
      try {
        const r = await inside.run(t, fn);
        await t.commit();
        return r;
      } finally {
        t.close(); // undoes everything if commit was not reached
      }
    },
    close: () => client.close(),
  };
}

async function onDisk(): Promise<Store> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(process.env.BONSAI_DB ?? join(config.dataDir, "bonsai.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000; PRAGMA trusted_schema = OFF;");
  db.exec(SCHEMA);
  if (!db.prepare(HAS_STAGE).get()) db.exec(ADD_STAGE);
  // Work in flight dies with the process, so say so instead of spinning forever.
  db.exec(`UPDATE activities SET status='error', error='The app restarted while this was being made. Try again.' WHERE status='generating'`);
  db.exec(`UPDATE projects SET map_status='error', map_error='The app restarted while the map was growing. Try again.' WHERE map_status='building'`);
  db.exec(`UPDATE sources SET status='error', error='The app restarted while reading this. Remove it and add it again.' WHERE status='processing'`);
  const cache = new Map<string, ReturnType<typeof db.prepare>>();
  const exec = (sql: string, p: P[]): Done => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = db.prepare(sql)));
    if (s.columns().length) return { rows: s.all(...p), changes: 0 };
    return { rows: [], changes: Number(s.run(...p).changes) };
  };
  // There is one connection, so everything else waits while a transaction is open.
  const inside = new AsyncLocalStorage<{ open: boolean }>();
  let open: Promise<void> | null = null;
  // Checked in the same breath as the work itself, so nothing can slip in between.
  const mustWait = () => open !== null && !inside.getStore()?.open;
  return {
    query: async (sql, p) => { while (mustWait()) await open; return exec(sql, p); },
    many: async (sql, sets) => { while (mustWait()) await open; for (const p of sets) exec(sql, p); },
    tx: async (fn) => {
      while (open) await open;
      let finish!: () => void;
      open = new Promise<void>((r) => (finish = r));
      const mine = { open: true };
      try {
        db.exec("BEGIN IMMEDIATE");
        try {
          const r = await inside.run(mine, fn);
          db.exec("COMMIT");
          return r;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      } finally {
        mine.open = false;
        open = null;
        finish();
      }
    },
    close: () => db.close(),
  };
}

const store = config.database.url ? await hosted(config.database.url, config.database.token) : await onDisk();

export const id = () => randomUUID();
export const now = () => Date.now();
export const all = async <T>(sql: string, ...p: P[]) => (await store.query(sql, p)).rows as T[];
export const one = async <T>(sql: string, ...p: P[]) => (await store.query(sql, p)).rows[0] as T | undefined;
export const run = async (sql: string, ...p: P[]) => ({ changes: (await store.query(sql, p)).changes });
/** The same statement with many sets of values, in as few round trips as possible. */
export const many = (sql: string, sets: P[][]) => store.many(sql, sets);
export const tx = <T>(fn: () => Promise<T>) => store.tx(fn);
export const close = () => store.close();

/* ---------- large files ---------- */

const PIECE = 1_000_000;
/** Kept in pieces, because hosted databases do not take very large values. */
export async function saveMedia(projectId: string, mime: string, bytes: Uint8Array) {
  const mediaId = id();
  await run("INSERT INTO media VALUES (?,?,?,?)", mediaId, projectId, mime, new Uint8Array());
  for (let i = 0; i * PIECE < bytes.length; i++) await run("INSERT INTO media_parts VALUES (?,?,?)", mediaId, i, new Uint8Array(bytes.subarray(i * PIECE, (i + 1) * PIECE)));
  return mediaId;
}
export async function* readMedia(mediaId: string, whole: Uint8Array): AsyncGenerator<Uint8Array> {
  if (whole.length) return yield whole; // saved before files were kept in pieces
  for (let i = 0; ; i++) {
    const p = await one<{ bytes: Uint8Array }>("SELECT bytes FROM media_parts WHERE media_id=? AND n=?", mediaId, i);
    if (!p) return;
    yield p.bytes;
  }
}

/* ---------- work that got cut off ---------- */

/** A host stops a request after five minutes. Anything older than that is never coming back. */
export const LONGEST = 330_000;
export async function clearStuck(projectId: string) {
  const t = now() - LONGEST;
  await Promise.all([
    run("UPDATE activities SET status='error', error='That took too long. Try again.' WHERE project_id=? AND status='generating' AND created<?", projectId, t),
    run("UPDATE projects SET map_status='error', map_stale=1, map_error='The map took too long to grow. Try again.' WHERE id=? AND map_status='building' AND updated<?", projectId, t),
    run("UPDATE sources SET status='error', error='Reading this took too long. Remove it and add it again.' WHERE project_id=? AND status='processing' AND created<?", projectId, t),
  ]);
}

export type ProjectRow = {
  id: string; user_id: string; name: string; type: "exam" | "skill"; sample: number;
  phase: "test" | "learn" | "gaps" | "practice"; cycle: number; map_stale: number;
  map_status: "idle" | "building" | "error"; map_error: string | null; map_stage: string | null; focus: string; created: number; updated: number;
};
export type TopicRow = {
  id: string; project_id: string; parent_id: string | null; name: string; summary: string;
  weight: number; hue: number; pos: number; a: number; b: number; n: number;
};
export type ActivityRow = {
  id: string; project_id: string; phase: ProjectRow["phase"]; cycle: number;
  status: "generating" | "ready" | "done" | "error"; stage: string; error: string | null;
  topics: string; data: string | null; result: string | null; created: number;
};
