import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-demo-seed-"));
  process.env.DATA_DIR = dataDir;
  delete process.env.BAB_SEED_DEMO;
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  const { _resetConfigForTests } = await import("../lib/config");
  _resetDbForTests();
  _resetConfigForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_SEED_DEMO;
});

async function counts() {
  const { getDb } = await import("../lib/db");
  const db = getDb();
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    users: n("SELECT COUNT(*) AS n FROM users"),
    learnings: n("SELECT COUNT(*) AS n FROM learnings"),
    votes: n("SELECT COUNT(*) AS n FROM votes WHERE kind = 'helpful'"),
    kudos: n("SELECT COUNT(*) AS n FROM votes WHERE kind = 'kudos'"),
    messages: n("SELECT COUNT(*) AS n FROM messages"),
    todos: n("SELECT COUNT(*) AS n FROM todos"),
  };
}

describe("BAB_SEED_DEMO", () => {
  it("loads the sample once into an empty database and marks the authors as demo people", async () => {
    process.env.BAB_SEED_DEMO = "1";
    const { _resetConfigForTests } = await import("../lib/config");
    const { _resetDbForTests } = await import("../lib/db");
    _resetConfigForTests();
    _resetDbForTests();
    const { seedDemoIfEmpty } = await import("../lib/demo-seed");

    expect(seedDemoIfEmpty()).toBe(true);
    expect(await counts()).toEqual({ users: 5, learnings: 24, votes: 14, kudos: 2, messages: 5, todos: 4 });

    const { getDb } = await import("../lib/db");
    const people = getDb().prepare("SELECT name, roles FROM users ORDER BY id").all() as { name: string; roles: string }[];
    expect(people).toHaveLength(5);
    for (const person of people) {
      expect(person.name.endsWith(" (demo)")).toBe(true);
      expect(person.roles).toBe("demo");
    }

    const { search } = await import("../lib/learnings");
    const hits = search("test fails at midnight") as unknown as { title: string }[];
    expect(hits[0]?.title).toMatch(/^Checkout e2e test fails only between 23:00 and 01:00 UTC/);

    // The whole memory life shows: fresh, due, disputed, stale, superseded, pinned and confirmed.
    const { freshnessFor } = await import("../lib/freshness");
    const rows = getDb().prepare("SELECT id, title, status, pinned, created_at FROM learnings").all() as { id: string; title: string; status: string; pinned: number; created_at: string }[];
    const byTitle = (start: string) => rows.find((r) => r.title.startsWith(start))!;
    const states = freshnessFor(rows.map((r) => r.id));
    expect(states.get(byTitle("Checkout e2e test fails").id)?.freshness).toBe("fresh");
    expect(states.get(byTitle("Flaky: inventory.spec").id)?.freshness).toBe("disputed");
    expect(states.get(byTitle("Old note: use the v1 tax").id)?.freshness).toBe("stale");
    expect(states.get(byTitle("We chose idempotency keys").id)?.freshness).toBe("due");
    const node24 = byTitle("CI runs on Node 24");
    expect(getDb().prepare("SELECT supersedes_id FROM learnings WHERE id = ?").get(node24.id)).toEqual({ supersedes_id: byTitle("CI runs on Node 20").id });
    expect(rows.filter((r) => r.pinned === 1)).toHaveLength(3);
    expect(byTitle("Old note: use the v1 tax").created_at < byTitle("Checkout e2e test fails").created_at).toBe(true);
    const confirms = getDb().prepare("SELECT COUNT(*) AS n FROM votes WHERE learning_id = ? AND kind = 'confirm'").get(byTitle("Checkout e2e test fails").id) as { n: number };
    expect(confirms.n).toBe(3);

    expect(seedDemoIfEmpty()).toBe(false);
    expect(await counts()).toEqual({ users: 5, learnings: 24, votes: 14, kudos: 2, messages: 5, todos: 4 });
  });

  it("leaves a database that already has a person or a memory alone", async () => {
    const { _resetDbForTests } = await import("../lib/db");
    const { upsertUser } = await import("../lib/users");
    const { create } = await import("../lib/learnings");
    _resetDbForTests();
    upsertUser({ id: "avery.quinn@example.com", email: "avery.quinn@example.com", name: "Avery Quinn", roles: [] });
    create({ authorId: "avery.quinn@example.com", title: "A real memory", body: "Written by a person, not the sample.", tags: ["engineering"] });

    process.env.BAB_SEED_DEMO = "1";
    const { _resetConfigForTests } = await import("../lib/config");
    _resetConfigForTests();
    const { seedDemoIfEmpty } = await import("../lib/demo-seed");
    expect(seedDemoIfEmpty()).toBe(false);
    expect((await counts()).learnings).toBe(1);
    expect((await counts()).users).toBe(1);
  });

  it("does nothing when the flag is off", async () => {
    const { _resetConfigForTests } = await import("../lib/config");
    const { _resetDbForTests } = await import("../lib/db");
    _resetConfigForTests();
    _resetDbForTests();
    const { seedDemoIfEmpty } = await import("../lib/demo-seed");
    expect(seedDemoIfEmpty()).toBe(false);
    expect(await counts()).toEqual({ users: 0, learnings: 0, votes: 0, kudos: 0, messages: 0, todos: 0 });
  });
});

describe("scripts/seed-demo.sh", () => {
  it("defaults to the container port and says so", () => {
    const text = readFileSync(path.join(process.cwd(), "scripts", "seed-demo.sh"), "utf8");
    expect(text).toContain('BAB_ORIGIN:-http://localhost:3000');
    expect(text).toContain("port 3000");
    expect(text).toContain("BAB_ORIGIN=http://localhost:4310");
    expect(text).not.toContain("localhost:4310}");
  });
});
