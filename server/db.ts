import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";

export const db = new DatabaseSync(process.env.BONSAI_DB ?? join(config.dataDir, "bonsai.db"));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 4000;
PRAGMA trusted_schema = OFF;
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
`);

// Work in flight dies with the process, so say so instead of spinning forever.
db.exec(`UPDATE activities SET status='error', error='The app restarted while this was being made. Try again.' WHERE status='generating'`);
db.exec(`UPDATE projects SET map_status='error', map_error='The app restarted while the map was growing. Try again.' WHERE map_status='building'`);
db.exec(`UPDATE sources SET status='error', error='The app restarted while reading this. Remove it and add it again.' WHERE status='processing'`);

export const id = () => randomUUID();
export const now = () => Date.now();

type P = string | number | null | Uint8Array;
const cache = new Map<string, ReturnType<typeof db.prepare>>();
const stmt = (sql: string) => {
  let s = cache.get(sql);
  if (!s) cache.set(sql, (s = db.prepare(sql)));
  return s;
};
export const all = <T>(sql: string, ...p: P[]) => stmt(sql).all(...p) as T[];
export const one = <T>(sql: string, ...p: P[]) => stmt(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: P[]) => stmt(sql).run(...p);

export function tx<T>(fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export type ProjectRow = {
  id: string; user_id: string; name: string; type: "exam" | "skill"; sample: number;
  phase: "test" | "learn" | "gaps" | "practice"; cycle: number; map_stale: number;
  map_status: "idle" | "building" | "error"; map_error: string | null; focus: string; created: number; updated: number;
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
