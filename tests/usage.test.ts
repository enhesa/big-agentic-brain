import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Requests built in tests carry no Host header; links come from the configured origin.
process.env.BAB_PUBLIC_ORIGIN = "https://bab.example.com";

/**
 * The queries behind /usage (lib/usage.ts) and the page itself: weekly activity, growth, what is in
 * BAB, the most helpful memories, models, upkeep, the health numbers, the 5-minute cache, and what
 * a maintainer sees that others do not.
 */

let dataDir: string;
const MAINT = "mia.maint@example.com";
const A = "ann.a@example.com";
const B = "bob.b@example.com";
const LEARN = "/mcp#tools/call:bab_learn";
// A Tuesday: the current ISO week starts Monday 2026-10-05, the first of the 52 on 2025-10-13.
const NOW = new Date("2026-10-06T12:00:00Z");

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-usage-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.BAB_MAINTAINERS = MAINT;
  vi.resetModules();
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_MAINTAINERS;
  delete process.env.BAB_TRUST_PROXY_IDENTITY;
  vi.doUnmock("next/headers");
  vi.doUnmock("next/navigation");
  vi.doUnmock("@/app/components/shell/Shell");
  vi.restoreAllMocks();
  vi.resetModules();
});

async function row(
  actor: string,
  action: string,
  at: string,
  over: { path?: string; entity?: string; entityId?: string; details?: unknown; via?: "mcp" | "ui" } = {},
) {
  const { getDb } = await import("../lib/db");
  getDb()
    .prepare("INSERT INTO audit_log (actor_id, action, entity, entity_id, via, at, path, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(actor, action, over.entity ?? "request", over.entityId ?? "x", over.via ?? "mcp", at, over.path ?? null, over.details === undefined ? null : JSON.stringify(over.details));
}
const learnCall = (actor: string, at: string, cx?: string) => row(actor, "POST", at, { path: LEARN, details: cx ? { cx } : undefined });

describe("week helpers", () => {
  it("finds the Monday and the ISO label, across the year end", async () => {
    const { weekStart, isoWeekLabel, lastWeeks, USAGE_WEEKS } = await import("../lib/usage");
    expect(weekStart(new Date("2026-10-04T23:59:00Z"))).toBe("2026-09-28"); // Sunday
    expect(weekStart(new Date("2026-10-05T00:00:00Z"))).toBe("2026-10-05"); // Monday
    expect(isoWeekLabel("2026-10-05")).toBe("2026-W41");
    expect(isoWeekLabel("2026-12-28")).toBe("2026-W53");
    expect(isoWeekLabel("2027-01-04")).toBe("2027-W01");
    const weeks = lastWeeks(NOW);
    expect(USAGE_WEEKS).toBe(52); // the last 12 months
    expect(weeks).toHaveLength(52);
    expect(weeks[0]).toBe("2025-10-13");
    expect(weeks[51]).toBe("2026-10-05");
  });
});

describe("capture", () => {
  it("counts bab_learn calls, distinct sessions and people per week, and ignores rows older than 12 months", async () => {
    await learnCall(A, "2026-10-05 08:00:00", "c:1");
    await learnCall(A, "2026-10-06 08:00:00", "c:1");
    await learnCall(B, "2026-10-07 08:00:00", "d:dev");
    await learnCall(B, "2026-09-28 08:00:00"); // previous week, an old row without cx
    await learnCall(B, "2025-10-12 08:00:00", "c:old"); // before the window
    await row(A, "POST", "2026-10-06 08:00:00", { path: "/mcp#tools/call:bab_search" });
    const { usageReport } = await import("../lib/usage");
    const weeks = usageReport(NOW).capture;
    expect(weeks.find((w) => w.week === "2026-10-05")).toMatchObject({ learnCalls: 3, sessions: 2, people: 2 });
    expect(weeks.find((w) => w.week === "2026-09-28")).toMatchObject({ learnCalls: 1, sessions: 0, people: 1 });
    expect(weeks.reduce((n, w) => n + w.learnCalls, 0)).toBe(4);
  });

  it("counts a Stop nudge as followed only by a bab_learn from the same person within 10 minutes", async () => {
    await row(A, "stop_nudge", "2026-10-06 09:00:00", { entity: "session" });
    await learnCall(A, "2026-10-06 09:10:00"); // exactly 10 minutes: followed
    await row(B, "stop_nudge", "2026-10-06 10:00:00", { entity: "session" });
    await learnCall(B, "2026-10-06 10:11:00"); // too late
    await row(A, "stop_nudge", "2026-10-06 11:00:00", { entity: "session" });
    await learnCall(B, "2026-10-06 11:01:00"); // someone else
    await row(B, "stop_nudge", "2026-10-06 12:00:00", { entity: "session" });
    await learnCall(B, "2026-10-06 11:59:00"); // before the nudge
    const { usageReport } = await import("../lib/usage");
    const cur = usageReport(NOW).capture.find((w) => w.week === "2026-10-05")!;
    expect(cur.nudges).toBe(4);
    expect(cur.followed).toBe(1);
  });

  it("the Stop hook writes one stop_nudge audit row per nudge", async () => {
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: A, email: A, name: "Ann", roles: [] });
    const { mintOrReuseLinkToken, redeemLinkToken } = await import("../lib/session-links");
    redeemLinkToken(mintOrReuseLinkToken("sess-u1"), A);
    const { POST } = await import("../app/api/hook/route");
    const send = (body: unknown) =>
      POST(
        new Request("https://bab.example.com/api/hook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    for (let i = 0; i < 8; i++) await send({ hook_event_name: "UserPromptSubmit", session_id: "sess-u1" });
    const ending =
      "I fixed the flaky test. Root cause was a shared static clock that two fixtures mutated. " +
      "The fix isolates the clock per fixture, all tests pass locally and the PR is merged. " +
      "Nothing else is needed from you on this one, the pipeline is green and the change is deployed.";
    const first = await (await send({ hook_event_name: "Stop", session_id: "sess-u1", last_assistant_message: ending })).json();
    expect(first.decision).toBe("block");
    await send({ hook_event_name: "Stop", session_id: "sess-u1", last_assistant_message: ending }); // cooldown: no second row
    const { getDb } = await import("../lib/db");
    const rows = getDb().prepare("SELECT actor_id, entity_id FROM audit_log WHERE action = 'stop_nudge'").all();
    expect(rows).toEqual([{ actor_id: A, entity_id: "sess-u1" }]);
  });
});

describe("identify", () => {
  const identifyRow = (actor: string, at: string, source: string, cx: string) =>
    row(actor, "identify", at, { entity: "user", details: { source, cx } });

  it("lists a device or connection with more than 3 identifies on one day, and the remembered-none share", async () => {
    for (let i = 0; i < 4; i++) await identifyRow(A, `2026-10-06 0${i}:00:00`, "none", "c:loop");
    for (let i = 0; i < 3; i++) await identifyRow(B, `2026-10-06 0${i}:30:00`, "device", "d:fine"); // 3 is not a loop
    for (let i = 0; i < 2; i++) await identifyRow(B, `2026-10-05 0${i}:30:00`, "connection", "c:two");
    // An older row without cx falls back to the device id.
    await row(B, "identify", "2026-10-06 05:00:00", { entity: "user", details: { source: "device", deviceId: "legacy" } });
    const { usageReport } = await import("../lib/usage");
    const report = usageReport(NOW);
    expect(report.identifyLoops).toEqual([{ day: "2026-10-06", by: "connection", who: "c:loop", calls: 4 }]);
    expect(report.identify.find((w) => w.week === "2026-10-05")).toMatchObject({ identifies: 10, none: 4 });
  });

  it("audits a refusal with its reason and stores no address", async () => {
    const { identify } = await import("../lib/identify");
    const ctx = { deviceHash: null, deviceLabel: "x", connectionId: null, ip: "9.9.9.9" };
    expect(() => identify({ email: "alice@example.com" }, ctx)).toThrow(/long address/);
    expect(() => identify({ email: "someone@gmail.com" }, ctx)).toThrow();
    expect(() => identify({ email: "other@gmail.com" }, ctx)).toThrow();
    expect(() => identify({}, ctx)).toThrow();
    const { refusalsByReason, identifyByWeek, lastWeeks } = await import("../lib/usage");
    const weeks = lastWeeks(new Date());
    const reasons = refusalsByReason(weeks);
    expect(reasons[0]).toEqual({ reason: "not-allowed", n: 2 });
    expect(reasons.slice(1).sort((x, y) => x.reason.localeCompare(y.reason))).toEqual([
      { reason: "missing-email", n: 1 },
      { reason: "wrong-form", n: 1 },
    ]);
    expect(identifyByWeek(weeks).at(-1)!.refused).toBe(4);
    const { getDb } = await import("../lib/db");
    const stored = getDb().prepare("SELECT actor_id, details FROM audit_log WHERE action = 'identify_refused'").all();
    expect(JSON.stringify(stored)).not.toContain("gmail");
    expect(stored.every((r) => r.actor_id === "anonymous")).toBe(true);
  });
});

describe("the cx detail", () => {
  it("a bab_learn tools/call row names the connection by a short hash, never the id", async () => {
    vi.doMock("next/headers", () => ({
      headers: async () => new Headers({ "x-bab-actor-email": A, "x-bab-actor-name": "Ann A", "mcp-session-id": "s".repeat(43) }),
    }));
    const { POST } = await import("../app/mcp/route");
    const res = await POST(
      new Request("https://bab.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", host: "bab.example.com", "mcp-session-id": "s".repeat(43) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bab_learn", arguments: {} } }),
      }),
    );
    await res.json();
    const { getDb } = await import("../lib/db");
    const r = getDb().prepare("SELECT details FROM audit_log WHERE path = ?").get(LEARN) as { details: string };
    expect(JSON.parse(r.details).cx).toMatch(/^c:[0-9a-f]{8}$/);
    expect(r.details).not.toContain("sssss");
  });
});

describe("duplicates, teams and flags", () => {
  async function seed() {
    const { upsertUser } = await import("../lib/users");
    for (const id of [A, B, MAINT]) upsertUser({ id, email: id, name: id, roles: [] });
  }

  it("counts the 409 duplicate rate and distinct authors per team tag this week", async () => {
    await seed();
    const { create } = await import("../lib/learnings");
    const base = { title: "Kafka consumers must be idempotent zq1", body: "Every consumer retries; a repeated message must not double write zq1x." };
    create({ authorId: A, ...base, tags: ["engineering", "kafka"] });
    expect(() => create({ authorId: B, ...base, tags: ["engineering"] })).toThrow();
    create({ authorId: B, title: "Sales kickoff checklist zq2", body: "Book the room two weeks ahead zq2x.", tags: ["sales", "engineering"] });
    create({ authorId: B, title: "Untagged thing zq3", body: "Nothing about teams zq3x.", tags: ["misc"] });
    const { usageReport, lastWeeks } = await import("../lib/usage");
    const now = new Date();
    const cur = lastWeeks(now).at(-1)!;
    const report = usageReport(now);
    expect(report.quality.find((w) => w.week === cur)).toMatchObject({ created: 3, duplicateRejected: 1 });
    const team = report.teams.find((w) => w.week === cur)!;
    expect(team.byTeam).toEqual({ engineering: 2, sales: 1 });
    expect(team.noTeamTag).toBe(1);
  });

  it("lists the flagged standards and decisions that wait, with the same count as the maintainer nudge", async () => {
    await seed();
    const { create, flag, flaggedStandardsWaiting } = await import("../lib/learnings");
    const s = create({ authorId: A, title: "Standard one zq4", body: "Body zq4x.", kind: "standard", confirmNotDuplicate: true });
    const d = create({ authorId: A, title: "Decision one zq5", body: "Body zq5x.", kind: "decision", confirmNotDuplicate: true });
    create({ authorId: A, title: "Unflagged standard zq6", body: "Body zq6x.", kind: "standard", confirmNotDuplicate: true });
    flag(s.id, B, "mcp", "Moved to src/x.ts, 2026-10-01");
    flag(d.id, B, "mcp", "Replaced, 2026-10-01");
    const { flaggedWaiting } = await import("../lib/usage");
    const items = flaggedWaiting();
    expect(items).toHaveLength(flaggedStandardsWaiting());
    expect(items.map((i) => i.id).sort()).toEqual([s.id, d.id].sort());
    expect(items.find((i) => i.id === s.id)).toMatchObject({ title: "Standard one zq4", kind: "standard", authorId: A, flaggers: 1 });
  });
});

describe("performance at 50k audit rows", () => {
  it("builds the whole report fast and uses the audit indexes", async () => {
    const { getDb } = await import("../lib/db");
    const db = getDb();
    const insert = db.prepare(
      "INSERT INTO audit_log (actor_id, action, entity, entity_id, via, at, path, details) VALUES (?, ?, 'request', 'x', 'mcp', datetime('2026-10-06 12:00:00', ?), ?, ?)",
    );
    db.exec("BEGIN");
    for (let i = 0; i < 50_000; i++) {
      const bucket = i % 10;
      insert.run(
        `user${i % 40}@example.com`,
        bucket === 0 ? "identify" : bucket === 1 ? "stop_nudge" : "POST",
        `-${i % 90000} seconds`,
        bucket === 2 ? LEARN : bucket === 3 ? "/mcp#tools/call:bab_search" : "/mcp#tools/call:bab_inbox",
        bucket === 0 ? JSON.stringify({ source: "none", cx: `c:${i % 50}` }) : null,
      );
    }
    db.exec("COMMIT");
    const { usageReport, lastWeeks } = await import("../lib/usage");
    const started = performance.now();
    const report = usageReport(NOW);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(report.capture.reduce((n, w) => n + w.learnCalls, 0)).toBeGreaterThan(0);

    const since = `${lastWeeks(NOW)[0]} 00:00:00`;
    const plan = (sql: string, ...p: string[]) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...p) as Array<{ detail: string }>).map((r) => r.detail).join("\n");
    expect(plan("SELECT COUNT(*) FROM audit_log WHERE path = ? AND at >= ?", LEARN, since)).toContain("idx_audit_path_at");
    expect(plan("SELECT COUNT(*) FROM audit_log WHERE action IN ('identify','identify_refused') AND at >= ?", since)).toContain("idx_audit_action_at");
    expect(plan("SELECT 1 FROM audit_log a WHERE a.actor_id = ? AND a.path = ? AND a.at >= ? AND a.at <= ?", "u", LEARN, since, since)).toMatch(
      /idx_audit_(actor_at|path_at)/,
    );
    // The /usage activity shapes: saves and reactions, searches, people, and the month's top memories.
    const end = "9999-12-31 23:59:59";
    expect(
      plan(
        "SELECT COUNT(*) FROM audit_log WHERE action IN ('create','helpful','kudos','confirm') AND at >= ? AND at < ? AND +entity = 'learning'",
        since,
        end,
      ),
    ).toContain("idx_audit_action_at");
    expect(plan("SELECT COUNT(*) FROM audit_log WHERE path IN (?, ?) AND at >= ? AND at < ?", "a", "b", since, end)).toContain("idx_audit_path_at");
    expect(plan("SELECT COUNT(DISTINCT actor_id) FROM audit_log WHERE at >= ? AND at < ? AND actor_id NOT IN ('anonymous','system')", since, end)).toMatch(
      /USING (COVERING )?INDEX idx_audit_(at|actor_at)/,
    );
    const top = plan(
      `SELECT l.id, COUNT(*) FROM audit_log a JOIN learnings l ON l.id = a.entity_id
       WHERE a.action IN ('helpful','kudos','confirm') AND a.at >= ? AND +a.entity = 'learning' AND l.status != 'deleted' GROUP BY l.id`,
      since,
    );
    expect(top).toContain("idx_audit_action_at");
    expect(top).not.toMatch(/SCAN (TABLE )?audit_log(?! USING)/);
    // The Clean-up card: archived, retired, kept and restored per week, over the last 12 months.
    expect(
      plan(
        "SELECT SUM(action = 'keep'), SUM(action = 'auto-archive' AND json_extract(details, '$.reason') = 'inactive') FROM audit_log WHERE action IN ('auto-archive', 'retire', 'keep', 'restored', 'confirm') AND at >= ? AND at < ? AND +entity = 'learning'",
        since,
        end,
      ),
    ).toContain("idx_audit_action_at");
    // The quiet count reads the live learnings and practices through the status index, never the whole table.
    expect(
      plan(
        "SELECT COUNT(*) FROM learnings WHERE status = 'active' AND kind IN ('learning', 'practice') AND pinned = 0 AND max(COALESCE(last_accessed_at, created_at), ?) < ?",
        "2026-10-07",
        since,
      ),
    ).toMatch(/idx_learnings_(status_created_at|kind_status)/);
    // Found nothing: the searches with a recorded count, on the path index.
    const outcomes = plan(
      `SELECT COUNT(*), SUM(json_extract(details, '$.results') = 0) FROM audit_log
       WHERE path IN (?, ?) AND at >= ? AND (path = ? OR action = 'GET') AND json_extract(details, '$.results') IS NOT NULL`,
      "/mcp#tools/call:bab_search",
      "/api/learnings",
      since,
      "/mcp#tools/call:bab_search",
    );
    expect(outcomes).toContain("idx_audit_path_at");
    expect(outcomes).not.toMatch(/SCAN (TABLE )?audit_log(?! USING)/);
    // Never used: live learnings through their status index, votes by learning.
    const unused = plan(
      `SELECT COUNT(*), SUM(l.last_accessed_at IS NULL AND NOT EXISTS (SELECT 1 FROM votes v WHERE v.learning_id = l.id AND v.kind IN ('helpful', 'kudos', 'confirm') AND lower(v.voter_id) != lower(l.author_id)))
       FROM learnings l WHERE l.status = 'active' AND l.kind IN ('learning', 'practice') AND l.pinned = 0 AND l.created_at < ?`,
      since,
    );
    expect(unused).toMatch(/idx_learnings_/);
    expect(unused).toMatch(/idx_votes_learning_kind|sqlite_autoindex_votes/);
  });
});


/* ------------------------------------------------------------------ helpers */

async function people(...ids: string[]) {
  const { upsertUser } = await import("../lib/users");
  for (const id of ids) upsertUser({ id, email: id, name: id.split("@")[0], roles: [] });
}

let seq = 0;
/** A memory with its dates and status set directly, so tests can place it in any week. */
async function memory(
  author: string,
  over: {
    kind?: "learning" | "practice" | "standard" | "decision";
    tags?: string[];
    model?: string;
    createdAt?: string;
    status?: string;
    title?: string;
  } = {},
) {
  const { create } = await import("../lib/learnings");
  seq++;
  const m = create({
    authorId: author,
    title: over.title ?? `Usage memory number ${seq} about topic q${seq}x${seq}`,
    body: `Body for usage memory ${seq}, unique words z${seq}y${seq}w.`,
    tags: over.tags ?? [],
    kind: over.kind,
    model: over.model,
    confirmNotDuplicate: true,
  });
  const { getDb } = await import("../lib/db");
  if (over.createdAt) getDb().prepare("UPDATE learnings SET created_at = ? WHERE id = ?").run(over.createdAt, m.id);
  if (over.status) getDb().prepare("UPDATE learnings SET status = ? WHERE id = ?").run(over.status, m.id);
  return m.id;
}

async function vote(learningId: string, voter: string, kind: string) {
  const { getDb } = await import("../lib/db");
  getDb().prepare("INSERT INTO votes (learning_id, voter_id, kind) VALUES (?, ?, ?)").run(learningId, voter, kind);
}

/** Every number in the report is finite: no NaN, no Infinity. */
function allFinite(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(allFinite);
  if (value && typeof value === "object") return Object.values(value).every(allFinite);
  return true;
}

/* ----------------------------------------------------------------- activity */

describe("activity per week and the hero tiles", () => {
  it("is all zeros, with nothing to divide by zero, on an empty database", async () => {
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.activity).toHaveLength(52);
    expect(r.activity.every((w) => w.saves + w.searches + w.reactions + w.people + w.newPeople === 0)).toBe(true);
    expect(r.totals).toEqual({ saves: 0, searches: 0, reactions: 0, helpedSearches: 0, identifiedSearches: 0, people: 0 });
    expect(r.growth).toEqual({ points: [], live: 0, lastMonth: 0 });
    expect(r.contents.byKind.map((k) => k.n)).toEqual([0, 0, 0, 0]);
    expect(r.contents.standing).toEqual({ strong: 0, fair: 0, weak: 0 });
    expect(r.topHelpful).toEqual([]);
    expect(r.models).toEqual([]);
    expect(r.upkeep).toEqual({ quiet: 0, comments: 0 });
    expect(r.dataSince).toBeNull();
    expect(allFinite(r)).toBe(true);
  });

  it("counts one week: saves, searches, helpful reactions and the people behind any call", async () => {
    await row(A, "create", "2026-10-05 08:00:00", { entity: "learning" });
    await row(B, "create", "2026-10-06 08:00:00", { entity: "learning" });
    await row(A, "create", "2026-10-06 08:00:00", { entity: "feedback" }); // not a memory
    for (let i = 0; i < 3; i++) await row(A, "POST", `2026-10-06 09:0${i}:00`, { path: "/mcp#tools/call:bab_search" });
    await row(B, "GET", "2026-10-06 09:10:00", { path: "/api/learnings" });
    await row(B, "GET", "2026-10-06 09:11:00", { path: "/api/learnings" });
    await row(B, "POST", "2026-10-06 09:12:00", { path: "/api/learnings" }); // a save, not a search
    for (const action of ["helpful", "kudos", "confirm"]) await row(B, action, "2026-10-06 10:00:00", { entity: "learning" });
    await row(B, "not_helpful", "2026-10-06 10:00:00", { entity: "learning" });
    await row(B, "flag", "2026-10-06 10:00:00", { entity: "learning" });
    await row("anonymous", "GET", "2026-10-06 10:00:00", { path: "/memory" });
    await row("system", "device-expire", "2026-10-06 10:00:00", { entity: "device" });
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.activity.at(-1)).toMatchObject({ week: "2026-10-05", saves: 2, searches: 5, reactions: 3, people: 2 });
    expect(r.activity.slice(0, -1).every((w) => w.saves + w.searches + w.reactions + w.people === 0)).toBe(true);
    // One week in the window: the totals are that week.
    expect(r.totals).toEqual({ saves: 2, searches: 5, reactions: 3, helpedSearches: 0, identifiedSearches: 5, people: 2 }); // B reacted 49 minutes after searching
  });

  it("credits a helpful reaction to the same person's last search within 30 minutes, once per search", async () => {
    // A rephrases twice, then marks two memories helpful: only the last search counts, once.
    for (const m of ["00", "01", "02"]) await row(A, "POST", `2026-10-06 09:${m}:00`, { path: "/mcp#tools/call:bab_search" });
    await row(A, "helpful", "2026-10-06 09:10:00", { entity: "learning" });
    await row(A, "kudos", "2026-10-06 09:12:00", { entity: "learning" });
    // B: a confirm says "still true", not "helped"; a helpful 40 minutes later is too late.
    await row(B, "GET", "2026-10-06 10:00:00", { path: "/api/learnings" });
    await row(B, "confirm", "2026-10-06 10:05:00", { entity: "learning" });
    await row(B, "GET", "2026-10-06 11:00:00", { path: "/api/learnings" });
    await row(B, "helpful", "2026-10-06 11:40:00", { entity: "learning" });
    // Someone else's reaction never credits A's search.
    await row(A, "POST", "2026-10-06 12:00:00", { path: "/mcp#tools/call:bab_search" });
    await row(B, "helpful", "2026-10-06 12:01:00", { entity: "learning" });
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.activity.at(-1)).toMatchObject({ searches: 6, helpedSearches: 1 });
    expect(r.totals.helpedSearches).toBe(1);
  });

  it("never credits a search with a reaction from the memory page, but counts it as found helpful", async () => {
    await row(A, "POST", "2026-10-06 09:00:00", { path: "/mcp#tools/call:bab_search" });
    await row(A, "helpful", "2026-10-06 09:05:00", { entity: "learning", via: "ui" });
    await row(A, "kudos", "2026-10-06 09:06:00", { entity: "learning", via: "ui" });
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.totals.helpedSearches).toBe(0);
    expect(r.totals.reactions).toBe(2);
  });

  it("leaves refused anonymous search calls out of the base of the helpful reaction share, not out of Searches", async () => {
    // An anonymous search row is a call BAB refused until the caller identified: it found nothing to credit.
    await row(A, "POST", "2026-10-06 09:00:00", { path: "/mcp#tools/call:bab_search" });
    await row(A, "helpful", "2026-10-06 09:05:00", { entity: "learning" });
    for (const m of ["10", "11", "12"]) await row("anonymous", "POST", `2026-10-06 09:${m}:00`, { path: "/mcp#tools/call:bab_search" });
    await row("system", "GET", "2026-10-06 09:20:00", { path: "/api/learnings" });
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.totals).toMatchObject({ searches: 5, identifiedSearches: 1, helpedSearches: 1 });
    expect(r.activity.at(-1)).toMatchObject({ searches: 5, identifiedSearches: 1, helpedSearches: 1 });
  });

  it("counts a search exactly 30 minutes before the reaction", async () => {
    await row(A, "POST", "2026-10-06 09:00:00", { path: "/mcp#tools/call:bab_search" });
    await row(A, "helpful", "2026-10-06 09:30:00", { entity: "learning" });
    const { usageReport } = await import("../lib/usage");
    expect(usageReport(NOW).totals.helpedSearches).toBe(1);
  });

  it("still in BAB: live memories saved inside the window only", async () => {
    await people(A);
    await memory(A, { createdAt: "2026-10-05 09:00:00" });
    await memory(A, { createdAt: "2026-10-05 10:00:00", status: "archived" });
    await memory(A, { createdAt: "2024-01-01 09:00:00" }); // live, but saved before the window
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.savedStillLive).toBe(1);
    expect(r.growth.live).toBe(2);
  });

  it("in BAB now plus no longer in it always adds up to the saved total of the same window", async () => {
    await people(A);
    for (const [at, status] of [
      ["2026-10-05 09:00:00", undefined],
      ["2026-10-05 10:00:00", "archived"],
      ["2026-09-07 10:00:00", "deleted"],
      ["2026-09-07 11:00:00", undefined],
    ] as const) {
      await memory(A, { createdAt: at, status });
      // create() writes its own audit row at the real clock; date the save inside the window instead.
      await row(A, "create", at, { entity: "learning" });
    }
    // Saved before the window: neither in the total nor in "in BAB now".
    await memory(A, { createdAt: "2024-01-01 09:00:00" });
    await row(A, "create", "2024-01-01 09:00:00", { entity: "learning" });
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.totals.saves).toBe(4);
    expect(r.savedStillLive).toBe(2);
    expect(r.savedNoLongerLive).toBe(2);
    expect(r.savedStillLive + r.savedNoLongerLive).toBe(r.totals.saves);
  });

  it("never shows a negative archived count when live memories have no save row", async () => {
    await people(A);
    await memory(A, { createdAt: "2026-10-05 09:00:00" });
    // Imported: a live row with no audit "create" in the window.
    const { getDb } = await import("../lib/db");
    getDb().prepare("DELETE FROM audit_log WHERE action = 'create'").run();
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.savedStillLive).toBe(1);
    expect(r.savedNoLongerLive).toBe(0);
  });

  it("spreads a typical year and totals it: sums for the counts, distinct people for people", async () => {
    // Saves in five of the last eight weeks, oldest first.
    const plan: Array<[string, number]> = [
      ["2026-08-18", 1],
      ["2026-09-01", 2],
      ["2026-09-15", 4],
      ["2026-09-29", 3],
      ["2026-10-05", 5],
    ];
    for (const [day, n] of plan) for (let i = 0; i < n; i++) await row(A, "create", `${day} 0${i}:00:00`, { entity: "learning" });
    await row(A, "create", "2025-10-12 08:00:00", { entity: "learning" }); // the Sunday before the window
    await row(A, "create", "2025-10-13 00:00:00", { entity: "learning" }); // the first second of the window
    await row(B, "POST", "2026-09-28 08:00:00", { path: "/mcp#tools/call:bab_search" });
    await row(B, "POST", "2026-10-06 08:00:00", { path: "/mcp#tools/call:bab_search" });
    await row(B, "helpful", "2026-09-29 11:59:00", { entity: "learning" });
    await row(MAINT, "GET", "2026-09-29 12:30:00", { path: "/usage" });
    const { usageReport } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.activity[0]).toMatchObject({ week: "2025-10-13", saves: 1 });
    expect(r.activity.slice(-8).map((w) => w.saves)).toEqual([1, 0, 2, 0, 4, 0, 3, 5]);
    expect(r.activity.slice(-8).map((w) => w.label.slice(5))).toEqual(["W34", "W35", "W36", "W37", "W38", "W39", "W40", "W41"]);
    expect(r.activity.at(-2)).toMatchObject({ saves: 3, searches: 1, reactions: 1, people: 3 });
    // The tiles: 1 + 1 + 2 + 4 + 3 + 5 saves, 2 searches, 1 reaction.
    expect(r.totals).toMatchObject({ saves: 16, searches: 2, reactions: 1 });
    // Three different people in the year (A, B, MAINT), though the weekly people counts add up to more.
    expect(r.totals.people).toBe(3);
    expect(r.activity.reduce((n, w) => n + w.people, 0)).toBeGreaterThan(3);
    // Each person is new in exactly one week: A in the first, B and MAINT on 2026-09-28.
    expect(r.activity[0].newPeople).toBe(1);
    expect(r.activity.at(-2)!.newPeople).toBe(2);
    expect(r.activity.at(-1)!.newPeople).toBe(0);
    expect(r.activity.reduce((n, w) => n + w.newPeople, 0)).toBe(r.totals.people);
  });

  it("totals the same definitions as the weekly counts", async () => {
    await row(A, "create", "2026-10-06 08:00:00", { entity: "learning" });
    await row(A, "create", "2026-10-06 08:00:00", { entity: "feedback" }); // not a memory
    await row(B, "GET", "2026-10-06 09:00:00", { path: "/api/learnings" });
    await row(B, "POST", "2026-10-06 09:00:00", { path: "/api/learnings" }); // a save, not a search
    await row("anonymous", "GET", "2026-10-06 10:00:00", { path: "/memory" });
    await row("system", "device-expire", "2026-10-06 10:00:00", { entity: "device" });
    const { usageReport, activityTotals } = await import("../lib/usage");
    const r = usageReport(NOW);
    expect(r.totals).toEqual({ saves: 1, searches: 1, reactions: 0, helpedSearches: 0, identifiedSearches: 1, people: 2 });
    expect(activityTotals(r.activity)).toEqual(r.totals);
  });
});

/* ------------------------------------------------------------------- growth */

describe("growth", () => {
  it("adds up live memories by the week they were saved, from the first week to now", async () => {
    await people(A);
    await memory(A, { createdAt: "2026-08-20 10:00:00" });
    await memory(A, { createdAt: "2026-09-15 10:00:00" });
    await memory(A, { createdAt: "2026-09-29 10:00:00" });
    await memory(A, { createdAt: "2026-10-06 09:00:00" });
    await memory(A, { createdAt: "2026-09-22 10:00:00", status: "archived" }); // not live
    await memory(A, { createdAt: "2026-09-22 10:00:00", status: "deleted" }); // not live
    const { growth } = await import("../lib/usage");
    const g = growth(NOW);
    expect(g.points.map((p) => p.week)).toEqual([
      "2026-08-17",
      "2026-08-24",
      "2026-08-31",
      "2026-09-07",
      "2026-09-14",
      "2026-09-21",
      "2026-09-28",
      "2026-10-05",
    ]);
    expect(g.points.map((p) => p.total)).toEqual([1, 1, 1, 1, 2, 2, 3, 4]);
    expect(g.live).toBe(4);
    expect(g.lastMonth).toBe(3); // since 6 Sep, 12:00
  });

  it("says which memories are from a week, also in the first one shown, where older weeks fold into the start", async () => {
    await people(A);
    await memory(A, { createdAt: "2022-03-02 10:00:00" });
    await memory(A, { createdAt: "2026-10-06 08:00:00" });
    await memory(A, { createdAt: "2026-10-06 09:00:00" });
    const { growth, GROWTH_WEEKS_MAX } = await import("../lib/usage");
    const { points } = growth(NOW);
    expect(points).toHaveLength(GROWTH_WEEKS_MAX);
    expect(points[0]).toMatchObject({ total: 1, ofWeek: 0 });
    expect(points.at(-1)).toMatchObject({ total: 3, ofWeek: 2 });
  });

  it("is a single point when every memory is from this week", async () => {
    await people(A);
    await memory(A, { createdAt: "2026-10-06 08:00:00" });
    const { growth } = await import("../lib/usage");
    expect(growth(NOW)).toEqual({ points: [{ week: "2026-10-05", total: 1, ofWeek: 1 }], live: 1, lastMonth: 1 });
  });
});

/* ------------------------------------------------------------ what's in BAB */

describe("what is in BAB", () => {
  it("counts live memories by kind and team tag, with untagged and unreadable tags as no team", async () => {
    await people(A);
    await memory(A, { kind: "standard", tags: ["engineering", "kafka"] });
    await memory(A, { kind: "practice", tags: ["Engineering", "sales"] });
    await memory(A, { tags: ["misc"] });
    const broken = await memory(A, { tags: ["legal"] });
    await memory(A, { kind: "decision", tags: ["legal"], status: "archived" }); // not live
    const { getDb } = await import("../lib/db");
    getDb().prepare("UPDATE learnings SET tags = 'not json' WHERE id = ?").run(broken);
    const { contents } = await import("../lib/usage");
    const c = contents();
    expect(c.byKind).toEqual([
      { key: "learning", n: 2 },
      { key: "practice", n: 1 },
      { key: "standard", n: 1 },
      { key: "decision", n: 0 },
    ]);
    expect(c.byTeam).toEqual([
      { key: "engineering", n: 2 },
      { key: "sales", n: 1 },
    ]);
    expect(c.noTeamTag).toBe(2);
  });

  it("groups by the configured teams, including a slug with a hyphen", async () => {
    process.env.BAB_TEAM_TAGS = "engineering,expert-services";
    try {
      await people(A);
      await memory(A, { tags: ["expert-services", "kafka"] });
      await memory(A, { tags: ["Engineering"] });
      await memory(A, { tags: ["sales"] }); // not a configured team here
      const { contents } = await import("../lib/usage");
      const c = contents();
      expect(c.byTeam).toEqual([
        { key: "engineering", n: 1 },
        { key: "expert-services", n: 1 },
      ]);
      expect(c.noTeamTag).toBe(1);
    } finally {
      delete process.env.BAB_TEAM_TAGS;
    }
  });

  it("sorts live memories into strong, fair and weak standing from their votes", async () => {
    const C = "cy.c@example.com";
    await people(A, B, MAINT, C);
    const strong = await memory(A);
    const fair = await memory(A);
    await memory(A);
    for (const voter of [B, MAINT, C]) await vote(strong, voter, "confirm"); // 6 points
    await vote(fair, B, "kudos"); // 2 points
    const { contents } = await import("../lib/usage");
    const c = contents();
    expect(c.standing).toEqual({ strong: 1, fair: 1, weak: 1 });
    expect(c.standingRead).toBe(3);
  });
});

/* ------------------------------------------------------------- most helpful */

describe("most helpful in the last 12 months", () => {
  it("ranks memories by helpful, kudos and confirm in the last 12 months, without deleted ones", async () => {
    await people(A);
    const top = await memory(A, { title: "Kafka retries need idempotent consumers" });
    const second = await memory(A, { title: "Board deck cut-off is Thursday" });
    const old = await memory(A);
    const gone = await memory(A, { status: "deleted" });
    const at = (d: string) => `${d} 10:00:00`;
    for (const action of ["helpful", "helpful", "kudos", "confirm"]) await row(B, action, at("2026-10-01"), { entity: "learning", entityId: top });
    await row(B, "not_helpful", at("2026-10-01"), { entity: "learning", entityId: top });
    for (const action of ["helpful", "confirm"]) await row(B, action, at("2026-09-20"), { entity: "learning", entityId: second });
    // NOW is 2026-10-06 12:00 and the window is WINDOW_DAYS (364) days: it starts 2025-10-07 12:00.
    await row(B, "helpful", "2025-10-07 12:30:00", { entity: "learning", entityId: second }); // just inside
    for (let i = 0; i < 6; i++) await row(B, "helpful", "2025-10-07 11:30:00", { entity: "learning", entityId: old }); // just outside
    for (let i = 0; i < 6; i++) await row(B, "helpful", at("2026-10-02"), { entity: "learning", entityId: gone });
    const { topHelpful } = await import("../lib/usage");
    expect(topHelpful(NOW)).toEqual([
      { id: top, title: "Kafka retries need idempotent consumers", kind: "learning", helpful: 2, kudos: 1, confirm: 1, total: 4 },
      { id: second, title: "Board deck cut-off is Thursday", kind: "learning", helpful: 2, kudos: 0, confirm: 1, total: 3 },
    ]);
  });

  it("returns as many as the card shows", async () => {
    await people(A);
    const { topHelpful, TOP_HELPFUL_SHOWN } = await import("../lib/usage");
    for (let i = 0; i < TOP_HELPFUL_SHOWN + 2; i++) {
      const id = await memory(A);
      await row(B, "helpful", "2026-10-05 10:00:00", { entity: "learning", entityId: id });
    }
    expect(topHelpful(NOW)).toHaveLength(TOP_HELPFUL_SHOWN);
  });
});

/* ------------------------------------------------------------------- models */

describe("models", () => {
  it("counts memories saved since 6 Oct by model, not stated last, old and deleted ones left out", async () => {
    await people(A);
    await memory(A, { model: "claude-opus-5-5", createdAt: "2026-10-06 09:00:00" });
    await memory(A, { model: "claude-opus-5-5", createdAt: "2026-10-07 09:00:00" });
    await memory(A, { model: "claude-sonnet-5", createdAt: "2026-10-06 09:00:00", status: "archived" });
    await memory(A, { createdAt: "2026-10-06 10:00:00" });
    await memory(A, { model: "claude-fable-5-1", createdAt: "2026-10-05 23:00:00" }); // before
    await memory(A, { model: "claude-haiku-5", createdAt: "2026-10-06 09:00:00", status: "deleted" });
    const { modelsUsed } = await import("../lib/usage");
    expect(modelsUsed()).toEqual([
      { key: "claude-opus-5-5", n: 2 },
      { key: "claude-sonnet-5", n: 1 },
      { key: "", n: 1 },
    ]);
  });

  it("folds models past the sixth into other", async () => {
    await people(A);
    for (let i = 1; i <= 8; i++) await memory(A, { model: `model-${i}`, createdAt: "2026-10-06 09:00:00" });
    const { modelsUsed, MODELS_SHOWN } = await import("../lib/usage");
    const m = modelsUsed();
    expect(m).toHaveLength(MODELS_SHOWN + 1);
    expect(m.at(-1)).toEqual({ key: "other", n: 2 });
  });
});

/* ------------------------------------------------------------------- upkeep */

// The quiet number is checked with its sweep in tests/agent-reads.test.ts; these pin the window and
// the day reads began, and the keeps and restores.
describe("upkeep", () => {
  it("counts the keeps and restores apart, in the 52 weeks the other clean-up counts have", async () => {
    await people(A);
    const { cleanupByWeek, lastWeeks } = await import("../lib/usage");
    const weeks = lastWeeks(NOW);
    await row(A, "keep", "2026-10-03 10:00:00", { entity: "learning" });
    await row(A, "keep", "2026-10-01 10:00:00", { entity: "learning" });
    await row(A, "keep", `${weeks[0]} 00:00:00`, { entity: "learning" }); // the first second of the first week
    await row(A, "keep", "2025-10-07 12:30:00", { entity: "learning" }); // a year ago, but before that week
    await row(A, "restored", "2026-10-02 10:00:00", { entity: "learning" });
    await row(A, "retire", "2026-09-20 10:00:00", { entity: "learning" });
    const sum = (key: "kept" | "restored" | "retired") => cleanupByWeek(weeks).reduce((s, w) => s + w[key], 0);
    expect([sum("kept"), sum("restored"), sum("retired")]).toEqual([3, 1, 1]);
  });

  it("counts a live learning or practice as quiet 270 days after its last agent read, else its save day, never from before reads began", async () => {
    await people(A);
    const { QUIET_DAYS } = await import("../lib/usage");
    const { INACTIVITY_CLOCK_START } = await import("../lib/learnings");
    expect(QUIET_DAYS).toBe(270);
    expect(INACTIVITY_CLOCK_START).toBe("2026-10-07");
    // Saved before reads were recorded: its clock starts on 2026-10-07, not on the day it was saved.
    await memory(A, { createdAt: "2026-01-15 09:00:00" });
    // Saved after, never read: the clock is the day it was saved.
    await memory(A, { kind: "practice", createdAt: "2026-11-01 09:00:00" });
    // Read since: the clock is that read.
    const read = await memory(A, { createdAt: "2026-11-01 09:00:00" });
    const { getDb } = await import("../lib/db");
    getDb().prepare("UPDATE learnings SET last_accessed_at = '2027-06-01 09:00:00' WHERE id = ?").run(read);
    await memory(A, { createdAt: "2026-11-01 09:00:00", status: "archived" }); // not live
    const { upkeep } = await import("../lib/usage");
    const quietAt = (iso: string) => upkeep(new Date(iso)).quiet;
    expect(quietAt("2027-07-03T12:00:00Z")).toBe(0); // under 270 days after 2026-10-07
    expect(quietAt("2027-07-05T12:00:00Z")).toBe(1); // over 270 days: the memory saved before reads began
    expect(quietAt("2027-07-28T12:00:00Z")).toBe(1); // the practice, saved on 1 November, is under 270 days
    expect(quietAt("2027-07-30T12:00:00Z")).toBe(2); // and over it two days later
    expect(quietAt("2028-03-01T12:00:00Z")).toBe(3); // the read memory, 274 days after its last read
  });

  it("counts on the Clean-up card what the sweep archived unread in these weeks, not what was archived for its date, by flags or long ago", async () => {
    const gone = (at: string, reason: string) => row("system", "auto-archive", at, { entity: "learning", details: { reason } });
    await gone("2026-10-01 10:00:00", "inactive");
    await gone("2026-08-01 10:00:00", "inactive");
    await gone("2025-10-13 00:30:00", "inactive"); // in the first of the 52 weeks
    await gone("2025-10-12 23:30:00", "inactive"); // the week before
    await gone("2026-10-02 10:00:00", "valid-until"); // its author's own date
    await row(A, "auto_archive", "2026-10-02 10:00:00", { entity: "learning" }); // two flags, a different action
    const { cleanupByWeek, lastWeeks } = await import("../lib/usage");
    const weeks = cleanupByWeek(lastWeeks(NOW));
    expect(weeks.reduce((n, w) => n + w.inactive, 0)).toBe(3);
    expect(weeks.reduce((n, w) => n + w.flagged, 0)).toBe(1);
  });
});

/* ------------------------------------------------------- messages, reminders */

describe("messages and reminders per week", () => {
  it("counts messages, conversations and senders in the week they were sent", async () => {
    await people(A, B, MAINT);
    const { send } = await import("../lib/messages");
    const first = send({ fromId: A, to: B, subject: "Hello", body: "One." }, "mcp");
    send({ fromId: B, threadId: first.thread.id, body: "Two." }, "mcp");
    send({ fromId: A, to: MAINT, subject: "Other", body: "Three." }, "mcp");
    // An older send, a week earlier: its own week, and no message row left for its thread.
    const { lastWeeks, messagesByWeek, weekStart } = await import("../lib/usage");
    const weeks = lastWeeks(new Date());
    const earlier = new Date(`${weeks[50]}T10:00:00Z`).toISOString().slice(0, 19).replace("T", " ");
    await row(A, "send", earlier, { entity: "message", entityId: "gone" });
    const byWeek = messagesByWeek(weeks);
    const now = byWeek.find((w) => w.week === weekStart(new Date()))!;
    expect(now).toMatchObject({ messages: 3, conversations: 2, senders: 2 });
    expect(byWeek[50]).toMatchObject({ messages: 1, conversations: 0, senders: 1 });
    expect(byWeek.slice(0, 50).every((w) => w.messages === 0)).toBe(true);
  });

  it("counts reminders set, done, snoozed and dropped, and nothing from other entities", async () => {
    await people(A);
    const todos = await import("../lib/todos");
    const a = todos.create({ ownerId: A, title: "One" }, "mcp");
    const b = todos.create({ ownerId: A, title: "Two", dueAt: "2030-01-01" }, "mcp");
    const c = todos.create({ ownerId: A, title: "Three" }, "mcp");
    todos.complete(a.id, A, "mcp");
    todos.snooze(b.id, A, "mcp", "2030-02-01");
    todos.abandon(c.id, A, "mcp");
    await memory(A, {}); // a learning `create` is not a reminder
    const { lastWeeks, remindersByWeek } = await import("../lib/usage");
    const byWeek = remindersByWeek(lastWeeks(new Date()));
    expect(byWeek[51]).toMatchObject({ created: 3, done: 1, snoozed: 1, dropped: 1 });
  });

  it("counts memories used, messages and conversations per person", async () => {
    await people(A, B, MAINT);
    const others = await memory(B, {});
    const another = await memory(MAINT, {});
    const own = await memory(A, {});
    await vote(others, A, "helpful");
    await vote(others, A, "kudos"); // the same memory counts once
    await vote(another, A, "kudos");
    await vote(own, A, "helpful"); // the author's own memory is not use
    await vote(another, B, "not_helpful"); // not use
    const { send } = await import("../lib/messages");
    const t = send({ fromId: A, to: B, subject: "Hi", body: "One." }, "mcp");
    send({ fromId: B, threadId: t.thread.id, body: "Two." }, "mcp");
    send({ fromId: MAINT, to: A, subject: "Other", body: "Three." }, "mcp");
    const { activityCountsForUsers } = await import("../lib/users");
    const c = activityCountsForUsers([A, B, "nobody@example.com"]);
    expect(c[A]).toEqual({ used: 2, sent: 1, received: 2, conversations: 2 });
    expect(c[B]).toEqual({ used: 0, sent: 1, received: 1, conversations: 1 });
    expect(c["nobody@example.com"]).toEqual({ used: 0, sent: 0, received: 0, conversations: 0 });
    expect(activityCountsForUsers([])).toEqual({});
  });
});

/* -------------------------------------------------------------------- cache */

describe("the 5-minute cache", () => {
  it("serves one report for 5 minutes, then computes a fresh one", async () => {
    const { cachedUsageReport, USAGE_CACHE_MS } = await import("../lib/usage");
    const first = cachedUsageReport(NOW);
    await row(A, "create", "2026-10-06 08:00:00", { entity: "learning" });
    const later = new Date(NOW.getTime() + USAGE_CACHE_MS - 1000);
    expect(cachedUsageReport(later)).toBe(first);
    expect(first.activity.at(-1)!.saves).toBe(0);
    const fresh = cachedUsageReport(new Date(NOW.getTime() + USAGE_CACHE_MS));
    expect(fresh).not.toBe(first);
    expect(fresh.activity.at(-1)!.saves).toBe(1);
  });

  it("never serves a report read from another database connection", async () => {
    const { cachedUsageReport } = await import("../lib/usage");
    const first = cachedUsageReport(NOW);
    const { _resetDbForTests } = await import("../lib/db");
    _resetDbForTests();
    expect(cachedUsageReport(NOW)).not.toBe(first);
  });
});

describe("closed weeks are read once", () => {
  const SEARCH = "/mcp#tools/call:bab_search";
  // Data on both sides of Monday 2026-10-05: a search late on Sunday credited by a reaction just
  // after midnight, a person whose first activity is this week, loops, refusals and empty searches.
  async function straddle(): Promise<string> {
    await people(A, B);
    const m1 = await memory(A, { title: "Retry with backoff", createdAt: "2026-09-01 10:00:00" });
    await row(A, "create", "2026-09-30 10:00:00", { entity: "learning", entityId: m1 });
    await row(A, "POST", "2026-10-04 23:50:00", { path: SEARCH, details: { results: 0, q: "kafka lag" } });
    await row(A, "helpful", "2026-10-05 00:05:00", { entity: "learning", entityId: m1 });
    await row(B, "POST", "2026-10-06 09:00:00", { path: SEARCH, details: { results: 0, q: "Kafka lag" } });
    await row(B, "helpful", "2026-10-06 09:01:00", { entity: "learning", entityId: m1 });
    for (const d of ["2026-10-01", "2026-10-06"]) {
      for (let i = 0; i < 4; i++) await row(A, "identify", `${d} 08:0${i}:00`, { entity: "user", details: { cx: `c:${d}` } });
      await row(A, "identify_refused", `${d} 09:00:00`, { entity: "user", details: { reason: "mismatch" } });
    }
    await learnCall(A, "2026-10-02 10:00:00", "c:1");
    await learnCall(B, "2026-10-06 10:00:00", "c:2");
    await row(A, "create", "2026-10-03 10:00:00", { entity: "todo" });
    await row(B, "create", "2026-10-06 10:00:00", { entity: "todo" });
    return m1;
  }

  it("gives the same report as reading every week now", async () => {
    const m1 = await straddle();
    const { usageReport, usageReportIncremental } = await import("../lib/usage");
    const full = usageReport(NOW);
    const inc = usageReportIncremental(NOW);
    expect(inc).toEqual(full);
    // The numbers that are not a plain sum across the Monday cut.
    expect(full.totals.people).toBe(2);
    expect(full.activity.at(-1)!.newPeople).toBe(1);
    expect(full.activity.at(-2)!.helpedSearches).toBe(1);
    expect(full.identifyLoops.map((l) => l.day)).toEqual(["2026-10-06", "2026-10-01"]);
    expect(full.refusalsByReason).toEqual([{ reason: "mismatch", n: 2 }]);
    expect(full.topHelpful[0]).toMatchObject({ id: m1, helpful: 2 });
  });

  it("keeps the closed weeks until the week turns, and reads this week every time", async () => {
    await straddle();
    const { usageReportIncremental } = await import("../lib/usage");
    const first = usageReportIncremental(NOW);
    // Nothing writes into a closed week; a row placed there anyway shows the closed weeks were kept.
    await row(A, "create", "2026-09-30 11:00:00", { entity: "learning" });
    await row(A, "create", "2026-10-06 11:00:00", { entity: "learning" });
    const again = usageReportIncremental(NOW);
    expect(again.activity.at(-2)!.saves).toBe(first.activity.at(-2)!.saves);
    expect(again.activity.at(-1)!.saves).toBe(first.activity.at(-1)!.saves + 1);
    // Next week only the week that just closed is read; the older ones stay kept.
    const nextWeek = usageReportIncremental(new Date("2026-10-13T12:00:00Z"));
    expect(nextWeek.activity.at(-3)!.saves).toBe(first.activity.at(-2)!.saves);
    expect(nextWeek.activity.at(-2)!.saves).toBe(first.activity.at(-1)!.saves + 1);
  });

  it("does not keep closed weeks read just after Monday, while a follow-up may still land", async () => {
    await straddle();
    const { usageReportIncremental, CLOSED_WEEKS_SETTLE_MS } = await import("../lib/usage");
    const early = new Date(Date.parse("2026-10-05T00:00:00Z") + CLOSED_WEEKS_SETTLE_MS - 60_000);
    usageReportIncremental(early);
    await row(A, "create", "2026-09-30 11:00:00", { entity: "learning" });
    expect(usageReportIncremental(NOW).activity.at(-2)!.saves).toBe(2);
  });

  it("reads the closed weeks again when retention removes rows inside the window", async () => {
    // Rows in the order they are written, as in production: the oldest row is the first rowid.
    await row(A, "create", "2026-09-29 10:00:00", { entity: "learning" });
    await row(A, "create", "2026-10-02 10:00:00", { entity: "learning" });
    const { usageReportIncremental } = await import("../lib/usage");
    expect(usageReportIncremental(NOW).totals.saves).toBe(2);
    const { getDb } = await import("../lib/db");
    getDb().prepare("DELETE FROM audit_log WHERE at < '2026-10-01 00:00:00'").run();
    expect(usageReportIncremental(NOW).totals.saves).toBe(1);
  });

  it("adds up empty searches across the Monday cut", async () => {
    // After SEARCH_RESULTS_SINCE, so searches carry their result count. Monday is 2026-11-02.
    const LATER = new Date("2026-11-03T12:00:00Z");
    await row(A, "POST", "2026-11-01 23:50:00", { path: SEARCH, details: { results: 0, q: "kafka lag" } });
    await row(B, "POST", "2026-11-03 09:00:00", { path: SEARCH, details: { results: 0, q: "Kafka lag" } });
    await row(B, "POST", "2026-11-03 09:05:00", { path: SEARCH, details: { results: 3, q: "retries" } });
    const { usageReport, usageReportIncremental } = await import("../lib/usage");
    const inc = usageReportIncremental(LATER);
    expect(inc).toEqual(usageReport(LATER));
    expect(inc.searchOutcomes).toMatchObject({ recorded: 3, zero: 2, noGoodQueries: [{ query: "kafka lag", n: 2, last: "2026-11-03 09:00:00", kind: "nothing" }] });
  });

  it("warms the closed weeks a week at a time, at most once a minute, and gives the same report", async () => {
    await straddle();
    const { warmUsageClosedWeeks, usageReport, usageReportIncremental, USAGE_WARM_CHECK_MS } = await import("../lib/usage");
    const at = (ms: number) => () => new Date(NOW.getTime() + ms);
    expect(await warmUsageClosedWeeks(at(0))).toBe(true);
    expect(await warmUsageClosedWeeks(at(1000))).toBe(false); // checked a second ago
    expect(await warmUsageClosedWeeks(at(USAGE_WARM_CHECK_MS))).toBe(false); // already read
    // Kept: a row placed in a closed week afterwards is not read again.
    await row(A, "create", "2026-09-30 11:00:00", { entity: "learning" });
    const warm = usageReportIncremental(NOW);
    expect(warm.activity.at(-2)!.saves).toBe(1);
    const { getDb } = await import("../lib/db");
    getDb().prepare("DELETE FROM audit_log WHERE at = '2026-09-30 11:00:00'").run();
    expect(warm).toEqual(usageReport(NOW));
  });

  it("warms the older weeks just after Monday, but not the week that just closed", async () => {
    await straddle();
    const { warmUsageClosedWeeks, usageReportIncremental } = await import("../lib/usage");
    expect(await warmUsageClosedWeeks(() => new Date("2026-10-05T00:10:00Z"))).toBe(true);
    await row(A, "create", "2026-09-30 11:00:00", { entity: "learning" }); // in the week that just closed
    await row(A, "create", "2026-09-23 11:00:00", { entity: "learning" }); // in a week kept by the warm-up
    const r = usageReportIncremental(NOW);
    expect(r.activity.at(-2)!.saves).toBe(2);
    expect(r.activity.at(-3)!.saves).toBe(0);
  });


});

/* --------------------------------------------------------------------- page */

describe("/usage page", () => {

  async function render(email: string | null, users?: string) {
    process.env.BAB_TRUST_PROXY_IDENTITY = "1";
    // Seeding above may already have cached config() with trust off.
    (await import("../lib/config"))._resetConfigForTests();
    vi.doMock("next/headers", () => ({
      headers: async () =>
        new Headers(email ? { "x-auth-request-user": "f1", "x-auth-request-email": email, "x-auth-request-preferred-username": "Viewer" } : {}),
    }));
    vi.doMock("next/navigation", () => ({
      notFound: () => {
        throw new Error("NEXT_NOT_FOUND");
      },
    }));
    vi.doMock("@/app/components/shell/Shell", () => ({ default: ({ children }: { children: unknown }) => children }));
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: MAINT, email: MAINT, name: "Mia", roles: [] });
    const Page = (await import("../app/usage/page")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ users }) }));
  }

  // The page uses the real clock and audit rows get SQL's datetime('now'), so these seed relative to now.
  async function weekOf(offsetWeeks = 0) {
    const { weekStart } = await import("../lib/usage");
    const monday = new Date(`${weekStart(new Date())}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() + 7 * offsetWeeks);
    const day = monday.toISOString().slice(0, 10);
    const short = monday.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    return { day, short, at: (sec: number) => `${day} 00:00:${String(sec).padStart(2, "0")}` };
  }

  /** The first day the measured tiles count, as the page writes it: 27 Oct 2026, or the start of the 12 months once that is later. */
  async function measuredSince(): Promise<string> {
    const { MEASURED_SAVINGS_SINCE } = await import("../lib/usage");
    const first = await weekOf(-51);
    return first.day > MEASURED_SAVINGS_SINCE ? first.short : "27 Oct";
  }

  /** The Clean-up card: each count's label and total. */
  function cleanUp(html: string): Record<string, number> {
    const card = html.slice(html.indexOf('aria-label="Memory clean-up per week'));
    return Object.fromEntries([...card.slice(0, card.indexOf("</ul>")).matchAll(/cellLabel[^>]*>([^<]+)<\/span><strong[^>]*>([\d,]+)</g)].map((m) => [m[1], Number(m[2])]));
  }

  /** What the box on one week of a chart says: name to number. */
  function tipOf(html: string, chart: string, short: string): Record<string, string> {
    const plot = html.slice(html.indexOf(`data-testid="${chart}"`));
    const box = plot.slice(plot.indexOf(`<b>Week of ${short}</b>`));
    return Object.fromEntries([...box.slice(0, box.indexOf("</div>")).matchAll(/<span>([^<]+)<\/span><strong>([^<]+)<\/strong>/g)].map((m) => [m[1], m[2]]));
  }

  async function seedLoopAndFlag() {
    await people(A, B);
    const cur = await weekOf(0);
    for (const sec of [40, 41, 42, 43]) {
      await row(A, "identify", cur.at(sec), { entity: "user", details: { source: "none", cx: "c:loop" } });
    }
    const { create, flag } = await import("../lib/learnings");
    const s = create({ authorId: A, title: "Standard open zq9", body: "Body zq9x.", kind: "standard", confirmNotDuplicate: true });
    flag(s.id, B, "mcp", "Moved to src/z.ts, 2026-10-01");
    return s;
  }

  it("shows a non-maintainer the totals, without the Users directory or the Health card", async () => {
    const s = await seedLoopAndFlag();
    const html = await render(B);
    expect(html).toMatch(/data-testid="tile-flags"[^>]*>1</);
    expect(html).not.toContain('href="#health"');
    expect(html).not.toContain('id="health"');
    expect(html).not.toContain('id="users"');
    expect(html).not.toContain("Identify problems");
    expect(html).not.toContain(`href="/memory/${s.id}"`);
    expect(html).not.toContain(A);
    expect(html).not.toContain("<th>Identified as</th>");
    expect(html).not.toContain("<th>Author</th>");
    expect(html).not.toContain("/memory?author=");
    expect(html).not.toContain('href="/admin"');
  });

  it("treats an anonymous viewer like a non-maintainer, as /memory does", async () => {
    await seedLoopAndFlag();
    const html = await render(null);
    expect(html).toMatch(/data-testid="tile-flags"[^>]*>1</);
    expect(html).not.toContain('id="health"');
    expect(html).not.toContain('id="users"');
    expect(html).not.toContain(A);
    expect(html).not.toContain("<th>Identified as</th>");
  });

  it("shows a maintainer the loop rows and the flag authors", async () => {
    await seedLoopAndFlag();
    const html = await render(MAINT);
    expect(html).toContain("<th>Identified as</th>");
    expect(html).toContain("<th>Author</th>");
    expect(html).toContain(`href="/memory?author=${encodeURIComponent(A)}"`);
    expect(html).toContain('href="/admin"');
    expect(html).toContain('id="users"');
    expect(html).toContain("Identify problems");
    expect(html).toContain('href="#health"');
  });

  it("lists users 10 per page with Previous and Next, and clamps a bad page", async () => {
    const { upsertUser } = await import("../lib/users");
    for (let i = 0; i < 12; i++) upsertUser({ id: `pg${i}@example.com`, email: `pg${i}@example.com`, name: `Pager ${i}`, roles: [] });
    const first = await render(MAINT);
    expect(first).toContain('id="users"');
    expect(first).toContain("Page 1 of 2");
    expect(first).toContain('href="/usage?users=2#users"');
    const rows = (html: string) => (html.match(/<section id="users".*?<\/section>/s)?.[0].match(/<tr>/g) ?? []).length - 1;
    expect(rows(first)).toBe(10);
    const second = await render(MAINT, "2");
    expect(second).toContain("Page 2 of 2");
    expect(rows(second)).toBeGreaterThan(0);
    expect(rows(second)).toBeLessThanOrEqual(10);
    expect(second).toContain('href="/usage?users=1#users"');
    expect(await render(MAINT, "99")).toContain("Page 2 of 2");
    expect(await render(MAINT, "abc")).toContain("Page 1 of 2");
  });

  async function seedMessageAndReminder() {
    await people(A, B);
    const { send } = await import("../lib/messages");
    send({ fromId: A, to: B, subject: "Private subject qx7", body: "Private body qx7." }, "mcp");
    const todos = await import("../lib/todos");
    todos.create({ ownerId: A, title: "Secret reminder qx7" }, "mcp");
  }
  const usersOf = (html: string) => html.match(/<section id="users".*?<\/section>/s)?.[0] ?? "";

  it("shows everyone message and reminder totals, never the text", async () => {
    await seedMessageAndReminder();
    const html = await render(B);
    expect(html).toContain("Messages per week");
    expect(html).toMatch(/data-testid="messages-total"[^>]*>1 message in 12 months</);
    expect(html).toContain("Reminders set, done, snoozed and dropped per week");
    expect(html).not.toContain("qx7");
    expect(usersOf(html)).toBe("");
  });

  it("shows a maintainer each person's message counts in the Users directory, never the text", async () => {
    await seedMessageAndReminder();
    const html = await render(MAINT);
    expect(html).not.toContain("qx7");
    const users = usersOf(html);
    for (const th of ["Memories saved", "Memories used", "Messages exchanged", "Conversations"]) expect(users).toContain(`>${th}</th>`);
    expect(users).toContain('title="1 sent, 0 received"');
    expect(users).toContain('title="0 sent, 1 received"');
  });

  it("hides the Users directory from an anonymous viewer", async () => {
    await seedMessageAndReminder();
    const html = await render(null);
    expect(usersOf(html)).toBe("");
    expect(html).not.toContain("qx7");
  });

  it("says so when there are no messages or reminders yet", async () => {
    const html = await render(B);
    expect(html).toContain("No messages yet.");
    expect(html).toContain("No reminders yet.");
  });

  it("redirects /people to the Users section of /usage", async () => {
    const config = (await import("../next.config")).default;
    const redirects = await config.redirects!();
    expect(redirects).toContainEqual({ source: "/people", destination: "/usage#users", permanent: false });
  });

  it("redirects /admin/usage to /usage with a 307", async () => {
    const config = (await import("../next.config")).default;
    const redirects = await config.redirects!();
    expect(redirects).toContainEqual({ source: "/admin/usage", destination: "/usage", permanent: false });
  });

  it("is honest when there is no data: short notes, no charts of zeros, no NaN", async () => {
    const html = await render(MAINT);
    const cur = await weekOf(0);
    expect(html).toContain("No nudges yet");
    expect(html).toContain("since 6 Oct");
    expect(html).toContain("No saves, searches or reactions yet.");
    expect(html).toContain("No memories yet.");
    expect(html).toContain("No memories saved in these weeks.");
    expect(html).toContain("No helpful reactions in the last 12 months.");
    // The page view itself is the only audit row, so every earlier week collapses into one note.
    expect(html).toContain(`No data before ${cur.short}`);
    expect(html).not.toMatch(/NaN|Infinity/);
    for (const id of ["growth", "activity", "messages"]) expect(html).not.toContain(`data-testid="chart-${id}"`); // no chart of zeros
    expect(html).toMatch(/data-testid="tile-flags"[^>]*>0</);
    expect(html).toMatch(/data-testid="tile-saved"[^>]*>0</);
    expect(html).toContain("none yet this week");
    expect(html).not.toContain("vs last week");
    expect(html).not.toContain("still in BAB</span>"); // no "+0 saved this month, still in BAB"
    expect(html).toMatch(/Updated \d{1,2} [A-Z][a-z]{2,3}, \d{2}:\d{2} UTC/);
  });

  it("shows one week of data without a trend line yet", async () => {
    await people(A);
    await memory(A);
    const html = await render(MAINT);
    expect(html).toContain("A trend shows from the second week.");
    expect(html).toMatch(/data-testid="growth-live"[^>]*>1</);
    expect(html).toContain('data-testid="chart-activity"'); // the activity bars, one week
    expect(html).not.toContain('data-testid="chart-growth"');
  });

  it("shows quiet on an Upkeep tile, and archived unread, kept, restored and retired on the Clean-up card only", async () => {
    // A memory is quiet 270 days after 2026-10-07 at the earliest, so the page needs a clock past that.
    // Never behind the real day: SQL's datetime('now') keeps the real clock.
    const now = Math.max(Date.parse("2027-08-01T12:00:00Z"), Date.now());
    const day = (ago: number) => new Date(now - ago * 86_400_000).toISOString().slice(0, 10);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    try {
      await row(A, "GET", `${day(280)} 08:00:00`, { path: "/memory" }); // the page starts at the oldest audit row
      await people(A);
      await memory(A, { createdAt: `${day(273)} 09:00:00` });
      await memory(A, { kind: "practice", createdAt: `${day(272)} 09:00:00` });
      await memory(A, { createdAt: `${day(12)} 09:00:00` }); // saved lately: not quiet
      // A different number for each count, so a count fed from the wrong field shows.
      for (const ago of [12, 11, 10]) await row(A, "keep", `${day(ago)} 10:00:00`, { entity: "learning" });
      for (const ago of [12, 11, 10, 9]) await row(A, "restored", `${day(ago)} 11:00:00`, { entity: "learning" });
      for (const ago of [12, 11, 10, 9, 8]) await row(A, "retire", `${day(ago)} 12:00:00`, { entity: "learning" });
      await row("system", "auto-archive", `${day(10)} 10:00:00`, { entity: "learning", details: { reason: "inactive" } });
      const html = await render(MAINT);
      expect(html).toContain("Quiet 9+ months");
      expect(html).toMatch(/data-testid="upkeep-quiet"[^>]*>2</);
      expect(cleanUp(html)).toEqual({ "Archived unread": 1, "Archived, not helpful": 0, "Archived by flags": 0, Retired: 5, "Restored or kept": 7, "Old memories verified": 0 });
      expect(html).toContain("Memories someone checked and kept (3), or brought back (4).");
      for (const id of ["archived-unread", "kept", "restored", "retired"]) expect(html).not.toContain(`data-testid="upkeep-${id}"`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fills the page: tiles with totals and this week's growth, charts, top memories, upkeep and health", async () => {
    const cur = await weekOf(0);
    const prev = await weekOf(-1);
    await people(A, B);
    // An older audit row with no activity: those quiet weeks still collapse.
    await row(A, "GET", (await weekOf(-4)).at(1), { path: "/memory" });
    await row(A, "create", prev.at(1), { entity: "learning" });
    for (const sec of [1, 2, 3]) await row(A, "create", cur.at(sec), { entity: "learning" });
    for (const sec of [4, 5]) await row(B, "POST", cur.at(sec), { path: "/mcp#tools/call:bab_search" });
    await learnCall(A, cur.at(1), "c:1");
    await learnCall(B, cur.at(2), "c:2");
    await row(A, "stop_nudge", cur.at(10), { entity: "session" });
    await learnCall(A, cur.at(20), "c:1");
    await row(B, "stop_nudge", cur.at(30), { entity: "session" });
    await row("anonymous", "identify_refused", cur.at(5), { entity: "user", details: { reason: "wrong-form" } });
    for (const sec of [40, 41, 42, 43]) {
      await row(A, "identify", cur.at(sec), { entity: "user", details: { source: "none", cx: "c:loop" } });
    }
    const older = await memory(A, { title: "Older memory with a growth week", createdAt: `${prev.day} 09:00:00`, tags: ["engineering"] });
    await row(B, "helpful", cur.at(6), { entity: "learning", entityId: older });
    await row(B, "kudos", cur.at(7), { entity: "learning", entityId: older });
    const { create, flag } = await import("../lib/learnings");
    const s = create({ authorId: A, title: "Standard tile zq8", body: "Body zq8x.", kind: "standard", confirmNotDuplicate: true });
    flag(s.id, B, "mcp", "Moved to src/y.ts, 2026-10-01");
    const html = await render(MAINT);
    // 1 save last week and 3 seeded this week, plus the create rows of the older memory and the standard (both written now).
    expect(html).toMatch(/data-testid="tile-saved"[^>]*>6</);
    expect(html).toMatch(/data-testid="tile-searches"[^>]*>2</);
    expect(html).toMatch(/data-testid="tile-helpful"[^>]*>2</);
    expect(html).toContain("+5 this week"); // 5 of the 6 saves are this week
    expect(html).not.toMatch(/▼|vs last week/);
    expect(html).toMatch(/data-testid="tile-conversion"[^>]*>50%</);
    expect(html).toContain("1 of 2 nudges");
    expect(html).toMatch(/data-testid="tile-identify"[^>]*>2</);
    expect(html).toContain("1 loop, 1 refused");
    expect(html).toMatch(/data-testid="tile-flags"[^>]*>1</);
    expect(html).toContain('href="#health"');
    expect(html).toContain(`No data before ${prev.short}`);
    expect(html).toMatch(/data-testid="growth-live"[^>]*>2</);
    expect(html).toContain('data-testid="chart-growth"');
    expect(tipOf(html, "chart-growth", cur.short)).toEqual({ "In BAB": "2", "From that week": "1" });
    expect(html).toMatch(new RegExp(`data-testid="top-helpful".*href="/memory/${older}"`));
    expect(html).toContain(`href="/memory?author=${encodeURIComponent(A)}"`);
    expect(html).not.toMatch(/NaN|Infinity/);
    // Plain words: tool names only in the Health card.
    const beforeHealth = html.slice(0, html.indexOf('id="health"'));
    expect(beforeHealth).not.toMatch(/bab_[a-z]+/);
  });

  it("shows the tiles as 12-month totals with this week's growth, and the people tile as distinct people", async () => {
    await people(A, B);
    const cur = await weekOf(0);
    const prev = await weekOf(-1);
    const old = await weekOf(-30);
    // Saves: 2 thirty weeks ago, 1 last week, 1 this week. Searches: only this week.
    for (const sec of [1, 2]) await row(A, "create", old.at(sec), { entity: "learning" });
    await row(A, "create", prev.at(1), { entity: "learning" });
    await row(A, "create", cur.at(1), { entity: "learning" });
    await row(A, "POST", cur.at(2), { path: "/mcp#tools/call:bab_search" });
    // A is active in two weeks, B only now, and the viewer's own page view counts too: 3 people, new this week 2 (B and the viewer).
    await row(A, "GET", prev.at(5), { path: "/memory" });
    await row(B, "GET", cur.at(5), { path: "/memory" });
    const html = await render(B);
    expect(html).toMatch(/data-testid="tile-saved"[^>]*>4</);
    expect(html).toMatch(/data-testid="tile-searches"[^>]*>1</);
    expect(html).toMatch(/data-testid="tile-helpful"[^>]*>0</);
    expect(html).toMatch(/data-testid="people-total"[^>]*>3 people in 12 months</);
    // Only audit rows are seeded here, no memories, so none are in BAB now: all 4 saved count as gone.
    expect(html).toMatch(/data-testid="tile-saved-note"[^>]*>0 in BAB now, 4 no longer</);
    expect(html).toContain("Memories saved (12 months)");
    expect(html).toContain("when their own time limit passes");
    expect(html).toMatch(/data-testid="tile-search-helped"[^>]*>0%</);
    expect(html).toMatch(/data-testid="tile-helped-note"[^>]*>0 of 1, last 12 months</);
    // The label says what is counted; the hover says how, and what it misses.
    expect(html).toContain("Searches with a helpful reaction");
    expect(html).not.toContain("Searches that helped");
    expect(html).toContain("Each reaction credits only the last search before it");
    expect(html).toContain("A search with no reaction counts as not helped");
    const tiles = html.slice(html.indexOf('data-testid="usage-tiles"'), html.indexOf("Memories in BAB"));
    expect(tiles).toContain("+1 this week"); // saves and searches both grew by 1
    expect(tiles).toContain("none yet this week"); // no helpful reactions
    expect(tiles).toContain("over the last 12 months");
    expect(html).toContain("over the last 12 months.");
    expect(html).not.toContain("week by week");
    // The sparklines are running totals: they only go up.
    for (const m of tiles.matchAll(/running total: ([^"]+)"/g)) {
      const values = m[1].split(", ").map((p) => Number(p.split(" ").at(-1)));
      expect(values).toEqual([...values].sort((x, y) => x - y));
    }
  });

  it("counts only people not seen before this week as new this week", async () => {
    await people(A, B);
    const cur = await weekOf(0);
    const prev = await weekOf(-1);
    await row(A, "GET", prev.at(1), { path: "/memory" });
    await row(B, "GET", prev.at(2), { path: "/memory" });
    const html = await render(A);
    const tiles = html.slice(html.indexOf('data-testid="usage-tiles"'), html.indexOf("Memories in BAB"));
    // A and B were seen last week; only the viewer is new.
    expect(html).toMatch(/data-testid="people-total"[^>]*>3 people in 12 months</);
    expect(tiles).toMatch(/data-testid="tile-active-week-note"[^>]*>\d+ returning, 1 new</);
    // People using BAB is no longer a hero tile: it is cumulative, so it sits on the weekly people card.
    expect(tiles).not.toContain("tile-people");
  });

  it("shows a Clean-up card: six counts, each with its total and small weekly bars", async () => {
    await people(A, B);
    const cur = await weekOf(0);
    const prev = await weekOf(-1);
    const act = (action: string, at: string, details?: unknown) =>
      row("system", action, at, { entity: "learning", entityId: `l-${action}`, details });
    // In the order they happened: the first row says since when there is data.
    await act("auto-archive", prev.at(1), { reason: "inactive" });
    await act("auto-archive", prev.at(2), { reason: "inactive" });
    await act("auto-archive", cur.at(1), { reason: "inactive" });
    // A valid-until archive is not "unread": it is not on this card.
    await act("auto-archive", cur.at(3), { reason: "valid-until" });
    await act("downvote_archived", cur.at(4), { notHelpful: 3, support: 0 });
    await act("downvote_archived", prev.at(4), { notHelpful: 4, support: 1 });
    await act("auto_archive", cur.at(5));
    await act("retire", cur.at(6));
    await act("keep", cur.at(7));
    await act("restored", cur.at(8));
    await act("confirm", cur.at(9), { verified: true });
    await act("confirm", cur.at(10));
    const html = await render(B);
    const card = html.slice(html.indexOf('aria-label="Clean-up"'), html.indexOf('id="users"'));
    expect(card).toContain("Last 12 months");
    for (const label of ["Archived unread", "Archived, not helpful", "Archived by flags", "Retired", "Restored or kept", "Old memories verified"]) {
      expect(card).toContain(label);
    }
    expect(card).not.toMatch(/expir/i);
    expect(cleanUp(html)).toEqual({ "Archived unread": 3, "Archived, not helpful": 2, "Archived by flags": 1, Retired: 1, "Restored or kept": 2, "Old memories verified": 1 });
    // Last week had a clean-up and nothing else: it is shown, not folded away as a week without data.
    expect(card).toContain(`Week of ${prev.short}: 2`);
    expect(html).toContain(`No data before ${prev.short}`);
  });

  it("says so when nothing was cleaned up", async () => {
    await people(A, B);
    expect(await render(B)).toContain("No clean-up in these weeks.");
  });
  describe("searches that found nothing", () => {
    const SEARCH = "/mcp#tools/call:bab_search";
    // After SEARCH_RESULTS_SINCE, so the recorded counts fall inside the window.
    const LATER = new Date("2026-11-03T12:00:00Z");

    async function mcpSearch(args: Record<string, unknown>) {
      vi.doMock("next/headers", () => ({
        headers: async () => new Headers({ "x-bab-actor-email": A, "x-bab-actor-name": "Ann A" }),
      }));
      const { POST } = await import("../app/mcp/route");
      const res = await POST(
        new Request("https://bab.example.com/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", host: "bab.example.com" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bab_search", arguments: args } }),
        }),
      );
      return res.json();
    }

    it("bab_search writes the result count on its own audit row, and the redacted query (cut to 120 characters) only when it found nothing", async () => {
      await people(A, B);
      await memory(B, { title: "Kafka consumer lag fix for the acme cluster" });
      await mcpSearch({ query: "kafka consumer lag" });
      const secret = "AKIA" + "ABCDEFGHIJKLMNOP";
      await mcpSearch({ query: `nothing matches qqzzyy ${secret} ${"x".repeat(200)}` });
      await mcpSearch({ query: "kafka consumer lag", offset: 5 }); // a later page: not recorded
      await mcpSearch({ query: "", houseRules: true }); // the digest: not a search
      await mcpSearch({ query: "", kind: "standard" }); // a listing with no text: not recorded
      const { getDb } = await import("../lib/db");
      const rows = getDb().prepare("SELECT details FROM audit_log WHERE path = ? ORDER BY id").all(SEARCH) as Array<{ details: string | null }>;
      expect(rows).toHaveLength(5);
      const found = JSON.parse(rows[0].details!);
      expect(found.results).toBeGreaterThan(0);
      expect(found.q).toBeUndefined(); // the text is kept only when nothing was found
      const empty = JSON.parse(rows[1].details!);
      expect(empty.results).toBe(0);
      expect(empty.q.length).toBeLessThanOrEqual(120);
      expect(empty.q).toContain("nothing matches qqzzyy");
      expect(empty.q).toContain("[redacted]");
      expect(rows[1].details).not.toContain(secret);
      // The identity source on every row stays; the later page and the digest get no count.
      expect(found.source).toBe("declared");
      expect(JSON.parse(rows[2].details!)).toEqual({ source: "declared" });
      expect(JSON.parse(rows[3].details!)).toEqual({ source: "declared" });
      expect(JSON.parse(rows[4].details!)).toEqual({ source: "declared" });
    });

    it("GET /api/learnings with a query records its result count, and keeps the identity source", async () => {
      await people(A);
      vi.doMock("next/headers", () => ({
        headers: async () => new Headers({ "x-bab-actor-email": A, "x-bab-actor-name": "Ann A" }),
        cookies: async () => ({ get: () => undefined }),
      }));
      const { GET } = await import("../app/api/learnings/route");
      const { NextRequest } = await import("next/server");
      await GET(new NextRequest("http://x/api/learnings?q=Unfindable%20Thing%20zz9"));
      const { getDb } = await import("../lib/db");
      const r = getDb().prepare("SELECT details FROM audit_log WHERE path = '/api/learnings'").get() as { details: string };
      const d = JSON.parse(r.details);
      expect(d).toMatchObject({ results: 0, q: "Unfindable Thing zz9" });
      expect(d.source).toBeDefined();
    });

    it("reports the share since recording began and groups zero-result queries case-insensitively", async () => {
      await row(A, "POST", "2026-11-02 09:00:00", { path: SEARCH }); // no count: left out
      await row(A, "POST", "2026-11-02 09:01:00", { path: SEARCH, details: { results: 3, q: "deploy" } });
      await row(A, "POST", "2026-11-02 09:02:00", { path: SEARCH, details: { results: 0, q: "Vault Path" } });
      await row(B, "GET", "2026-11-03 09:03:00", { path: "/api/learnings", details: { results: 0, q: "vault path" } });
      await row(B, "POST", "2026-11-03 09:04:00", { path: SEARCH, details: { results: 0, q: "argo sync" } });
      await row(B, "POST", "2026-11-03 09:05:00", { path: SEARCH, details: { results: 0 } }); // a listing, no text
      await row(B, "POST", "2026-11-03 09:06:00", { path: "/api/learnings", details: { results: 0, q: "a save" } }); // not a search
      const { usageReport } = await import("../lib/usage");
      const s = usageReport(LATER).searchOutcomes;
      expect(s).toMatchObject({ since: "2026-11-02", recorded: 5, zero: 4 });
      expect(s.noGoodQueries.map((q) => [q.query, q.n])).toEqual([
        ["vault path", 2],
        ["argo sync", 1],
      ]);
    });

    it("shows the queries to maintainers only, and no Found nothing tile to anyone", async () => {
      await people(A, B);
      const { getDb } = await import("../lib/db");
      const now = getDb().prepare("SELECT datetime('now') AS t").get() as { t: string };
      await row(A, "POST", now.t, { path: SEARCH, details: { results: 0, q: "secret project qqvv" } });
      await row(A, "POST", now.t, { path: SEARCH, details: { results: 2, q: "deploy" } });
      const asMember = await render(B);
      expect(asMember).not.toContain("tile-found-nothing");
      expect(asMember).not.toContain("qqvv");
      expect(asMember).not.toContain("Searches with no good match");
      (await import("../lib/db"))._resetDbForTests();
      vi.resetModules();
      const asMaint = await render(MAINT);
      expect(asMaint).toContain("Searches with no good match");
      expect(asMaint).toContain("secret project qqvv");
    });

    // After SEARCH_WEAK_SINCE, so rows carry the weak flag. Monday is 2026-11-30.
    const WEAK_LATER = new Date("2026-12-02T12:00:00Z");

    it("recordSearchOutcome stores weak as 0 or 1, keeps the query only for an empty or weak answer, and writes no flag when none is given", async () => {
      await people(A);
      const { audit } = await import("../lib/audit");
      const { getDb } = await import("../lib/db");
      const { recordSearchOutcome } = await import("../lib/request-audit");
      const ids = [1, 2, 3, 4].map(() => audit(getDb(), { id: A, name: null, email: A }, "POST", "request", SEARCH, "mcp", { path: SEARCH }));
      recordSearchOutcome(ids[0], { results: 4, query: "widget export", weak: false });
      recordSearchOutcome(ids[1], { results: 4, query: "payroll ledger widget", weak: true });
      recordSearchOutcome(ids[2], { results: 0, query: "nothing here", weak: true }); // no results: never weak
      recordSearchOutcome(ids[3], { results: 2, query: "older caller" });
      const d = ids.map((id) => JSON.parse((getDb().prepare("SELECT details FROM audit_log WHERE id = ?").get(id) as { details: string }).details));
      expect(d[0]).toEqual({ results: 4, weak: 0 });
      expect(d[1]).toEqual({ results: 4, weak: 1, q: "payroll ledger widget" });
      expect(d[2]).toEqual({ results: 0, weak: 0, q: "nothing here" });
      expect(d[3]).toEqual({ results: 2 });
    });

    it("counts weak searches since SEARCH_WEAK_SINCE and lists empty and weak queries with their latest kind", async () => {
      await row(A, "POST", "2026-11-20 09:00:00", { path: SEARCH, details: { results: 0, q: "old empty" } }); // before weak: in the list, not in the weak share
      await row(A, "POST", "2026-11-30 09:00:00", { path: SEARCH, details: { results: 5, weak: 0 } });
      await row(A, "POST", "2026-11-30 09:01:00", { path: SEARCH, details: { results: 5, weak: 1, q: "Payroll Ledger" } });
      await row(B, "GET", "2026-12-01 09:02:00", { path: "/api/learnings", details: { results: 3, weak: 1, q: "payroll ledger" } });
      await row(B, "POST", "2026-12-01 09:03:00", { path: SEARCH, details: { results: 0, weak: 0, q: "acme invoices" } });
      await row(B, "POST", "2026-12-01 09:04:00", { path: SEARCH, details: { results: 0, weak: 0, q: "old empty" } });
      await row(B, "POST", "2026-12-01 09:05:00", { path: SEARCH, details: { results: 2, weak: 1, q: "old empty" } }); // now weak
      const { usageReport, usageReportIncremental } = await import("../lib/usage");
      const s = usageReport(WEAK_LATER).searchOutcomes;
      expect(s).toMatchObject({ recorded: 7, zero: 3, weakSince: "2026-11-30", weakRecorded: 6, weak: 3, noGood: 5 });
      expect(s.noGoodQueries.map((q) => [q.query, q.n, q.kind])).toEqual([
        ["old empty", 3, "weak"],
        ["payroll ledger", 2, "weak"],
        ["acme invoices", 1, "nothing"],
      ]);
      expect(usageReportIncremental(WEAK_LATER).searchOutcomes).toEqual(s);
    });

    it("reads a kept closed week of an older shape again instead of counting its weak searches as zero", async () => {
      await row(A, "POST", "2026-11-30 09:01:00", { path: SEARCH, details: { results: 5, weak: 1, q: "payroll ledger" } });
      await row(A, "POST", "2026-12-08 09:01:00", { path: SEARCH, details: { results: 0, weak: 0, q: "acme invoices" } });
      const LATER2 = new Date("2026-12-09T12:00:00Z");
      const { usageReport, usageReportIncremental, _closedWeeksForTests, AUDIT_PART_VERSION } = await import("../lib/usage");
      const want = usageReport(LATER2).searchOutcomes;
      expect(want).toMatchObject({ weak: 1, noGood: 2 });
      expect(usageReportIncremental(LATER2).searchOutcomes).toEqual(want);
      // Age the kept week of 30 Nov to the shape before weak searches existed.
      const kept = _closedWeeksForTests()!.get("2026-11-30")!;
      expect(kept.version).toBe(AUDIT_PART_VERSION);
      const old = kept.search as unknown as Record<string, unknown>;
      for (const k of ["weakRecorded", "weak", "noGood", "weakFirst", "noGoodQueries"]) delete old[k];
      old.zeroQueries = new Map();
      _closedWeeksForTests()!.set("2026-11-30", { ...kept, version: AUDIT_PART_VERSION - 1 });
      expect(usageReportIncremental(LATER2).searchOutcomes).toEqual(want);
      expect(_closedWeeksForTests()!.get("2026-11-30")!.version).toBe(AUDIT_PART_VERSION);
    });

    it("shows maintainers each query marked nothing or weak, and the shares, as text", async () => {
      await people(A, B);
      const { getDb } = await import("../lib/db");
      const now = getDb().prepare("SELECT datetime('now') AS t").get() as { t: string };
      await row(A, "POST", now.t, { path: SEARCH, details: { results: 0, weak: 0, q: "acme invoices qqnn" } });
      await row(A, "POST", now.t, { path: SEARCH, details: { results: 4, weak: 1, q: "<b>payroll</b> ledger qqww" } });
      await row(A, "POST", now.t, { path: SEARCH, details: { results: 4, weak: 0 } });
      const asMaint = await render(MAINT);
      expect(asMaint).toContain("acme invoices qqnn");
      expect(asMaint).toContain("&lt;b&gt;payroll&lt;/b&gt; ledger qqww");
      expect(asMaint).not.toContain("<b>payroll</b>");
      expect(asMaint).toMatch(/data-kind="nothing"[^>]*>nothing, /);
      expect(asMaint).toMatch(/data-kind="weak"[^>]*>weak, /);
      expect(asMaint).toContain("33% found nothing");
      expect(asMaint).toContain("67% no good match since");
    });
  });

  describe("memories never used, time saved and weekly people", () => {
    it("counts live learnings and practices over 14 days old, saved since reads are recorded, with no read and no reaction from anyone but the author", async () => {
      await people(A, B);
      const later = new Date("2026-11-10T12:00:00Z");
      const saved = "2026-10-08 00:00:00"; // after INACTIVITY_CLOCK_START, over 14 days before `later`
      const unread = await memory(A, { createdAt: saved });
      const read = await memory(A, { createdAt: saved });
      const votedByOther = await memory(A, { createdAt: saved, kind: "practice" });
      await memory(A, { createdAt: saved, kind: "standard" }); // not a learning or practice
      await memory(A, { createdAt: "2026-11-01 00:00:00" }); // too young
      await memory(A, { createdAt: "2026-09-01 00:00:00" }); // saved before reads were recorded: not judged
      const pinned = await memory(A, { createdAt: saved });
      const { getDb } = await import("../lib/db");
      getDb().prepare("UPDATE learnings SET last_accessed_at = '2026-10-20 10:00:00' WHERE id = ?").run(read);
      getDb().prepare("UPDATE learnings SET pinned = 1 WHERE id = ?").run(pinned);
      await vote(votedByOther, B, "helpful");
      const { usageReport } = await import("../lib/usage");
      const u = usageReport(later).unused;
      expect(u).toEqual({ unused: 1, eligible: 3 });
      expect(unread).toBeTruthy();
    });

    it("counts saved effort only for reuses measured on both sides, per person and memory, floored at zero", async () => {
      const { measuredSavingsFrom } = await import("../lib/usage");
      const r = (learningId: string, voterId: string, at: string, d: [number, number] | null, u: [number, number] | null) => ({
        learningId,
        voterId,
        at,
        discoveryMs: d ? d[0] : null,
        discoveryTokens: d ? d[1] : null,
        reuseMs: u ? u[0] : null,
        reuseTokens: u ? u[1] : null,
      });
      const m = measuredSavingsFrom(
        [
          // Measured: 30 min and 100k tokens to find, 5 min and 10k to reuse.
          r("m1", "a@example.com", "2026-10-28 10:00:00", [1_800_000, 100_000], [300_000, 10_000]),
          // The same person's kudos on the same memory is the same reuse: the earliest measured one counts.
          r("m1", "A@example.com", "2026-10-28 11:00:00", [1_800_000, 100_000], [60_000, 1_000]),
          // Reuse cost more than discovery: floored at zero, still a measured reuse.
          r("m2", "b@example.com", "2026-10-28 10:00:00", [60_000, 5_000], [120_000, 9_000]),
          // No discovery measurement, and no reuse measurement.
          r("m3", "a@example.com", "2026-10-28 10:00:00", null, [60_000, 1_000]),
          r("m4", "a@example.com", "2026-10-28 10:00:00", [600_000, 1_000], null),
        ],
        "2026-10-27",
      );
      expect(m).toEqual({ since: "2026-10-27", reuses: 4, measured: 2, noDiscovery: 1, noReuse: 1, savedMs: 1_500_000, savedTokens: 90_000, perWeek: { "2026-10-26": { ms: 1_500_000, tokens: 90_000 } } });
    });

    it("reads the measured costs from the database, people's helpful and kudos reactions only", async () => {
      await people(A, B);
      const found = await memory(A);
      const unmeasured = await memory(A);
      const { getDb } = await import("../lib/db");
      const db = getDb();
      db.prepare("INSERT INTO learning_costs (learning_id, active_ms, tokens) VALUES (?, ?, ?)").run(found, 3_600_000, 200_000);
      await vote(found, B, "helpful");
      db.prepare("INSERT INTO reuse_costs (learning_id, voter_id, kind, active_ms, tokens) VALUES (?, ?, 'helpful', ?, ?)").run(found, B, 600_000, 20_000);
      await people("system");
      await vote(found, "system", "helpful");
      await vote(unmeasured, B, "confirm");
      await vote(unmeasured, B, "kudos");
      const { measuredSavings, lastWeeks } = await import("../lib/usage");
      expect(measuredSavings(lastWeeks(new Date()))).toMatchObject({ reuses: 2, measured: 1, noDiscovery: 1, noReuse: 0, savedMs: 3_000_000, savedTokens: 180_000 });
    });

    it("shows the measured tiles, with what was left out in the hover", async () => {
      await people(A, B);
      const found = await memory(A);
      const { getDb } = await import("../lib/db");
      const db = getDb();
      db.prepare("INSERT INTO learning_costs (learning_id, active_ms, tokens) VALUES (?, ?, ?)").run(found, 2 * 3_600_000, 1_250_000);
      await vote(found, B, "helpful");
      db.prepare("INSERT INTO reuse_costs (learning_id, voter_id, kind, active_ms, tokens) VALUES (?, ?, 'helpful', ?, ?)").run(found, B, 1_800_000, 50_000);
      await vote(await memory(A), B, "kudos");
      const html = await render(B);
      const since = await measuredSince();
      expect(html).toMatch(/data-testid="tile-time-saved"[^>]*>1.5 h</);
      expect(html).toMatch(/data-testid="tile-tokens-saved"[^>]*>1.2M</);
      expect(html).toMatch(new RegExp(`data-testid="tile-time-saved-note"[^>]*>1 measured reuse since ${since}<`));
      expect(html).toMatch(new RegExp(`data-testid="tile-tokens-saved-note"[^>]*>1,200,000 tokens since ${since}<`));
      expect(html).toContain(`Counted: 1 of 2 reuses since ${since}`);
      expect(html).toContain("1 reuse of memories saved without a measured cost");
      expect(html).not.toContain("Measuring since");
    });

    it("shows the second row of tiles and the weekly active people card", async () => {
      await people(A, B);
      const prev = await (async () => {
        const { weekStart } = await import("../lib/usage");
        const d = new Date(`${weekStart(new Date())}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() - 7);
        return d.toISOString().slice(0, 10);
      })();
      await row(A, "GET", `${prev} 00:00:01`, { path: "/memory" });
      const { getDb } = await import("../lib/db");
      const now = (getDb().prepare("SELECT datetime('now') AS t").get() as { t: string }).t;
      await row(A, "GET", now, { path: "/memory" });
      // 4 searches, each followed by a helpful reaction: 100% helped. Nothing measured yet.
      for (let i = 0; i < 4; i++) {
        await row(A, "POST", `${prev} 0${i}:00:00`, { path: "/mcp#tools/call:bab_search" });
        await row(A, "helpful", `${prev} 0${i}:05:00`, { entity: "learning" });
      }
      for (const sec of [1, 2]) await row(A, "create", `${prev} 09:00:0${sec}`, { entity: "learning" });
      const html = await render(B);
      const since = await measuredSince();
      expect(html).toMatch(new RegExp(`data-testid="tile-time-saved"[^>]*>Measuring since ${since}<`));
      expect(html).toMatch(new RegExp(`data-testid="tile-tokens-saved"[^>]*>Measuring since ${since}<`));
      expect(html).toMatch(/data-testid="tile-time-saved-note"[^>]*>No reuse measured on both sides yet</);
      expect(html).toMatch(/data-testid="tile-search-helped"[^>]*>100%</);
      expect(html).toMatch(/data-testid="tile-helped-note"[^>]*>4 of 4, last 12 months</);
      expect(html).toContain("docs/savings.md");
      // The old estimate is gone.
      expect(html).not.toContain("Time saved (estimate)");
      expect(html).not.toContain("An estimate, not a measurement");
      // Outcomes first, then activity, in the owner's order.
      const order = ["tile-time-saved", "tile-tokens-saved", "tile-search-helped", "tile-enrolled", "tile-saved", "tile-searches", "tile-helpful", "tile-active-week"];
      const at = order.map((id) => html.indexOf(`data-testid="${id}"`));
      expect(at.every((x) => x > 0)).toBe(true);
      expect(at).toEqual([...at].sort((x, y) => x - y));
      // Never used moved to the Upkeep row.
      expect(html.indexOf('data-testid="tile-never-used"')).toBeGreaterThan(html.indexOf('id="upkeep-h"'));
      // A (also active last week), B and the viewer's own page view.
      expect(html).toMatch(/data-testid="tile-active-week"[^>]*>3</);
      expect(html).toMatch(/data-testid="tile-active-week-note"[^>]*>1 returning, 2 new</);
      // People enrolled: everyone in the Users directory, all time.
      const enrolled = (getDb().prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
      expect(enrolled).toBeGreaterThanOrEqual(2);
      expect(html).toMatch(new RegExp(`data-testid="tile-enrolled"[^>]*>${enrolled}<`));
      expect(html).toMatch(/data-testid="tile-enrolled-note"[^>]*>All time</);
      expect(html).not.toContain("tile-found-nothing");
      expect(html).toContain("Weekly active people");
      const { short } = await weekOf(0);
      expect(tipOf(html, "chart-people", short)).toEqual({ Returning: "1", New: "2", All: "3" });
      expect(html).not.toMatch(/NaN|Infinity|-\d+(\.\d)? h</);
    });

    it("labels weak standing as few or no reactions, and explains no team tag", async () => {
      await people(A);
      await memory(A, { tags: [] });
      const html = await render(A);
      expect(html).toContain("Low so far");
      expect(html).not.toMatch(/<span>Weak<\/span>/);
      expect(html).toContain("Authors can add one to their memories.");
    });
  });
});
