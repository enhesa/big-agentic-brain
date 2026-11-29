import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-stable-order-test-"));
  process.env.DATA_DIR = dataDir;
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

// Eight memories that match the query equally well: same words that match, same length, one
// word apart. Only the order they were written in can tell them apart.
const SERVICES = ["billing", "search", "mail", "export", "audit", "login", "report", "upload"];

async function seed() {
  const { upsertUser } = await import("../lib/users");
  const { create } = await import("../lib/learnings");
  upsertUser({ id: "author-1", email: "a@example.com", name: "Ada", roles: [] });
  return SERVICES.map((service) =>
    create(
      {
        authorId: "author-1",
        title: `Restart the ${service} worker after a config change`,
        body: `The ${service} worker reads its config once at startup. Restart it after every change.`,
        tags: ["operations"],
        confirmNotDuplicate: true,
      },
      "mcp",
    ),
  );
}

/** Rewrite the write times: `perSecond` memories per second, with the first second cut short by `shift`. */
async function spreadWrites(perSecond: number, shift: number) {
  const { getDb } = await import("../lib/db");
  getDb()
    .prepare("UPDATE learnings SET created_at = datetime('now', '-600 seconds', '+' || ((rowid + ?) / ?) || ' seconds')")
    .run(shift, perSecond);
}

async function order() {
  const { search } = await import("../lib/learnings");
  return search("restart worker after config change", {}, 8).map((r) => r.title);
}

describe("search order when results match equally well", () => {
  it("is newest first, also for memories written within the same second", async () => {
    const rows = await seed();
    const newestFirst = rows.map((r) => r.title).reverse();
    await spreadWrites(100, 0); // all eight in one second
    expect(await order()).toEqual(newestFirst);
  });

  it("does not depend on where a second happened to begin", async () => {
    const rows = await seed();
    const newestFirst = rows.map((r) => r.title).reverse();
    for (const shift of [0, 1, 2]) {
      await spreadWrites(3, shift); // three per second, the boundary in three different places
      expect(await order(), `shift ${shift}`).toEqual(newestFirst);
    }
  });

  it("lists memories with the same vote score newest first, also within one second", async () => {
    const rows = await seed();
    await spreadWrites(100, 0);
    const { list } = await import("../lib/learnings");
    expect(list({}).map((r) => r.title)).toEqual(rows.map((r) => r.title).reverse());
  });
});

describe("a question that names the older of two values", () => {
  it("gets the older memory first, also when the newer one was written much later", async () => {
    const { upsertUser } = await import("../lib/users");
    const { create, search } = await import("../lib/learnings");
    const { getDb } = await import("../lib/db");
    upsertUser({ id: "author-1", email: "a@example.com", name: "Ada", roles: [] });
    // The two match "new tier target approval" equally well: a single digit is not a search term.
    const tier3 = create({
      authorId: "author-1",
      title: "A new tier 3 target needs approval from a single compiler team member",
      body: "One member of the compiler team can approve a tier 3 target.",
      tags: ["compiler"],
    });
    const tier2 = create({
      authorId: "author-1",
      title: "A new tier 2 target needs approval from the compiler team as a whole",
      body: "The compiler team as a whole approves a tier 2 target.",
      tags: ["compiler"],
    });
    getDb().prepare("UPDATE learnings SET created_at = datetime('now', '-30 days') WHERE id = ?").run(tier3.id);

    expect(search("a new tier 3 target approval").map((r) => r.id).slice(0, 2)).toEqual([tier3.id, tier2.id]);
    expect(search("a new tier 2 target approval")[0].id).toBe(tier2.id);
    // Nothing in the question tells them apart: the later one stays first.
    expect(search("new target approval compiler team")[0].id).toBe(tier2.id);
  });
});
