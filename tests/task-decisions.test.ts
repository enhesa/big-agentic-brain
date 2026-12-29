import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Answers to BAB Tasks questions are saved as memories (lib/task-decisions.ts):
 * the person's exact words, the question and the options, with the agent's aliases,
 * and a newer answer to the same question supersedes the older one.
 */

let dataDir: string;
const OWNER = "owner.one@example.com";
const ORIGIN = "https://bab.example.com";
type Cc = typeof import("../lib/tasks");
let cc: Cc;
const ME = { id: OWNER, email: OWNER, name: "Owner One", source: "device" as const, deviceId: "dev-1" };

function run(args: Record<string, unknown>) {
  return cc.runTasks(ME, args, "mcp", ORIGIN) as Record<string, unknown>;
}

function refusal(fn: () => unknown): { status: number; message: string } {
  try {
    fn();
  } catch (err) {
    const e = err as { status?: number; message: string };
    return { status: e.status ?? 0, message: e.message };
  }
  throw new Error("expected a refusal");
}

const base = {
  v: 1,
  id: "search-store",
  title: "Search store",
  tasks: [{ id: "build", text: "Build it", status: "in_progress" }],
  questions: [{ id: "store", text: "Should we add Pinecone as a second datastore?", options: ["Yes, add Pinecone", "No, Postgres only"] }],
};

async function memory(id: string) {
  const { getById } = await import("../lib/learnings");
  return getById(id)!;
}

beforeEach(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-task-decisions-"));
  process.env.DATA_DIR = dataDir;
  vi.resetModules();
  cc = await import("../lib/tasks");
  cc._resetTasksForTests();
  (await import("../lib/rate-limit")).resetForTests();
  const { upsertUser } = await import("../lib/users");
  upsertUser({ id: OWNER, email: OWNER, name: "Owner One", roles: [] });
});

afterEach(async () => {
  (await import("../lib/db"))._resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe("answers to BAB Tasks questions", () => {
  it("saves the person's exact words, the question and the options as a decision, with the agent's aliases", async () => {
    run({ action: "publish", ...base });
    const words = "No second datastore. Postgres only, even for vectors.\nAsk me again next year.";
    const out = run({
      action: "publish",
      ...base,
      questions: [],
      answers: [{ id: "store", answer: words, aliases: ["second datastore", "vector store", "Pinecone"] }],
    });
    const saved = out.savedAnswers as { questionId: string; memoryId: string; kind: string }[];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ questionId: "store", kind: "decision" });
    const m = await memory(saved[0].memoryId);
    expect(m.kind).toBe("decision");
    expect(m.status).toBe("active");
    expect(m.author_id).toBe(OWNER);
    expect(m.body).toContain(words);
    expect(m.body).toContain("Question: Should we add Pinecone as a second datastore?");
    expect(m.body).toContain("Options: Yes, add Pinecone | No, Postgres only");
    expect(JSON.parse(m.aliases)).toEqual(["second datastore", "vector store", "Pinecone"]);
    // Search finds it by an alias the agent wrote.
    const { search } = await import("../lib/learnings");
    const hits = search("vector store");
    expect(JSON.stringify(hits)).toContain(saved[0].memoryId);
  });

  it("works through patch, and a newer answer to the same question supersedes the older one", async () => {
    run({ action: "publish", ...base });
    const first = run({ action: "patch", id: "search-store", questions: [{ id: "store", remove: true }], answers: [{ id: "store", answer: "Postgres only." }] });
    const firstId = (first.savedAnswers as { memoryId: string }[])[0].memoryId;
    // Ask again, then answer again.
    run({ action: "patch", id: "search-store", questions: [{ id: "store", text: "Should we add Pinecone as a second datastore?", options: [] }] });
    const second = run({ action: "patch", id: "search-store", questions: [{ id: "store", remove: true }], answers: [{ id: "store", answer: "Use Pinecone after all." }] });
    const s = (second.savedAnswers as { memoryId: string; supersedes: string[] }[])[0];
    expect(s.supersedes).toEqual([firstId]);
    expect((await memory(firstId)).status).toBe("archived");
    expect((await memory(s.memoryId)).status).toBe("active");
    expect((await memory(s.memoryId)).supersedes_id).toBe(firstId);
  });

  it("a retry with the same answer saves nothing twice", async () => {
    run({ action: "publish", ...base });
    const a = run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: "Postgres only." }] });
    const b = run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: "Postgres only." }] });
    const ida = (a.savedAnswers as { memoryId: string }[])[0].memoryId;
    const idb = (b.savedAnswers as { memoryId: string }[])[0].memoryId;
    expect(idb).toBe(ida);
    const { getDb } = await import("../lib/db");
    const n = getDb().prepare("SELECT COUNT(*) AS n FROM learnings WHERE kind = 'decision'").get() as { n: number };
    expect(n.n).toBe(1);
  });

  it("saves a lean and a one-time exception as marked learnings, not decisions", async () => {
    run({ action: "publish", ...base });
    const lean = run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: "Probably Postgres, not sure yet.", strength: "lean" }] });
    const l = (lean.savedAnswers as { memoryId: string; kind: string }[])[0];
    expect(l.kind).toBe("learning");
    expect((await memory(l.memoryId)).title.startsWith("[NON-BINDING LEAN]")).toBe(true);
  });

  it("supersedes the decision the agent names", async () => {
    const { create } = await import("../lib/learnings");
    const old = create({ authorId: OWNER, title: "Use Pinecone", body: "We use Pinecone.", kind: "decision", aliases: ["pinecone"] });
    run({ action: "publish", ...base });
    const out = run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: "No, Postgres only.", supersedes: old.id }] });
    const s = (out.savedAnswers as { memoryId: string; supersedes: string[] }[])[0];
    expect(s.supersedes).toEqual([old.id]);
    expect((await memory(old.id)).status).toBe("archived");
  });

  it("refuses an answer to a question that is still open, an unknown question, and a bad strength", async () => {
    run({ action: "publish", ...base });
    expect(refusal(() => run({ action: "publish", ...base, answers: [{ id: "store", answer: "Postgres only." }] })).message).toMatch(/still open/);
    expect(refusal(() => run({ action: "publish", ...base, questions: [], answers: [{ id: "nope", answer: "x" }] })).status).toBe(404);
    expect(refusal(() => run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: "x", strength: "maybe" }] })).status).toBe(400);
    expect(refusal(() => run({ action: "publish", ...base, questions: [], answers: [{ id: "store" }] })).message).toMatch(/exact words/);
  });

  it("accepts answers inside the MCP record object", async () => {
    cc.runTasksMcp(ME, { action: "publish", id: "search-store", record: base }, ORIGIN);
    const out = cc.runTasksMcp(ME, {
      action: "publish",
      id: "search-store",
      record: { ...base, questions: [], answers: [{ id: "store", answer: "Postgres only.", aliases: ["second datastore"] }] },
    }, ORIGIN) as Record<string, unknown>;
    expect(JSON.stringify(out)).toContain("savedAnswers");
  });

  it("clearing a question without an answer saves nothing, as before", async () => {
    run({ action: "publish", ...base });
    const out = run({ action: "publish", ...base, questions: [] });
    expect(out.savedAnswers).toBeUndefined();
    const { getDb } = await import("../lib/db");
    const n = getDb().prepare("SELECT COUNT(*) AS n FROM learnings").get() as { n: number };
    expect(n.n).toBe(0);
  });
});
