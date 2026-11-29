import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

// The planner statistics of the memory table must not stay behind the table. A process runs
// PRAGMA optimize on its first request, so a new instance records a table of one row; with
// that, SQLite scans the whole table for every full-text match instead of reading the row by
// rowid, and a save or a search gets slower with every memory until the next hourly sweep.

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-planner-stats-test-"));
  process.env.DATA_DIR = dataDir;
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

/** Adds memories number `from` to `to`, one row each. */
function fill(db: DatabaseSync, from: number, to: number) {
  const insert = db.prepare(`INSERT INTO learnings (id, author_id, title, body) VALUES (?, 'actor-1', ?, ?)`);
  for (let i = from; i <= to; i++) insert.run(`l-${i}`, `Alpha note ${i}`, `Alpha body of note ${i}`);
}

/** The number of rows the statistics say the memory table holds, or null without statistics. */
function describedRows(db: DatabaseSync): number | null {
  try {
    const row = db.prepare("SELECT stat FROM sqlite_stat1 WHERE tbl = 'learnings' LIMIT 1").get() as { stat: string } | undefined;
    return row ? Number.parseInt(row.stat, 10) : null;
  } catch {
    return null; // sqlite_stat1 does not exist before the first ANALYZE
  }
}

/** How SQLite reads `learnings` in the full-text join that search() and findSimilar() use. */
function joinPlan(db: DatabaseSync): string {
  const rows = db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT learnings.* FROM learnings_fts
       CROSS JOIN learnings ON learnings.rowid = learnings_fts.rowid
       WHERE learnings_fts MATCH ? AND learnings.status = 'active'
       ORDER BY bm25(learnings_fts) LIMIT 20`,
    )
    .all('"alpha"') as Array<{ detail: string }>;
  return rows.map((r) => r.detail).join(" | ");
}

/** A fresh database with the author the memories belong to. */
async function openDb(): Promise<DatabaseSync> {
  const { getDb } = await import("../lib/db");
  const { upsertUser } = await import("../lib/users");
  upsertUser({ id: "actor-1", email: "actor-1@example.com", name: "Actor", roles: [] });
  return getDb();
}

describe("refreshPlannerStats", () => {
  it("reads the statistics again once the memory table holds ten times the rows they describe", async () => {
    const { refreshPlannerStats } = await import("../lib/maintenance");
    const db = await openDb();
    fill(db, 1, 1);
    db.exec("ANALYZE"); // what the first request's sweep leaves behind on a new instance
    expect(describedRows(db)).toBe(1);

    fill(db, 2, 9);
    expect(refreshPlannerStats()).toBe(false);
    expect(describedRows(db)).toBe(1);

    fill(db, 10, 40);
    // The hazard itself: with statistics of one row SQLite does not read the row by rowid.
    // If a newer SQLite makes this line fail, the refresh may no longer be needed.
    expect(joinPlan(db)).not.toContain("USING INTEGER PRIMARY KEY");
    expect(refreshPlannerStats()).toBe(true);
    expect(describedRows(db)).toBe(40);
    expect(joinPlan(db)).toContain("USING INTEGER PRIMARY KEY");

    // Nothing to do until the table has grown tenfold again.
    expect(refreshPlannerStats()).toBe(false);
    fill(db, 41, 399);
    expect(refreshPlannerStats()).toBe(false);
    fill(db, 400, 400);
    expect(refreshPlannerStats()).toBe(true);
    expect(describedRows(db)).toBe(400);
  });

  it("does nothing while there are no statistics", async () => {
    const { refreshPlannerStats } = await import("../lib/maintenance");
    const db = await openDb();
    fill(db, 1, 50);
    expect(describedRows(db)).toBeNull();
    expect(refreshPlannerStats()).toBe(false);
    expect(describedRows(db)).toBeNull();
    // SQLite's defaults already read the row by rowid.
    expect(joinPlan(db)).toContain("USING INTEGER PRIMARY KEY");
  });

  it("does not run on every request after rows were purged", async () => {
    const { refreshPlannerStats } = await import("../lib/maintenance");
    const db = await openDb();
    fill(db, 1, 1);
    db.exec("ANALYZE");
    fill(db, 2, 40);
    expect(refreshPlannerStats()).toBe(true);

    // The highest rowid stays at 40 while the statistics now describe 2 rows.
    db.prepare("DELETE FROM learnings WHERE id NOT IN ('l-39', 'l-40')").run();
    db.exec("ANALYZE");
    expect(describedRows(db)).toBe(2);
    expect(refreshPlannerStats()).toBe(false);
    expect(refreshPlannerStats()).toBe(false);
  });
});
