import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Migration v61 adds sessions.device_id (the device that linked a session) and
 * device_bind_notices.seen_at (the person said the device is theirs). Both are additive, keep
 * the rows that exist and can run twice.
 */

let dataDir: string;
const OWNER = "alice.example@example.com";

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-db-v61-test-"));
  process.env.DATA_DIR = dataDir;
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

type Db = ReturnType<typeof import("../lib/db").getDb>;

const columns = (db: Db, table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);

async function reopen(db: Db): Promise<Db> {
  db.prepare("DELETE FROM migrations WHERE version >= 61").run();
  const { _resetDbForTests, getDb } = await import("../lib/db");
  _resetDbForTests();
  return getDb();
}

describe("migration v61: the device that linked a session, and seen device notices", () => {
  it("adds both columns to a database that v60 left, and keeps its rows", async () => {
    const { getDb } = await import("../lib/db");
    const db = getDb();
    db.exec("ALTER TABLE sessions DROP COLUMN device_id; ALTER TABLE device_bind_notices DROP COLUMN seen_at;");
    db.prepare("INSERT INTO users (id, email, name) VALUES (?, ?, ?)").run(OWNER, OWNER, "Alice Example");
    db.prepare("INSERT INTO sessions (id, owner_id) VALUES (?, ?)").run("sess-old", OWNER);
    db.prepare("INSERT INTO device_bind_notices (user_id, device_id, label, created_at) VALUES (?, ?, ?, ?)").run(OWNER, "dev-1", "Laptop", 1);

    const after = await reopen(db);
    expect(columns(after, "sessions")).toContain("device_id");
    expect(columns(after, "device_bind_notices")).toContain("seen_at");
    expect(after.prepare("SELECT id, device_id FROM sessions").all()).toEqual([{ id: "sess-old", device_id: null }]);
    expect(after.prepare("SELECT device_id, seen_at FROM device_bind_notices").all()).toEqual([{ device_id: "dev-1", seen_at: null }]);
    expect(after.prepare("SELECT 1 FROM migrations WHERE version = 61").get()).toBeTruthy();
  });

  it("runs twice without an error and without touching what is there", async () => {
    const { getDb } = await import("../lib/db");
    const db = getDb();
    db.prepare("INSERT INTO users (id, email, name) VALUES (?, ?, ?)").run(OWNER, OWNER, "Alice Example");
    db.prepare("INSERT INTO sessions (id, owner_id, device_id) VALUES (?, ?, ?)").run("sess-new", OWNER, "dev-1");
    const after = await reopen(db);
    expect(after.prepare("SELECT device_id FROM sessions WHERE id = ?").get("sess-new")).toEqual({ device_id: "dev-1" });
  });
});
