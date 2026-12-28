import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * BAB Tasks store (lib/tasks.ts): validation, upsert, question lifecycle, the work
 * log, opt-in, retention, the SQLite store, the v2 snapshot import and migration v54. Each test
 * gets its own DATA_DIR and a fresh database.
 */

let dataDir: string;
const OWNER = "owner.one@example.com";
const OTHER = "other.two@example.com";
const ORIGIN = "https://bab.example.com";
const NOW = Date.parse("2026-03-02T10:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Cc = typeof import("../lib/tasks");
let cc: Cc;

const device = (id: string, deviceId = "dev-1") => ({ id, email: id, name: "Some One", source: "device" as const, deviceId });
const ME = device(OWNER);

function record(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    id: "billing-export",
    title: "Billing export",
    area: "finance",
    state: "active",
    tasks: [
      { id: "design", text: "Design it", status: "done" },
      { id: "build", text: "Build it", status: "in_progress" },
    ],
    questions: [{ id: "q-scope", text: "Which months?", options: ["Last 3", "All"] }],
    links: [{ label: "PR", url: "https://git.example.com/acme/x/pull/1" }],
    source: { machine: "laptop-1", session: "s-1" },
    ...extra,
  };
}

function run(args: Record<string, unknown>, actor: Parameters<Cc["runTasks"]>[0] = ME) {
  return cc.runTasks(actor, args, "mcp", ORIGIN) as Record<string, unknown>;
}

function publish(extra: Record<string, unknown> = {}, actor?: Parameters<Cc["runTasks"]>[0]) {
  return run({ action: "publish", ...record(extra) }, actor);
}

function refusal(fn: () => unknown): { status: number; message: string; current?: unknown } {
  try {
    fn();
  } catch (err) {
    const e = err as { status?: number; message: string; current?: unknown };
    return { status: e.status ?? 0, message: e.message, current: e.current };
  }
  throw new Error("expected a refusal");
}

beforeEach(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-cc-test-"));
  process.env.DATA_DIR = dataDir;
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  cc = await import("../lib/tasks");
  cc._resetTasksForTests();
  (await import("../lib/rate-limit")).resetForTests();
  const { upsertUser } = await import("../lib/users");
  upsertUser({ id: OWNER, email: OWNER, name: "Owner One", roles: [] });
  upsertUser({ id: OTHER, email: OTHER, name: "Other Two", roles: [] });
});

afterEach(async () => {
  vi.useRealTimers();
  cc._resetTasksForTests();
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_TASKS;
  delete process.env.BAB_REPLICAS;
  delete process.env.BAB_TASKS_LOG_DAYS;
  (await import("../lib/config"))._resetConfigForTests();
  vi.resetModules();
});

const auditRows = async (action: string) => {
  const { getDb } = await import("../lib/db");
  return getDb().prepare("SELECT actor_id, entity_id, details FROM audit_log WHERE action = ?").all(action) as { actor_id: string; entity_id: string; details: string }[];
};

describe("publish", () => {
  it("is an upsert: a replay changes nothing, a change is the same record with seq 2", async () => {
    expect(publish()).toMatchObject({ id: "billing-export", seq: 1 });
    expect(publish()).toMatchObject({ id: "billing-export", seq: 1, unchanged: true });
    expect(await auditRows("cc_publish")).toHaveLength(1);
    expect(publish({ title: "Billing export v2" })).toMatchObject({ id: "billing-export", seq: 2 });
    const list = run({ action: "list" });
    expect(list.initiatives).toHaveLength(1);
    expect((list.initiatives as { seq: number; openQuestions: number }[])[0]).toMatchObject({ seq: 2, openQuestions: 1 });
  });

  it("keeps askedAt while a question id stays, clears a missing one, and drops cleared ones after 7 days", () => {
    const first = publish();
    const askedAt = (first.questions as { askedAt: string }[])[0].askedAt;
    vi.setSystemTime(NOW + HOUR);
    const second = publish();
    expect((second.questions as { askedAt: string }[])[0].askedAt).toBe(askedAt);
    vi.setSystemTime(NOW + 2 * HOUR);
    const third = publish({ questions: [] });
    expect(third.questions).toEqual([{ id: "q-scope", askedAt, clearedAt: new Date(NOW + 2 * HOUR).toISOString() }]);
    vi.setSystemTime(NOW + 2 * HOUR + 7 * DAY);
    expect(publish({ questions: [] }).questions).toEqual([]);
  });

  it("refuses a sixth open question", () => {
    const qs = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, text: "Why?" }));
    expect(refusal(() => publish({ questions: qs }))).toMatchObject({ status: 400, message: "questions: at most 5 open; leave an answered one out to clear it" });
  });

  it("refuses a record over 32 KB with 413 and stores nothing", () => {
    const tasks = Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, text: "x".repeat(120), status: "pending" }));
    const links = Array.from({ length: 20 }, (_, i) => ({ label: "z".repeat(60), url: "https://example.com/" + "p".repeat(470) + i }));
    const questions = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, text: "w".repeat(500), options: ["o".repeat(60), "o".repeat(60), "o".repeat(60), "o".repeat(60)] }));
    // Twenty cleared questions are kept for a week and count towards the record.
    for (let round = 0; round < 5; round++) {
      publish({ id: "big", questions: Array.from({ length: 5 }, (_, i) => ({ id: `old${round}-${i}`, text: "v".repeat(500) })) });
    }
    const logged = cc.ccLogOf(OWNER).length;
    const r = refusal(() => publish({ id: "big", tasks, links, questions, worked: "tried a big one" }));
    expect(r.status).toBe(413);
    expect(r.message).toMatch(/at most 32 KB per initiative.*keeps 20 cleared questions for 7 days/);
    expect(cc.ccGet(OWNER, "big").tasks).toHaveLength(2);
    expect(cc.ccLogOf(OWNER)).toHaveLength(logged);
  });

  it("refuses an unknown field and names it with the allowed list", () => {
    const r = refusal(() => publish({ owner: OTHER }));
    expect(r.status).toBe(400);
    expect(r.message).toMatch(/^unknown field 'owner'; allowed: v, id, title/);
    expect(refusal(() => publish({ tasks: [{ id: "a", text: "b", status: "done", extra: 1 }] })).message).toMatch(/unknown field 'tasks\[0\]\.extra'; allowed: id, text, status/);
  });

  it("refuses comments and names worked as the fix", () => {
    expect(refusal(() => publish({ comments: [{ id: "c1", text: "hi" }] })).message).toMatch(/^comments is gone: send "worked"/);
  });

  it("requires v: 1", () => {
    const { v: _v, ...noV } = record();
    void _v;
    expect(refusal(() => run({ action: "publish", ...noV })).message).toBe('v is required: add "v": 1 to the record');
    expect(refusal(() => publish({ v: 2 })).message).toMatch(/v must be 1/);
  });

  it("names the field and the fix for bad values, and truncates nothing", () => {
    expect(refusal(() => publish({ tasks: [{ id: "a", text: "b", status: "doing" }] })).message).toBe("tasks[0].status must be pending, in_progress or done");
    expect(refusal(() => publish({ links: [{ label: "x", url: "http://example.com" }] })).message).toBe("links[0].url must start with https://");
    expect(refusal(() => publish({ links: [{ label: "x", url: "javascript:alert(1)" }] })).status).toBe(400);
    expect(refusal(() => publish({ links: [{ label: "x", url: "data:text/html,hi" }] })).status).toBe(400);
    expect(refusal(() => publish({ title: "t".repeat(121) })).message).toMatch(/title is 121 characters; at most 120/);
    expect(refusal(() => publish({ id: "Bad Id" })).message).toMatch(/^id must be a slug/);
    expect(refusal(() => publish({ deadline: "2026-02-30" })).message).toMatch(/deadline must be a date/);
    expect(refusal(() => publish({ key: "not a key" })).message).toMatch(/key must be a ticket key/);
    expect(refusal(() => publish({ cadence: "daily" })).message).toMatch(/cadence is for kind "recurring" only/);
    expect(refusal(() => publish({ kind: "recurring", tasks: [{ id: "a", text: "b", status: "done" }] })).message).toMatch(/has no tasks/);
    expect(refusal(() => publish({ tasks: [{ id: "a", text: "b", status: "done" }, { id: "a", text: "c", status: "done" }] })).message).toMatch(/used twice/);
    expect(refusal(() => publish({ priority: "soon" })).message).toBe("priority must be urgent, high, low or paused");
    expect(refusal(() => publish({ expectSeq: -1 })).message).toMatch(/expectSeq must be a whole number/);
    expect(refusal(() => publish({ worked: "w".repeat(301) })).message).toMatch(/worked is 301 characters; at most 300/);
    expect(refusal(() => publish({ tasks: [{ id: "a", text: "t".repeat(161), status: "done" }] })).message).toMatch(/tasks\[0\]\.text is 161 characters; at most 160/);
    expect(refusal(() => publish({ questions: [{ id: "q", text: "q".repeat(701) }] })).message).toMatch(/questions\[0\]\.text is 701 characters; at most 700/);
    expect(refusal(() => publish({ worked: "line one\nline two" })).message).toMatch(/worked must be one line/);
    expect(refusal(() => publish({ worked: "line one\u2028line two" })).message).toMatch(/worked must be one line/);
    expect(refusal(() => publish({ worked: "bell\u0007" })).message).toMatch(/worked must be one line/);
    expect(refusal(() => publish({ id: "export" })).message).toBe("id 'export' is reserved; pick another id");
    expect(refusal(() => publish({ worked: "x", size: "huge" })).message).toBe("size must be small, medium or large");
    expect(refusal(() => publish({ size: "small" })).message).toMatch(/size goes with worked/);
  });

  it("accepts a deprecated source.link of any shape and never stores it", () => {
    const withLink = (link: unknown) => {
      publish({ source: { machine: "laptop-1", session: "s-1", link } });
      return cc.ccGet(OWNER, record().id as string);
    };
    const ignored = [
      "claude://claude.ai/epitaxy/session_01AbCdEf",
      "https://claude.ai/code/session_01x-y_z.1",
      "t3://thread/abc-123?env=1",
      "javascript:alert(1)",
      "https://claude.ai/ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
      "https://claude.ai/" + "a".repeat(400),
      "",
      null,
      42,
      { url: "https://claude.ai" },
    ];
    for (const link of ignored) expect(withLink(link).source, String(link)).toEqual({ machine: "laptop-1", session: "s-1" });
  });

  it("never returns a source.link an older release stored", async () => {
    publish({ source: { machine: "laptop-1", session: "s-1" } });
    const { getDb } = await import("../lib/db");
    getDb().prepare("UPDATE tasks_initiatives SET record = json_set(record, '$.source.link', ?) WHERE owner_id = ? AND id = ?").run("claude://claude.ai/epitaxy/s-1", OWNER, "billing-export");
    expect(cc.ccGet(OWNER, "billing-export").source).toEqual({ machine: "laptop-1", session: "s-1" });
  });

  it("expectSeq mismatch is 409 with the current record, and logs nothing", () => {
    publish();
    const before = cc.ccLogOf(OWNER).length;
    const r = refusal(() => publish({ expectSeq: 0, title: "Someone else's change", worked: "my change" }));
    expect(r.status).toBe(409);
    expect(r.current).toMatchObject({ id: "billing-export", seq: 1, title: "Billing export" });
    expect(r.message).toMatch(/expectSeq 1/);
    expect(cc.ccLogOf(OWNER)).toHaveLength(before);
    expect(publish({ expectSeq: 1, title: "Changed" })).toMatchObject({ seq: 2 });
    expect(refusal(() => publish({ expectSeq: 1, title: "Stale" })).status).toBe(409);
  });

  it("a retried publish with the expectSeq the first try moved past is a no-op, not a 409", async () => {
    expect(publish({ expectSeq: 0, worked: "started it" })).toMatchObject({ seq: 1 });
    // The answer was lost; the agent sends the very same request again.
    expect(publish({ expectSeq: 0, worked: "started it" })).toMatchObject({ seq: 1, unchanged: true });
    expect(publish({ expectSeq: 1, title: "Changed" })).toMatchObject({ seq: 2 });
    expect(publish({ expectSeq: 1, title: "Changed" })).toMatchObject({ seq: 2, unchanged: true });
    expect(await auditRows("cc_publish")).toHaveLength(2);
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "worked")).toHaveLength(1);
  });

  it("refuses a token in worked and names the field and the kind", () => {
    const token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    const r = refusal(() => publish({ worked: `used ${token}` }));
    expect(r.status).toBe(400);
    expect(r.message).toMatch(/^worked holds .+, and BAB Tasks never keeps confidential data/);
    expect(cc.ccLogOf(OWNER)).toEqual([]);
  });

  it("owns every timestamp: tasks get started and finished times, health gets receivedAt", () => {
    publish();
    const got = cc.ccGet(OWNER, "billing-export");
    expect(got.tasks[0]).toMatchObject({ startedAt: new Date(NOW).toISOString(), finishedAt: new Date(NOW).toISOString() });
    expect(got.tasks[1]).toMatchObject({ startedAt: new Date(NOW).toISOString(), finishedAt: null });
    expect(got.progress).toBe(50);
    expect(got.publishedBy).toBe("device:dev-1");
    expect(JSON.stringify(got)).not.toMatch(/secret/i);
  });

  it("caps a person at CC_MAX_INITIATIVES initiatives", () => {
    for (let i = 0; i < cc.CC_MAX_INITIATIVES; i++) cc.ccPublish(ME, OWNER, record({ id: `i${i}`, questions: [] }), "mcp");
    expect(refusal(() => cc.ccPublish(ME, OWNER, record({ id: "one-more" }), "mcp")).message).toMatch(new RegExp(`${cc.CC_MAX_INITIATIVES} initiatives`));
  });
});

describe("patch", () => {
  const patch = (extra: Record<string, unknown>, actor?: Parameters<Cc["runTasks"]>[0]) => run({ action: "patch", id: "billing-export", ...extra }, actor);

  it("merges scalars: a field left out stays, null clears, and the answer carries the new seq", () => {
    publish({ priority: "high", deadline: "2026-04-01" });
    expect(patch({ title: "Billing export v2", deadline: null })).toMatchObject({ id: "billing-export", seq: 2 });
    const got = cc.ccGet(OWNER, "billing-export");
    expect(got).toMatchObject({ title: "Billing export v2", deadline: null, priority: "high", area: "finance", state: "active" });
    expect(got.tasks.map((t) => t.id)).toEqual(["design", "build"]);
    expect(got.links).toHaveLength(1);
    expect(got.source).toMatchObject({ machine: "laptop-1", session: "s-1" });
  });

  it("adds, updates and removes tasks, questions and links by key, and leaves the others untouched", () => {
    publish({ links: [{ label: "PR", url: "https://git.example.com/acme/x/pull/1" }, { label: "Docs", url: "https://example.com/docs" }] });
    const before = cc.ccGet(OWNER, "billing-export");
    vi.setSystemTime(NOW + HOUR);
    patch({
      tasks: [{ id: "build", status: "done" }, { id: "ship", text: "Ship it", status: "pending" }],
      questions: [{ id: "q-scope", remove: true }, { id: "q-format", text: "CSV or JSON?" }],
      links: [{ url: "https://example.com/docs", remove: true }, { url: "https://git.example.com/acme/x/pull/1", label: "Pull request" }],
    });
    const got = cc.ccGet(OWNER, "billing-export");
    expect(got.tasks.map((t) => [t.id, t.status, t.text])).toEqual([
      ["design", "done", "Design it"],
      ["build", "done", "Build it"],
      ["ship", "pending", "Ship it"],
    ]);
    // The untouched task keeps its times; the finished one gets a finish time now.
    expect(got.tasks[0]).toEqual(before.tasks[0]);
    expect(got.tasks[1]).toMatchObject({ startedAt: before.tasks[1].startedAt, finishedAt: new Date(NOW + HOUR).toISOString() });
    expect(got.questions.find((q) => q.id === "q-scope")?.clearedAt).toBe(new Date(NOW + HOUR).toISOString());
    expect(got.questions.find((q) => q.id === "q-format")).toMatchObject({ clearedAt: null, options: [] });
    expect(got.links).toEqual([{ label: "Pull request", url: "https://git.example.com/acme/x/pull/1" }]);
    const kinds = cc.ccLogOf(OWNER).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["task_done", "question_cleared", "question_asked"]));
  });

  it("opens a done card again when it adds a step or a question, and only then", () => {
    const done = [{ id: "design", text: "Design it", status: "done" }];
    const close = (extra: Record<string, unknown> = {}) => publish({ state: "done", tasks: done, questions: [], ...extra });
    const after = (change: Record<string, unknown>) => {
      patch(change);
      return cc.ccGet(OWNER, "billing-export").state;
    };
    close();
    expect(after({ worked: "Read it again" })).toBe("done");
    expect(after({ tasks: [{ id: "build", text: "Build it", status: "done" }], links: [] })).toBe("done");
    expect(after({ tasks: [{ id: "build", status: "in_progress" }] })).toBe("active");
    close();
    expect(after({ questions: [{ id: "q-format", text: "CSV or JSON?" }] })).toBe("active");
    expect(cc.ccView(OWNER).needsYou.map((n) => n.question.id)).toEqual(["q-format"]);
    // Closing cleared that question. The same one again stays cleared, so it asks nothing.
    close();
    expect(after({ questions: [{ id: "q-format", text: "CSV or JSON?" }] })).toBe("done");
    // The patch says so itself, and work that was already open when the card was closed is not new.
    expect(after({ state: "done", tasks: [{ id: "later", text: "Drop the flag", status: "pending" }] })).toBe("done");
    expect(after({ tasks: [{ id: "later", text: "Drop the old flag" }] })).toBe("done");
    expect(after({ tasks: [{ id: "later", status: "in_progress" }] })).toBe("active");
    // A question left open at close asks nothing, until it is reworded.
    close({ questions: [{ id: "q-day", text: "Ship on Friday?" }] });
    expect(after({ questions: [{ id: "q-day", options: ["Yes", "No"] }] })).toBe("done");
    expect(after({ questions: [{ id: "q-day", text: "Ship on Monday?" }] })).toBe("active");
    expect(cc.ccView(OWNER).needsYou.map((n) => n.question.text)).toEqual(["Ship on Monday?"]);
  });

  it("keeps health on a recurring record unless the patch sends it", () => {
    const health = { level: "green", reason: "", checkedAt: "2026-03-02T09:00:00Z" };
    publish({ id: "billing-export", kind: "recurring", cadence: "daily", tasks: [], health });
    patch({ title: "Nightly billing" });
    expect(cc.ccGet(OWNER, "billing-export").health).toMatchObject({ level: "green" });
    patch({ health: null });
    expect(cc.ccGet(OWNER, "billing-export").health).toBeNull();
  });

  it("rejects a stale expectSeq with 409 and the current record, and accepts the current one", () => {
    publish();
    patch({ title: "Changed by another session" });
    const r = refusal(() => patch({ expectSeq: 1, title: "Mine" }));
    expect(r.status).toBe(409);
    expect(r.current).toMatchObject({ seq: 2, title: "Changed by another session" });
    expect(patch({ expectSeq: 2, title: "Mine" })).toMatchObject({ seq: 3 });
  });

  it("two sessions patching different items both land, without expectSeq", () => {
    publish();
    patch({ tasks: [{ id: "a", text: "From session A", status: "pending" }], source: { session: "s-a" } });
    patch({ tasks: [{ id: "b", text: "From session B", status: "pending" }], source: { session: "s-b" } });
    const got = cc.ccGet(OWNER, "billing-export");
    expect(got.tasks.map((t) => t.id)).toEqual(["design", "build", "a", "b"]);
    expect(got.writers.map((w) => w.session)).toEqual(["s-1", "s-a", "s-b"]);
  });

  it("does not count the kept source as a writer", () => {
    publish();
    patch({ title: "No source sent" });
    patch({ title: "Only a link sent", source: { link: "https://example.com/session/2" } });
    expect(cc.ccGet(OWNER, "billing-export").writers.map((w) => w.session)).toEqual(["s-1"]);
  });

  it("merges source field by field, and null clears it", () => {
    publish({ source: { machine: "laptop-1", session: "s-1" } });
    patch({ source: { session: "s-2" } });
    expect(cc.ccGet(OWNER, "billing-export").source).toEqual({ machine: "laptop-1", session: "s-2" });
    patch({ source: null });
    expect(cc.ccGet(OWNER, "billing-export").source).toBeNull();
  });

  it("refuses null for a field that cannot be empty", () => {
    publish();
    for (const field of ["state", "kind", "title", "v"]) {
      expect(refusal(() => patch({ [field]: null }))).toMatchObject({ status: 400, message: `${field} cannot be null on patch; leave it out to keep it, or send a new value` });
    }
    expect(cc.ccGet(OWNER, "billing-export")).toMatchObject({ seq: 1, state: "active", kind: "project" });
  });

  it("is audited as cc_patch, not cc_publish", async () => {
    publish();
    patch({ title: "Patched" });
    patch({ title: "Patched", worked: "Logged on an unchanged record" });
    expect(await auditRows("cc_publish")).toHaveLength(1);
    expect(await auditRows("cc_patch")).toHaveLength(2);
  });

  it("rejects an unknown id with 404 and never creates a record", () => {
    const r = refusal(() => run({ action: "patch", id: "nothing-here", title: "New" }));
    expect(r.status).toBe(404);
    expect(r.message).toMatch(/publish the whole record first/);
    expect(run({ action: "list" }).initiatives).toEqual([]);
  });

  it("refuses bad changes and names the field", () => {
    publish();
    expect(refusal(() => patch({ tasks: { id: "x" } })).message).toMatch(/^tasks must be an array of changes/);
    expect(refusal(() => patch({ tasks: [{ text: "No id", status: "pending" }] })).message).toMatch(/^tasks\[0\]\.id is required/);
    expect(refusal(() => patch({ tasks: [{ id: "build", remove: false }] })).message).toMatch(/remove must be true/);
    expect(refusal(() => patch({ tasks: [{ id: "build", status: "done", remove: true }] })).message).toMatch(/send only id and remove: true/);
    expect(refusal(() => patch({ tasks: [{ id: "x", text: "New" }] })).message).toMatch(/^tasks\[2\]\.status must be/);
    expect(refusal(() => patch({ tasks: [{ id: "build", status: "done" }, { id: "build", status: "pending" }] })).message).toMatch(/sent twice/);
    expect(refusal(() => patch({ tasks: [{ id: "build", owner: "someone" }] })).message).toMatch(/unknown field 'tasks\[0\]\.owner'/);
    expect(refusal(() => patch({ comments: [] })).message).toMatch(/comments is gone/);
    expect(cc.ccGet(OWNER, "billing-export").seq).toBe(1);
  });

  it("refuses confidential text in a patched field like a publish, and stores nothing", () => {
    publish();
    const token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    expect(refusal(() => patch({ tasks: [{ id: "build", text: `use ${token}` }] })).message).toMatch(/^tasks\[1\]\.text holds .+, and BAB Tasks never keeps confidential data/);
    expect(refusal(() => patch({ worked: `used ${token}` })).message).toMatch(/^worked holds/);
    expect(cc.ccGet(OWNER, "billing-export").seq).toBe(1);
  });

  it("respects the limits on the merged record", () => {
    publish({ questions: Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, text: "Why?" })) });
    expect(refusal(() => patch({ questions: [{ id: "q-six", text: "One more?" }] })).message).toBe(
      'questions: at most 5 open; this patch makes 6. Clear an answered one in the same patch: { "id": "<id>", "remove": true }. Open longest: q0, q1, q2',
    );
    expect(patch({ questions: [{ id: "q0", remove: true }, { id: "q-six", text: "One more?" }] })).toMatchObject({ seq: 2 });
    const tasks = Array.from({ length: 49 }, (_, i) => ({ id: `t${i}`, text: "x", status: "pending" }));
    expect(refusal(() => patch({ tasks })).message).toBe(
      'tasks: at most 50 tasks; this patch makes 51. Drop 1 or more in the same patch, each as { "id": "<id>", "remove": true }. Finished longest ago, and kept in the log: design',
    );
    const big = Array.from({ length: 18 }, (_, i) => ({ label: "z".repeat(60), url: "https://example.com/" + "p".repeat(470) + i }));
    patch({ links: big });
    expect(cc.ccGet(OWNER, "billing-export").links).toHaveLength(19);
    expect(refusal(() => patch({ links: [{ label: "a", url: "https://example.com/a" }, { label: "b", url: "https://example.com/b" }] })).message).toMatch(
      /^links: at most 20 links; this patch makes 21\. Drop 1 or more in the same patch, each as \{ "url": "<url>", "remove": true \}\. Oldest first: https:\/\/git\.example\.com\/acme\/x\/pull\/1, /,
    );
  });

  it("names the tasks finished longest ago on a full card, never one the patch itself sends", () => {
    const ids = Array.from({ length: 50 }, (_, i) => `t${i}`);
    publish({ tasks: ids.map((id) => ({ id, text: "x", status: "pending" })) });
    for (const [i, id] of ["t7", "t3", "t9"].entries()) {
      vi.setSystemTime(NOW + (i + 1) * HOUR);
      patch({ tasks: [{ id, status: "done" }] });
    }
    const added = [{ id: "new-one", text: "Next", status: "pending" }];
    expect(refusal(() => patch({ tasks: added })).message).toMatch(/kept in the log: t7, t3, t9$/);
    expect(refusal(() => patch({ tasks: [...added, { id: "t7", text: "Again" }] })).message).toMatch(/kept in the log: t3, t9$/);
    expect(patch({ tasks: [...added, { id: "t7", remove: true }] })).toMatchObject({ id: "billing-export" });
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "task_done")).toHaveLength(3);
  });

  it("what a full card's refusal says to do works in one more call", () => {
    publish({ tasks: Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, text: "x", status: "done" })), links: [] });
    const added = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, text: "Next", status: "pending" }));
    const { message } = refusal(() => patch({ tasks: added }));
    expect(message).toContain("Drop 30 or more in the same patch");
    const named = message.split("kept in the log: ")[1].split(", ").slice(0, 30);
    patch({ tasks: [...added, ...named.map((id) => ({ id, remove: true }))] });
    expect(cc.ccGet(OWNER, "billing-export").tasks).toHaveLength(50);

    // A URL listed twice is named once, and one removal drops both.
    const link = (n: number) => ({ label: `l${n}`, url: `https://example.com/${n}` });
    publish({ links: [link(0), link(0), ...Array.from({ length: 18 }, (_, i) => link(i + 1))] });
    const more = [link(100), link(101)];
    const refused = refusal(() => patch({ links: more })).message;
    expect(refused).toMatch(/Oldest first: https:\/\/example\.com\/0, https:\/\/example\.com\/1, https:\/\/example\.com\/2, https:\/\/example\.com\/3$/);
    patch({ links: [...more, ...[0, 1].map((n) => ({ url: link(n).url, remove: true }))] });
    expect(cc.ccGet(OWNER, "billing-export").links).toHaveLength(19);
  });

  it("a replayed patch is unchanged, and logs its worked line once", () => {
    publish();
    expect(patch({ tasks: [{ id: "build", status: "done" }], worked: "Built it" })).toMatchObject({ seq: 2 });
    expect(patch({ tasks: [{ id: "build", status: "done" }], worked: "Built it" })).toMatchObject({ seq: 2, unchanged: true });
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "worked")).toHaveLength(1);
  });

  it("reads JSON text and record on the MCP path", () => {
    publish();
    const out = cc.runTasksMcp(ME, { action: "patch", id: "billing-export", record: { tasks: JSON.stringify([{ id: "build", status: "done" }]), expectSeq: "1" } }, ORIGIN) as { seq: number };
    expect(out.seq).toBe(2);
    expect(cc.ccGet(OWNER, "billing-export").tasks[1].status).toBe("done");
  });
});

/** Calls refused over and over in real use although their meaning was plain. */
describe("plain words on the MCP path", () => {
  const mcp = (args: Record<string, unknown>) => cc.runTasksMcp(ME, args, ORIGIN) as Record<string, unknown>;
  const patch = (changes: Record<string, unknown>) => run({ action: "patch", id: "billing-export", ...changes });
  const stored = () => cc.ccGet(OWNER, "billing-export");

  it("reads an id sent only inside record, and a publish without v", () => {
    const { v: _v, ...rec } = record();
    expect(mcp({ action: "publish", record: rec })).toMatchObject({ id: "billing-export", seq: 1 });
    expect(mcp({ action: "patch", record: { id: "billing-export", title: "Billing export 2" } })).toMatchObject({ seq: 2 });
    expect(mcp({ action: "list", record: { id: "billing-export" } })).toMatchObject({ title: "Billing export 2" });
    expect(mcp({ action: "get", id: "billing-export" })).toMatchObject({ seq: 2 });
    expect(refusal(() => mcp({ action: "publish", record: { title: "No id" } })).message).toMatch(/^id must be a slug/);
    expect(refusal(() => mcp({ action: "publish", id: "x", record: { v: 2, title: "Later" } })).message).toMatch(/^v must be 1/);
  });

  it("reads title for a task's text, state for its status, and the words other task lists use", () => {
    const tasks = [
      { id: "a", title: "One", status: "todo" },
      { id: "b", text: "Two", state: "doing" },
      { id: "c", text: "Three", status: "completed" },
      { id: "d", text: "Four", status: "open" },
      { id: "e", text: "Five", status: "active" },
    ];
    mcp({ action: "publish", id: "billing-export", record: { ...record(), tasks } });
    expect(stored().tasks.map((t) => [t.text, t.status])).toEqual([
      ["One", "pending"],
      ["Two", "in_progress"],
      ["Three", "done"],
      ["Four", "pending"],
      ["Five", "in_progress"],
    ]);
    mcp({ action: "patch", id: "billing-export", record: { tasks: [{ id: "a", state: "completed" }] } });
    expect(stored().tasks[0]).toMatchObject({ text: "One", status: "done" });
  });

  it("still refuses what could mean two things, by name", () => {
    publish();
    const patched = (rec: Record<string, unknown>) => refusal(() => mcp({ action: "patch", id: "billing-export", record: rec })).message;
    expect(patched({ tasks: [{ id: "build", status: "blocked" }] })).toMatch(/^tasks\[1\]\.status must be/);
    expect(patched({ tasks: [{ id: "build", title: "A", text: "B" }] })).toMatch(/unknown field 'tasks\[0\]\.title'/);
    expect(patched({ status: "waiting" })).toMatch(/unknown field 'status'/);
    expect(patched({ status: "done", state: "active" })).toMatch(/unknown field 'status'/);
    expect(patched({ tasks: [{ id: "build", status: "done", remove: true }] })).toMatch(/send only id and remove: true/);
    expect(patched({ mood: "glad" })).toMatch(/unknown field 'mood'/);
    expect(stored().seq).toBe(1);
  });

  it("reads an initiative's status as its state", () => {
    publish();
    mcp({ action: "patch", id: "billing-export", record: { status: "done" } });
    expect(stored().state).toBe("done");
    mcp({ action: "patch", id: "billing-export", status: "in_progress" });
    expect(stored().state).toBe("active");
  });

  it("takes the items of a list answer back: the server's own times go, a cleared question stays cleared", () => {
    publish({ questions: [{ id: "q-scope", text: "Which months?" }, { id: "q-old", text: "Answered?" }] });
    vi.setSystemTime(NOW + HOUR);
    patch({ questions: [{ id: "q-old", remove: true }], tasks: [{ id: "build", status: "done" }] });
    const answer = mcp({ action: "list", id: "billing-export" });
    const { tasks, questions } = answer;
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(mcp({ action: "publish", id: "billing-export", record: { ...record(), tasks, questions } })).toMatchObject({ seq: 2, unchanged: true });
    // The same back as a patch: nothing is asked again either.
    mcp({ action: "patch", id: "billing-export", record: { tasks, questions } });
    expect(stored()).toMatchObject({ seq: 2, questions: [{ id: "q-scope", clearedAt: null }, { id: "q-old", clearedAt: new Date(NOW + HOUR).toISOString() }] });
    expect(stored().tasks[1].finishedAt).toBe(new Date(NOW + HOUR).toISOString());
    // The whole answer may be older than another session's work, and a sent progress would not be kept: refused by name.
    expect(refusal(() => mcp({ action: "publish", id: "billing-export", record: answer })).message).toMatch(/^unknown field '(clearedQuestionIds|updatedAt|seq)'/);
    expect(refusal(() => mcp({ action: "patch", id: "billing-export", record: { progress: 80 } })).message).toMatch(/^unknown field 'progress'/);
    expect(stored().seq).toBe(2);
  });

  it("refuses an empty item instead of reading it as an empty list, which would clear the card", () => {
    publish();
    const empty = { tasks: [null], questions: [null], links: [null] };
    for (const [field, value] of Object.entries(empty)) {
      expect(refusal(() => mcp({ action: "publish", id: "billing-export", record: { ...record(), [field]: value } })).message).toMatch(new RegExp(`^${field}\\[0\\] must be an object`));
      expect(refusal(() => mcp({ action: "patch", id: "billing-export", record: { [field]: value } })).message).toMatch(new RegExp(`^${field}\\[0\\] must be an object`));
    }
    expect(stored()).toMatchObject({ seq: 1, tasks: [{ id: "design" }, { id: "build" }], questions: [{ id: "q-scope", clearedAt: null }] });
    expect(stored().links).toHaveLength(1);
  });

  it("an id inside record counts only where one initiative is meant", () => {
    publish();
    expect(mcp({ action: "backfill_link", record: { id: "billing-export" } })).toMatchObject({ url: expect.any(String) });
    expect(mcp({ action: "export", record: { id: "billing-export" } })).toMatchObject({ entries: expect.any(Array) });
    expect(refusal(() => mcp({ action: "delete_all", record: { id: "billing-export", confirm: true } })).message).toMatch(/^unknown field 'id' for delete_all/);
    expect(stored().seq).toBe(1);
    expect(mcp({ action: "remove", record: { id: "billing-export" } })).toEqual({ removed: true });
  });

  it("removes an item sent with its label or text", () => {
    publish();
    mcp({ action: "patch", id: "billing-export", record: { links: [{ label: "PR", url: "https://git.example.com/acme/x/pull/1", remove: true }], tasks: [{ id: "build", text: "Build it", remove: true }] } });
    expect(stored()).toMatchObject({ links: [], tasks: [{ id: "design" }] });
  });

  it("reads a health that is only a level, or has other names for it, as checked now", () => {
    publish({ id: "upkeep", kind: "recurring", tasks: [], questions: [] });
    const health = () => cc.ccGet(OWNER, "upkeep").health;
    mcp({ action: "patch", id: "upkeep", record: { health: "green" } });
    expect(health()).toMatchObject({ level: "green", reason: "", checkedAt: new Date(NOW).toISOString() });
    mcp({ action: "patch", id: "upkeep", record: { health: { status: "yellow", reason: "slow" } } });
    expect(health()).toMatchObject({ level: "amber", reason: "slow", checkedAt: new Date(NOW).toISOString() });
    mcp({ action: "patch", id: "upkeep", record: { health: { level: "ok", checkedAt: "2026-03-01T08:00:00Z" } } });
    expect(health()).toMatchObject({ level: "green", checkedAt: "2026-03-01T08:00:00Z" });
    expect(refusal(() => mcp({ action: "patch", id: "upkeep", record: { health: "fine I think" } })).message).toMatch(/^health came as text/);
    expect(refusal(() => mcp({ action: "patch", id: "upkeep", record: { health: { level: "bad" } } })).message).toMatch(/^health\.level must be/);
    publish();
    expect(refusal(() => mcp({ action: "patch", id: "billing-export", record: { health: "green" } })).message).toMatch(/health is for kind "recurring" only/);
  });

  it("tells an export with an id what to use instead", () => {
    expect(refusal(() => mcp({ action: "export", id: "billing-export" })).message).toBe("export takes no fields: it returns your whole log. For one initiative use list with its id");
  });

  it("leaves runTasks, the path of the REST routes, strict", () => {
    publish();
    expect(refusal(() => patch({ tasks: [{ id: "build", status: "todo" }] })).message).toMatch(/^tasks\[1\]\.status must be/);
    expect(refusal(() => patch({ tasks: [{ id: "build", title: "Build" }] })).message).toMatch(/unknown field/);
    expect(refusal(() => patch({ status: "done" })).message).toMatch(/unknown field 'status'/);
    expect(refusal(() => run({ action: "get", id: "billing-export" })).message).toMatch(/^action must be one of/);
  });
});

describe("the work log", () => {
  it("logs worked with the server time, the session and machine, and a size", () => {
    const res = publish({ worked: "Built the export", size: "medium" });
    expect(res.logged).toMatch(/^[0-9a-f]{32}$/);
    const worked = cc.ccLogOf(OWNER).filter((e) => e.kind === "worked");
    expect(worked).toEqual([
      {
        id: res.logged,
        initiative: "billing-export",
        title: "Billing export",
        key: null,
        kind: "worked",
        text: "Built the export",
        size: "medium",
        session: "s-1",
        machine: "laptop-1",
        source: "live",
        at: new Date(NOW).toISOString(),
      },
    ]);
  });

  it("derives entries for task, question, health and state changes, once each", () => {
    publish({ tasks: [{ id: "a", text: "Do A", status: "pending" }] });
    const kinds = () => cc.ccLogOf(OWNER).map((e) => `${e.kind}:${e.text}`);
    expect(kinds()).toEqual(["question_asked:Which months?"]);
    vi.setSystemTime(NOW + HOUR);
    publish({ tasks: [{ id: "a", text: "Do A", status: "in_progress" }] });
    vi.setSystemTime(NOW + 2 * HOUR);
    publish({ tasks: [{ id: "a", text: "Do A", status: "done" }], questions: [] });
    vi.setSystemTime(NOW + 3 * HOUR);
    publish({ tasks: [{ id: "a", text: "Do A", status: "done" }], questions: [], state: "done" });
    publish({ tasks: [{ id: "a", text: "Do A", status: "done" }], questions: [], state: "done" });
    expect(kinds()).toHaveLength(5);
    expect(kinds()).toEqual(expect.arrayContaining(["question_asked:Which months?", "task_started:Do A", "task_done:Do A", "question_cleared:Which months?", "state:done"]));
    publish({ id: "upkeep", kind: "recurring", tasks: [], questions: [], health: { level: "green", reason: "ok", checkedAt: "2026-03-02T12:00:00Z" } });
    publish({ id: "upkeep", kind: "recurring", tasks: [], questions: [], health: { level: "green", reason: "still ok", checkedAt: "2026-03-02T12:30:00Z" } });
    publish({ id: "upkeep", kind: "recurring", tasks: [], questions: [], health: { level: "red", reason: "failing", checkedAt: "2026-03-02T13:00:00Z" } });
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "health").map((e) => e.text)).toEqual(["green: ok", "red: failing"]);
  });

  it("an unchanged record with a new worked line logs it, keeps seq and touches updatedAt", () => {
    publish({ worked: "first" });
    vi.setSystemTime(NOW + DAY);
    const res = publish({ worked: "answered a question" });
    expect(res).toMatchObject({ seq: 1, unchanged: true });
    expect(res.logged).toBeTruthy();
    expect(cc.ccGet(OWNER, "billing-export")).toMatchObject({ seq: 1, updatedAt: new Date(NOW + DAY).toISOString() });
    // The retry answers the same entry and writes nothing.
    expect(publish({ worked: "answered a question" }).logged).toBe(res.logged);
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "worked").map((e) => e.text)).toEqual(["first", "answered a question"]);
  });

  it("keeps the log when an initiative is removed or leaves the live view", () => {
    publish({ worked: "did it" });
    run({ action: "remove", id: "billing-export" });
    expect(cc.ccLogOf(OWNER).some((e) => e.text === "did it")).toBe(true);
  });

  it("logs the same line again after an initiative is removed and created anew", () => {
    publish({ worked: "same line" });
    run({ action: "remove", id: "billing-export" });
    vi.setSystemTime(NOW + HOUR);
    expect(publish({ worked: "same line" })).toMatchObject({ seq: 1 });
    expect(cc.ccLogOf(OWNER).filter((e) => e.text === "same line")).toHaveLength(2);
  });

  it("keeps people's logs apart", () => {
    publish({ worked: "mine" });
    publish({ worked: "theirs" }, device(OTHER, "dev-2"));
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "worked").map((e) => e.text)).toEqual(["mine"]);
    expect(cc.ccLogOf(OTHER).filter((e) => e.kind === "worked").map((e) => e.text)).toEqual(["theirs"]);
    expect(cc.ccRecentLog(OTHER, "billing-export").every((e) => e.text !== "mine")).toBe(true);
  });

  it("drops entries older than BAB_TASKS_LOG_DAYS", async () => {
    process.env.BAB_TASKS_LOG_DAYS = "10";
    (await import("../lib/config"))._resetConfigForTests();
    publish({ worked: "old work" });
    vi.setSystemTime(NOW + 5 * DAY);
    publish({ worked: "newer work", title: "Billing export 2" });
    vi.setSystemTime(NOW + 11 * DAY);
    cc.sweepTasks();
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind === "worked").map((e) => e.text)).toEqual(["newer work"]);
    delete process.env.BAB_TASKS_LOG_DAYS;
  });
});

describe("the other actions", () => {
  it("comment, health and clear_question are gone, with the fix in the answer", () => {
    publish();
    expect(refusal(() => run({ action: "comment", id: "billing-export", text: "x" })).message).toMatch(/comment is gone: publish the record with "worked"/);
    expect(refusal(() => run({ action: "health", id: "billing-export" })).message).toMatch(/health is gone as an action/);
    expect(refusal(() => run({ action: "clear_question", id: "billing-export", questionId: "q-scope" })).message).toMatch(/clear_question is gone/);
  });

  it("health is a field for recurring initiatives and marks overdue by cadence", () => {
    publish();
    expect(refusal(() => publish({ health: { level: "green", reason: "", checkedAt: "2026-03-02T09:00:00Z" } })).message).toMatch(/recurring/);
    const upkeep = { id: "inbox-drain", kind: "recurring", cadence: "drain", tasks: [], questions: [] };
    publish({ ...upkeep, health: { level: "green", reason: "empty", checkedAt: "2026-03-02T09:00:00Z" } });
    expect(refusal(() => publish({ ...upkeep, health: { level: "blue", checkedAt: "x" } })).message).toMatch(/level must be/);
    expect(refusal(() => publish({ ...upkeep, health: { level: "green", reason: "", checkedAt: "March 2" } })).message).toMatch(/checkedAt must be an ISO/);
    vi.setSystemTime(NOW + 3 * HOUR);
    const list = run({ action: "list" });
    expect((list.initiatives as { id: string; overdue: boolean }[]).find((i) => i.id === "inbox-drain")!.overdue).toBe(true);
    expect(list.dataHealth).toMatchObject({ overdueRecurring: 1 });
  });

  it("remove drops one record and audits it", async () => {
    publish();
    expect(run({ action: "remove", id: "billing-export" })).toEqual({ removed: true });
    expect(run({ action: "remove", id: "billing-export" })).toEqual({ removed: false });
    expect((await auditRows("cc_remove"))[0]).toMatchObject({ actor_id: OWNER, entity_id: "billing-export" });
  });

  it("list with an id is the full record", () => {
    publish();
    expect(run({ action: "list", id: "billing-export" })).toMatchObject({ id: "billing-export", seq: 1, tasks: [{ id: "design" }, { id: "build" }] });
    expect(refusal(() => run({ action: "list", id: "missing" })).status).toBe(404);
    expect(refusal(() => run({ action: "list", id: "billing-export", extra: 1 })).message).toMatch(/unknown field 'extra' for list/);
  });

  it("refuses an unknown action, and an action with no default", () => {
    expect(refusal(() => run({ action: "nope" })).message).toMatch(/required, has no default/);
    expect(refusal(() => run({})).message).toMatch(/required, has no default/);
  });

  it("audits writes without bodies", async () => {
    publish({ worked: "BODY-TEXT-HERE" });
    publish({ worked: "MORE-BODY-TEXT", title: "Renamed" });
    const rows = await auditRows("cc_publish");
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.details).not.toMatch(/BODY-TEXT/);
  });
});

describe("review fixes", () => {
  it("a question the person dismissed stays dismissed while its text is the same", () => {
    publish();
    expect(cc.ccClearQuestion(OWNER, { id: "billing-export", questionId: "q-scope" }, "ui")).toEqual({ cleared: true });
    expect(cc.ccClearQuestion(OWNER, { id: "billing-export", questionId: "q-scope" }, "ui")).toEqual({ cleared: false, reason: "unknown" });
    const again = publish();
    expect(again.dismissed).toEqual(["q-scope"]);
    expect(cc.ccView(OWNER).needsYou).toEqual([]);
    expect(publish({ questions: [{ id: "q-scope", text: "Which months, now?" }] }).dismissed).toBeUndefined();
    expect(cc.ccView(OWNER).needsYou).toHaveLength(1);
  });

  it("a dismissal on the page moves neither seq nor updatedAt, and is logged", () => {
    publish();
    vi.setSystemTime(NOW + DAY);
    cc.ccClearQuestion(OWNER, { id: "billing-export", questionId: "q-scope" }, "ui");
    expect(cc.ccGet(OWNER, "billing-export")).toMatchObject({ seq: 1, updatedAt: new Date(NOW).toISOString() });
    expect(cc.ccLogOf(OWNER).filter((e) => e.kind.startsWith("question")).map((e) => e.kind)).toEqual(["question_asked", "question_cleared"]);
  });

  it("a publish without health keeps it; an explicit null clears it", () => {
    const upkeep = { id: "upkeep", kind: "recurring", tasks: [], questions: [] };
    publish({ ...upkeep, health: { level: "green", reason: "ok", checkedAt: "2026-03-02T09:00:00Z" } });
    publish({ ...upkeep, title: "Upkeep" });
    expect(cc.ccGet(OWNER, "upkeep").health).toMatchObject({ level: "green" });
    publish({ ...upkeep, title: "Upkeep", health: null });
    expect(cc.ccGet(OWNER, "upkeep").health).toBeNull();
  });

  it("keeps at most 20 cleared questions", () => {
    for (let i = 0; i < 25; i++) cc.ccPublish(ME, OWNER, record({ questions: [{ id: `q${i}`, text: `Ask ${i}` }] }), "mcp");
    const qs = cc.ccGet(OWNER, "billing-export").questions;
    expect(qs.filter((q) => q.clearedAt)).toHaveLength(20);
    expect(qs.filter((q) => !q.clearedAt).map((q) => q.id)).toEqual(["q24"]);
  });

  it("drops cleared questions after 7 days", () => {
    publish();
    publish({ questions: [] });
    vi.setSystemTime(NOW + 8 * DAY);
    expect(cc.ccGet(OWNER, "billing-export").questions).toEqual([]);
  });
});

describe("identity and opt-in", () => {
  it("refuses a declared identity and serves a device and a bound token", () => {
    const declared = { id: OWNER, email: OWNER, source: "declared" as const };
    expect(refusal(() => run({ action: "list" }, declared))).toMatchObject({ status: 403 });
    expect(run({ action: "list" }, ME).initiatives).toEqual([]);
    expect(run({ action: "list" }, { ...declared, tokenBound: true }).initiatives).toEqual([]);
  });

  it("needs no opt-in: a person's first publish creates their BAB Tasks", () => {
    const other = device(OTHER, "dev-2");
    expect(run({ action: "list" }, other).initiatives).toEqual([]);
    expect(publish({ worked: "x" }, other)).toMatchObject({ seq: 1 });
    expect(run({ action: "list" }, other).initiatives).toHaveLength(1);
    expect(cc.ccLogOf(OTHER).some((e) => e.kind === "worked" && e.text === "x")).toBe(true);
  });

  it("the sweep keeps a person who never had a switch; only the live and log rules delete", () => {
    publish({ worked: "x" });
    vi.setSystemTime(NOW + 29 * DAY);
    expect(cc.sweepTasks()).toMatchObject({ records: 0, people: 0 });
    expect(run({ action: "list" }).initiatives).toHaveLength(1);
    vi.setSystemTime(NOW + 31 * DAY);
    expect(cc.sweepTasks()).toMatchObject({ records: 1, people: 0 });
    expect(cc.ccLogOf(OWNER).length).toBeGreaterThan(0);
  });

  it("keeps parked and paused records 180 days, others 30, and list says how many days are left", () => {
    publish({ id: "plain", worked: "x" });
    publish({ id: "set-aside", state: "parked" });
    publish({ id: "on-hold", priority: "paused" });
    publish({ id: "finished", state: "done" });
    type Item = { id: string; expiresInDays: number };
    const days = () => Object.fromEntries((run({ action: "list" }).initiatives as Item[]).map((i) => [i.id, i.expiresInDays]));
    expect(days()).toEqual({ plain: 30, "set-aside": 180, "on-hold": 180, finished: 30 });

    vi.setSystemTime(NOW + 31 * DAY);
    expect(cc.sweepTasks()).toMatchObject({ records: 2 });
    expect(days()).toEqual({ "set-aside": 149, "on-hold": 149 });

    vi.setSystemTime(NOW + 181 * DAY);
    expect(cc.sweepTasks()).toMatchObject({ records: 2 });
    expect(run({ action: "list" }).initiatives).toEqual([]);
  });

  it("keeps the data of a person whose old switch column says off", async () => {
    publish({ worked: "x" });
    (await import("../lib/db")).getDb().prepare("UPDATE users SET tasks_enabled_at = NULL, tasks_disabled_at = ? WHERE id = ?").run(new Date(NOW - 40 * DAY).toISOString(), OWNER);
    expect(cc.sweepTasks()).toMatchObject({ records: 0, people: 0 });
    expect(run({ action: "list" }).initiatives).toHaveLength(1);
    expect(cc.ccView(OWNER).records).toHaveLength(1);
  });

  it("delete_all empties the caller's records, log and grants only, and audits", async () => {
    publish({ worked: "mine" });
    publish({ worked: "theirs" }, device(OTHER, "dev-2"));
    expect(run({ action: "delete_all", confirm: true })).toMatchObject({ deleted: 1 });
    expect(run({ action: "list" }).initiatives).toEqual([]);
    expect(cc.ccLogOf(OWNER)).toEqual([]);
    expect(run({ action: "list" }, device(OTHER, "dev-2")).initiatives).toHaveLength(1);
    expect(cc.ccLogOf(OTHER).some((e) => e.text === "theirs")).toBe(true);
    expect(await auditRows("cc_delete_all")).toHaveLength(1);
    expect(refusal(() => run({ action: "delete_all", id: "billing-export" })).message).toMatch(/unknown field 'id' for delete_all/);
  });

  it("delete_all needs confirm: true and deletes nothing without it", () => {
    publish({ worked: "mine" });
    for (const extra of [{}, { confirm: false }, { confirm: "yes" }]) {
      const r = refusal(() => run({ action: "delete_all", ...extra }));
      expect(r.status).toBe(400);
      expect(r.message).toMatch(/confirm: true/);
    }
    expect(run({ action: "list" }).initiatives).toHaveLength(1);
  });

  it("keeps people apart: the viewer's owner key is the agent's owner key", () => {
    publish();
    expect(run({ action: "list" }, device(OTHER, "dev-2")).initiatives).toEqual([]);
    expect(refusal(() => run({ action: "list", id: "billing-export" }, device(OTHER, "dev-2"))).status).toBe(404);
    expect(run({ action: "remove", id: "billing-export" }, device(OTHER, "dev-2"))).toEqual({ removed: false });
    expect(cc.ccView(OTHER).records).toEqual([]);
    expect(cc.ccView(OWNER).records.map((r) => r.id)).toEqual(["billing-export"]);
  });

  it("rate limits at the burst and answers 429 with the limits, refilling at the per-minute pace", async () => {
    const rate = await import("../lib/rate-limit");
    // Pinned on purpose: a change to these numbers must also change docs/tasks.md and the changelog.
    expect([rate.CC_RATE_LIMIT_PER_MINUTE, rate.CC_RATE_LIMIT_BURST]).toEqual([300, 100]);
    let now = 1_000_000;
    rate._setClockForTests(() => now);
    for (let i = 0; i < rate.CC_RATE_LIMIT_BURST; i++) run({ action: "list" });
    const r = refusal(() => run({ action: "list" }));
    expect(r.status).toBe(429);
    expect(r.message).toMatch(/at most 300 a minute, 100 at once/);
    // One call comes back every 60 / 300 seconds (200 ms).
    now += 250;
    run({ action: "list" });
    expect(refusal(() => run({ action: "list" })).status).toBe(429);
  });

  it("runs prepare only after every gate passes", async () => {
    const prepare = vi.fn((a: Record<string, unknown>) => a);
    const go = (actor: Parameters<Cc["runTasks"]>[0] = ME) => refusal(() => cc.runTasks(actor, { action: "list" }, "mcp", ORIGIN, prepare));
    expect(go({ id: OWNER, email: OWNER, name: "Owner One", source: "header" } as never).status).toBe(403);
    process.env.BAB_TASKS = "0";
    (await import("../lib/config"))._resetConfigForTests();
    expect(go().status).toBe(404);
    expect(prepare).not.toHaveBeenCalled();
    delete process.env.BAB_TASKS;
    (await import("../lib/config"))._resetConfigForTests();
    expect(cc.runTasks(ME, { action: "list" }, "mcp", ORIGIN, prepare)).toMatchObject({ initiatives: [] });
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it("is 404 when switched off on the server; more replicas no longer refuse it", async () => {
    process.env.BAB_TASKS = "0";
    (await import("../lib/config"))._resetConfigForTests();
    expect(refusal(() => run({ action: "list" })).status).toBe(404);
    process.env.BAB_TASKS = "1";
    process.env.BAB_REPLICAS = "2";
    (await import("../lib/config"))._resetConfigForTests();
    expect(run({ action: "list" }).initiatives).toEqual([]);
  });
});

describe("derived flags and the live view", () => {
  it("flags stale questions at 3 days, on closed initiatives and when another session kept them", () => {
    publish();
    expect(cc.ccView(OWNER).needsYou[0].question.stale).toBe(false);
    vi.setSystemTime(NOW + 3 * DAY + 1000);
    expect(cc.ccView(OWNER).needsYou[0].question.stale).toBe(true);
    vi.setSystemTime(NOW);
    publish({ source: { machine: "vm-1", session: "s-2" } });
    expect(cc.ccView(OWNER).needsYou[0].question.stale).toBe(true);
    expect(cc.ccView(OWNER).records[0].twoWriters).toBe(true);
    publish({ state: "parked", source: { machine: "laptop-1", session: "s-1" } });
    expect(cc.ccView(OWNER).dataHealth.staleQuestions).toBe(1);
  });

  it("tags a question left on a finished initiative and does not count it: that one asks nothing", () => {
    publish({ state: "done" });
    const v = cc.ccView(OWNER);
    expect(v.records[0].questionViews.map((q) => q.stale)).toEqual([true]);
    expect(v.dataHealth.staleQuestions).toBe(0);
    expect(run({ action: "list" }).dataHealth).toMatchObject({ staleQuestions: 0 });
  });

  it("paused hides questions and counts nothing as stale or silent, and stays on the page", () => {
    publish({ priority: "paused" });
    vi.setSystemTime(NOW + 20 * DAY);
    const v = cc.ccView(OWNER);
    expect(v.needsYou).toEqual([]);
    expect(v.records.map((r) => r.id)).toEqual(["billing-export"]);
    expect(v.dataHealth).toEqual({ staleQuestions: 0, silentInitiatives: 0, recurringWithoutHealth: 0, overdueRecurring: 0 });
  });

  it("the page keeps a done one as finished for 14 days and drops parked and silent ones; list keeps them; the store deletes active and done ones 30 days after the last write", () => {
    publish({ worked: "work on it" });
    publish({ id: "old-done", state: "done", questions: [] });
    publish({ id: "parked-one", state: "parked", questions: [] });
    let v = cc.ccView(OWNER);
    expect(v.records.map((r) => [r.id, r.status])).toEqual([
      ["billing-export", "needs_you"],
      ["old-done", "finished"],
    ]);
    expect(v.offPage).toBe(1);
    expect(cc.ccCard(OWNER, v.records[0].id)!.log.map((e) => e.kind)).toContain("worked");
    vi.setSystemTime(NOW + 14 * DAY - 1000);
    expect(cc.ccView(OWNER).records.map((r) => r.id)).toEqual(["billing-export", "old-done"]);
    vi.setSystemTime(NOW + 15 * DAY);
    v = cc.ccView(OWNER);
    expect(v.records).toEqual([]);
    expect(v.offPage).toBe(3);
    expect(v.dataHealth.silentInitiatives).toBe(1);
    expect((run({ action: "list" }).initiatives as unknown[]).length).toBe(3);
    vi.setSystemTime(NOW + 31 * DAY);
    cc.sweepTasks();
    // The parked one stays longer (CC_SET_ASIDE_KEEP_MS).
    expect((run({ action: "list" }).initiatives as { id: string }[]).map((i) => i.id)).toEqual(["parked-one"]);
    expect(cc.ccLogOf(OWNER).some((e) => e.text === "work on it")).toBe(true);
  });

  it("a done initiative is finished whatever its tasks and questions say and asks nothing; a done recurring one stays off the page", () => {
    // The default record has a task in progress and an open question.
    publish({ id: "closed", state: "done" });
    publish({ id: "nightly", kind: "recurring", cadence: "daily", state: "done", tasks: [], questions: [] });
    const v = cc.ccView(OWNER);
    expect(v.records.map((r) => [r.id, r.status, r.progress])).toEqual([["closed", "finished", 100]]);
    expect(v.needsYou).toEqual([]);
    expect(v.offPage).toBe(1);
  });

  it("a stored row with malformed JSON does not stop the retention sweep", async () => {
    publish({ id: "plain-one", questions: [] });
    publish({ id: "broken-one", questions: [] });
    (await import("../lib/db")).getDb().prepare("UPDATE tasks_initiatives SET record = ? WHERE id = ?").run("{not json", "broken-one");
    vi.setSystemTime(NOW + 31 * DAY);
    expect(() => cc.sweepTasks()).not.toThrow();
    // Both are past the short keep time: the unreadable one is treated like a plain record.
    expect((run({ action: "list" }).initiatives as unknown[]).length).toBe(0);
  });

  it("counts recurring without health, sorts by priority", () => {
    publish({ id: "upkeep", kind: "recurring", tasks: [], questions: [] });
    publish({ id: "low-one", priority: "low", questions: [] });
    publish({ id: "urgent-one", priority: "urgent", questions: [] });
    publish({ id: "done-one", state: "done", questions: [] });
    const v = cc.ccView(OWNER);
    expect(v.dataHealth.recurringWithoutHealth).toBe(1);
    // Projects first (by status, then priority; the done one is finished, so last), then recurring upkeep.
    expect(v.records.map((r) => r.id)).toEqual(["urgent-one", "low-one", "done-one", "upkeep"]);
    expect(cc.ccGet(OWNER, "done-one").progress).toBe(100);
  });

  it("the stamp changes when a worked line is logged on an unchanged record", () => {
    publish();
    const a = cc.ccView(OWNER).stamp;
    publish({ worked: "answered" });
    expect(cc.ccView(OWNER).stamp).not.toBe(a);
  });
});

describe("one store: SQLite", () => {
  it("survives a restart of the process", () => {
    publish({ worked: "kept" });
    cc._resetTasksForTests();
    expect(cc.ccGet(OWNER, "billing-export")).toMatchObject({ seq: 1, title: "Billing export" });
    expect(cc.ccLogOf(OWNER).some((e) => e.text === "kept")).toBe(true);
  });

  it("writes no snapshot and no lease file", () => {
    publish();
    expect(existsSync(cc.ccSnapshotPath())).toBe(false);
    expect(existsSync(path.join(dataDir, "kv.lease"))).toBe(false);
  });
});

/** A v2 snapshot record, as lib/tasks.ts v2.19 wrote it. */
function v2Record(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const at = new Date(NOW - DAY).toISOString();
  return {
    v: 1,
    id,
    title: `Title ${id}`,
    area: "finance",
    key: "KEY-1",
    state: "active",
    kind: "project",
    cadence: null,
    deadline: null,
    priority: null,
    tasks: [{ id: "t1", text: "Task", status: "in_progress", startedAt: at, finishedAt: null }],
    questions: [{ id: "q1", text: "Ask?", options: [], askedAt: at, clearedAt: null, session: "s-1" }],
    health: null,
    comments: [
      { id: "n1", text: "woken 10:30", at },
      { id: "n2", text: "second note", at: new Date(NOW - HOUR).toISOString() },
    ],
    links: [],
    source: { machine: "laptop-1", session: "s-1" },
    updatedAt: at,
    seq: 4,
    publishedBy: "device:dev-1",
    writers: [{ session: "s-1", at }],
    ...extra,
  };
}

function writeSnapshot(owners: Record<string, unknown[]>): void {
  writeFileSync(path.join(dataDir, "command-center-snapshot.json"), JSON.stringify({ version: 1, savedAt: new Date(NOW).toISOString(), owners }));
}

describe("the one-time import of a v2 snapshot", () => {
  it("moves records into SQLite, turns comments into notes, keeps seq and leaves the file byte-identical", () => {
    writeSnapshot({ [OWNER]: [v2Record("alpha"), v2Record("beta")] });
    const before = readFileSync(cc.ccSnapshotPath());
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(cc.importTasksSnapshot()).toEqual({ imported: 2, skipped: 0, dropped: 0, notes: 4 });
    log.mockRestore();
    // Untouched, so a rollback to v2.19 still reads it; nothing is renamed.
    expect(readFileSync(cc.ccSnapshotPath()).equals(before)).toBe(true);
    expect(existsSync(cc.ccImportedSnapshotPath())).toBe(false);
    expect(cc.ccGet(OWNER, "alpha")).toMatchObject({ seq: 4, title: "Title alpha", key: "KEY-1", questions: [{ id: "q1" }] });
    expect((cc.ccGet(OWNER, "alpha") as unknown as Record<string, unknown>).comments).toBeUndefined();
    const notes = cc.ccLogOf(OWNER).filter((e) => e.initiative === "alpha");
    expect(notes.map((e) => [e.kind, e.text, e.source])).toEqual([
      ["note", "woken 10:30", "import"],
      ["note", "second note", "import"],
    ]);
    // The next publish continues from the imported seq.
    expect(cc.ccPublish(ME, OWNER, record({ id: "alpha", title: "Title alpha", expectSeq: 4 }), "mcp")).toMatchObject({ seq: 5 });
    // Nothing left to import: a second run is a no-op.
    expect(cc.importTasksSnapshot()).toBeNull();
  });

  it("runs on first use and drops broken or duplicated entries; nobody is dropped for an old switch", () => {
    writeSnapshot({
      [OWNER]: [v2Record("alpha"), v2Record("alpha"), v2Record("broken", { links: [{ label: "x", url: "javascript:1" }] }), v2Record("future", { updatedAt: new Date(NOW + 2 * DAY).toISOString() })],
      [OTHER]: [v2Record("theirs")],
      "bad/owner": [v2Record("x")],
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(run({ action: "list" }).initiatives).toHaveLength(1);
    expect(log.mock.calls.some((c) => String(c[0]).includes("2 records") && String(c[0]).includes("4 dropped"))).toBe(true);
    log.mockRestore();
    expect(cc.ccList(OTHER).initiatives.map((r) => r.id)).toEqual(["theirs"]);
  });

  it("leaves a file that is not JSON in place and starts empty", () => {
    writeFileSync(cc.ccSnapshotPath(), "{not json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(run({ action: "list" }).initiatives).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(existsSync(cc.ccSnapshotPath())).toBe(true);
  });

  it("a restart does not import the same file again, quietly: removed records stay removed", () => {
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const before = readFileSync(cc.ccSnapshotPath());
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    log.mockRestore();
    run({ action: "remove", id: "alpha" });
    // A restart: the process forgets it imported; the file is still there, unchanged.
    cc._resetTasksForTests();
    const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(cc.importTasksSnapshot()).toBeNull();
    expect(run({ action: "list" }).initiatives).toEqual([]);
    expect(quiet).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    quiet.mockRestore();
    warn.mockRestore();
    expect(readFileSync(cc.ccSnapshotPath()).equals(before)).toBe(true);
  });

  it("deletes the snapshot 30 days after the import while its sha256 is the imported one", () => {
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    log.mockRestore();
    cc.sweepTasks(NOW + 29 * DAY);
    expect(existsSync(cc.ccSnapshotPath())).toBe(true);
    cc.sweepTasks(NOW + 31 * DAY);
    expect(existsSync(cc.ccSnapshotPath())).toBe(false);
  });

  it("never deletes a snapshot rewritten after the import; it gets its own window once imported", () => {
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    cc.sweepTasks(NOW + DAY); // hashes the imported file once
    // A rolled-back v2.19 rewrites it with the same size; move the mtime as a real write would.
    writeSnapshot({ [OWNER]: [v2Record("alpha", { title: "Title alphb" })] });
    utimesSync(cc.ccSnapshotPath(), new Date(NOW + 2 * DAY), new Date(NOW + 2 * DAY));
    cc.sweepTasks(NOW + 31 * DAY);
    cc.sweepTasks(NOW + 60 * DAY);
    expect(existsSync(cc.ccSnapshotPath())).toBe(true);
    // The next v3 start imports it, and its own 30 days start then.
    cc._resetTasksForTests();
    expect(cc.importTasksSnapshot(NOW + 60 * DAY)).not.toBeNull();
    log.mockRestore();
    cc.sweepTasks(NOW + 70 * DAY);
    expect(existsSync(cc.ccSnapshotPath())).toBe(true);
    cc.sweepTasks(NOW + 91 * DAY);
    expect(existsSync(cc.ccSnapshotPath())).toBe(false);
  });

  it("imports new initiatives from a rewritten snapshot and never overwrites ones already in SQLite", () => {
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    const alpha = cc.ccGet(OWNER, "alpha");
    const alphaLog = cc.ccLogOf(OWNER);
    // On v2.19 after a rollback: alpha changed (title, seq, a new comment) and gamma is new.
    writeSnapshot({
      [OWNER]: [
        v2Record("alpha", { title: "Changed on v2", seq: 9, comments: [{ id: "n9", text: "written on v2", at: new Date(NOW - HOUR).toISOString() }] }),
        v2Record("gamma"),
      ],
    });
    cc._resetTasksForTests();
    expect(cc.importTasksSnapshot()).toEqual({ imported: 1, skipped: 1, dropped: 0, notes: 2 });
    log.mockRestore();
    expect(cc.ccGet(OWNER, "alpha")).toEqual(alpha);
    expect(cc.ccLogOf(OWNER).filter((e) => e.initiative === "alpha")).toEqual(alphaLog);
    expect(cc.ccGet(OWNER, "gamma")).toMatchObject({ title: "Title gamma", seq: 4 });
  });

  it("deletes a command-center-snapshot.imported.json left by an earlier build after the window", () => {
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    log.mockRestore();
    writeFileSync(cc.ccImportedSnapshotPath(), "{}");
    cc.sweepTasks(NOW + 29 * DAY);
    expect(existsSync(cc.ccImportedSnapshotPath())).toBe(true);
    cc.sweepTasks(NOW + 31 * DAY);
    expect(existsSync(cc.ccImportedSnapshotPath())).toBe(false);
  });

  it("normalizes imported times, drops future note times, and checks a joined comment as one line", () => {
    const at = new Date(NOW - DAY).toISOString();
    writeSnapshot({
      [OWNER]: [
        v2Record("alpha", {
          comments: [
            { id: "n1", text: "kept", at: "2026-03-01T10:00:00+02:00" },
            { id: "n2", text: "from the future", at: new Date(NOW + 5 * DAY).toISOString() },
            { id: "n3", text: "not a time", at: "Sunday" },
            { id: "n4", text: "two\nlines", at },
          ],
        }),
      ],
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    log.mockRestore();
    const notes = cc.ccLogOf(OWNER).filter((e) => e.kind === "note");
    expect(notes.map((e) => [e.text, e.at]).sort()).toEqual([
      ["from the future", at],
      ["kept", "2026-03-01T08:00:00.000Z"],
      ["not a time", at],
      ["two lines", at],
    ]);
  });

  it("the replica that loses the import race imports nothing and says another process did it", async () => {
    const { getDb } = await import("../lib/db");
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    // Another replica commits the same sha256 between this one's check and its insert.
    getDb().exec(
      "CREATE TEMP TRIGGER cc_race BEFORE INSERT ON tasks_imports BEGIN INSERT OR IGNORE INTO tasks_imports (sha256, imported_at) VALUES (NEW.sha256, NEW.imported_at); END;",
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(cc.importTasksSnapshot()).toBeNull();
    expect(log.mock.calls.some((c) => String(c[0]).includes("imported by another process"))).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore();
    warn.mockRestore();
    getDb().exec("DROP TRIGGER cc_race");
    // Left in place for the replica that imported it, and never imported here.
    expect(existsSync(cc.ccSnapshotPath())).toBe(true);
    expect(cc.ccLogOf(OWNER)).toEqual([]);
    expect(run({ action: "list" }).initiatives).toEqual([]);
  });

  it("never overwrites a record already in SQLite", () => {
    publish({ id: "alpha", title: "Newer", questions: [] });
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(cc.importTasksSnapshot()).toMatchObject({ imported: 0, skipped: 1 });
    log.mockRestore();
    expect(cc.ccGet(OWNER, "alpha")).toMatchObject({ title: "Newer", seq: 1 });
  });
});

describe("migration v54", () => {
  it("rewinds: tables come back, a re-import of the untouched file gives the same data and no duplicates", async () => {
    const { getDb, _resetDbForTests } = await import("../lib/db");
    writeSnapshot({ [OWNER]: [v2Record("alpha")] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    cc.importTasksSnapshot();
    const first = { record: cc.ccGet(OWNER, "alpha"), log: cc.ccLogOf(OWNER) };
    // Rewind to v53: the version row and the v3 tables gone; the snapshot was never moved.
    const db = getDb();
    db.prepare("DELETE FROM migrations WHERE version >= 54").run();
    db.exec("DROP TABLE tasks_initiatives; DROP TABLE tasks_log; DROP TABLE tasks_export_grants; DROP TABLE tasks_imports;");
    _resetDbForTests();
    cc._resetTasksForTests();
    const again = getDb();
    expect(again.prepare("SELECT 1 FROM migrations WHERE version = 54").get()).toBeTruthy();
    const tables = (again.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'tasks_%' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    // tasks_backfill_links is v55's (dropped versions >= 54 above, so it runs again too).
    expect(tables).toEqual(["tasks_backfill_links", "tasks_export_grants", "tasks_imports", "tasks_initiatives", "tasks_log"]);
    cc.importTasksSnapshot();
    expect(cc.ccGet(OWNER, "alpha")).toEqual(first.record);
    expect(cc.ccLogOf(OWNER)).toEqual(first.log);
    // A rerun of the migration and of the import changes nothing.
    again.prepare("DELETE FROM migrations WHERE version >= 54").run();
    _resetDbForTests();
    cc.importTasksSnapshot();
    expect(cc.ccLogOf(OWNER)).toEqual(first.log);
    log.mockRestore();
  });

  it("a database at v54 without tasks_imports still serves publish and list, and logs it once", async () => {
    const { getDb } = await import("../lib/db");
    // An early v54 build created no tasks_imports; the imported file is still there.
    getDb().exec("DROP TABLE tasks_imports");
    writeFileSync(cc.ccImportedSnapshotPath(), "{}");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(publish()).toMatchObject({ seq: 1 });
    expect(run({ action: "list" }).initiatives).toHaveLength(1);
    cc.sweepTasks(NOW + 31 * DAY);
    cc.sweepTasks(NOW + 32 * DAY);
    const missing = warn.mock.calls.filter((c) => String(c[0]).includes("tasks_imports"));
    warn.mockRestore();
    expect(missing).toHaveLength(1);
    expect(existsSync(cc.ccImportedSnapshotPath())).toBe(true);
  });

  it("keeps the v53 opt-in columns (no longer read) across a rewind", async () => {
    const { getDb, _resetDbForTests } = await import("../lib/db");
    const at = new Date(NOW).toISOString();
    getDb().prepare("UPDATE users SET tasks_enabled_at = ? WHERE id = ?").run(at, OWNER);
    getDb().prepare("DELETE FROM migrations WHERE version >= 53").run();
    _resetDbForTests();
    const cols = (getDb().prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["tasks_enabled_at", "tasks_disabled_at"]));
    expect((getDb().prepare("SELECT tasks_enabled_at AS e FROM users WHERE id = ?").get(OWNER) as { e: string }).e).toBe(at);
  });
});
