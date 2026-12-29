import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Answers to BAB Tasks questions (lib/task-decisions.ts): only one sent as a decision becomes a
 * company-wide memory, any other stays in the person's own log. A newer decision on the same
 * question replaces the person's own older one, never a colleague's.
 */

let dataDir: string;
const OWNER = "owner.one@example.com";
const ORIGIN = "https://bab.example.com";
type Cc = typeof import("../lib/tasks");
let cc: Cc;
const ME = { id: OWNER, email: OWNER, name: "Owner One", source: "device" as const, deviceId: "dev-1" };

const OTHER = "owner.two@example.com";
const COLLEAGUE = { ...ME, id: OTHER, email: OTHER, name: "Owner Two", deviceId: "dev-2" };

function run(args: Record<string, unknown>, who = ME) {
  return cc.runTasks(who, args, "mcp", ORIGIN) as Record<string, unknown>;
}

type Saved = { questionId: string; saved: string; memoryId?: string; url?: string; supersedes?: string[] };
/** Asks the question again and clears it with this answer, as one person's agent would. */
function answer(words: string, extra: Record<string, unknown> = { strength: "decision" }, who = ME): Saved {
  run({ action: "publish", ...base, questions: [{ ...base.questions[0], text: `${base.questions[0].text} ` }] }, who);
  return resend(words, extra, who);
}
function resend(words: string, extra: Record<string, unknown> = { strength: "decision" }, who = ME): Saved {
  return (run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: words, ...extra }] }, who).savedAnswers as Saved[])[0];
}
async function memories(): Promise<{ id: string; status: string; body: string }[]> {
  const { getDb } = await import("../lib/db");
  return getDb().prepare("SELECT id, status, body FROM learnings ORDER BY rowid").all() as { id: string; status: string; body: string }[];
}
const notes = (who = OWNER) => cc.ccLogOf(who).filter((e) => e.kind === "note").map((e) => e.text);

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
  upsertUser({ id: OTHER, email: OTHER, name: "Owner Two", roles: [] });
});

afterEach(async () => {
  (await import("../lib/db"))._resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe("an answer sent as a decision", () => {
  it("saves the exact words, the question and the options, with the agent's aliases, and answers its page", async () => {
    const words = "No second datastore. Postgres only, even for vectors.\nAsk me again next year.";
    const saved = answer(words, { strength: "decision", aliases: ["second datastore", "vector store", "Pinecone"] });
    expect(saved).toMatchObject({ questionId: "store", saved: "company", url: `${ORIGIN}/memory/${saved.memoryId}` });
    const m = await memory(saved.memoryId!);
    expect(m).toMatchObject({ kind: "decision", status: "active", author_id: OWNER });
    expect(m.body).toContain(words);
    expect(m.body).toContain("Question: Should we add Pinecone as a second datastore?");
    expect(m.body).toContain("Options: Yes, add Pinecone | No, Postgres only");
    expect(JSON.parse(m.aliases)).toEqual(["second datastore", "vector store", "Pinecone"]);
    const { search } = await import("../lib/learnings");
    expect(JSON.stringify(search("vector store"))).toContain(saved.memoryId);
    expect(notes()).toEqual([]);
  });

  it("does not name the private card or question in the memory", async () => {
    const m = await memory(answer("Postgres only.").memoryId!);
    expect(`${m.title}\n${m.body}`).not.toContain("search-store");
    expect(m.body).not.toContain("/store");
  });

  it("works through patch, and a newer decision on the same question replaces the older one", async () => {
    run({ action: "publish", ...base });
    const patch = (words: string) =>
      (run({ action: "patch", id: "search-store", questions: [{ id: "store", remove: true }], answers: [{ id: "store", answer: words, strength: "decision" }] }).savedAnswers as Saved[])[0];
    const first = patch("Postgres only.");
    run({ action: "patch", id: "search-store", questions: [{ id: "store", text: "Should we add Pinecone after all?", options: [] }] });
    const { subscribe } = await import("../lib/events");
    const seen: string[] = [];
    const stop = subscribe((e) => seen.push(`${e.type} ${JSON.stringify(e)}`));
    const second = patch("Use Pinecone after all.");
    stop();
    expect(second.supersedes).toEqual([first.memoryId]);
    expect((await memory(first.memoryId!)).status).toBe("archived");
    expect(await memory(second.memoryId!)).toMatchObject({ status: "active", supersedes_id: first.memoryId });
    expect(seen.some((e) => e.startsWith("learning.updated") && e.includes(first.memoryId!))).toBe(true);
  });

  it("saves a retry once, also with several lines or a replaced decision", async () => {
    const words = "Postgres only.\n\nQuestion: is this odd?\n  Ask again next year.  ";
    const ids = [answer(words), resend(words), resend(words)].map((s) => s.memoryId);
    expect(new Set(ids).size).toBe(1);
    expect(await memories()).toHaveLength(1);

    const { create } = await import("../lib/learnings");
    const old = create({ authorId: OWNER, title: "Use Pinecone", body: "We use Pinecone.", kind: "decision", aliases: ["pinecone"] });
    const named = { strength: "decision", supersedes: old.id };
    const saved = answer("No, Postgres only.", named);
    expect(saved.supersedes).toEqual([ids[0], old.id]);
    expect((await memory(old.id)).status).toBe("archived");
    expect(resend("No, Postgres only.", named)).toEqual({ questionId: "store", saved: "company", memoryId: saved.memoryId, url: saved.url });
  });

  it("saves the same words again when the question changed", async () => {
    const first = answer("Yes.");
    run({ action: "publish", ...base, questions: [{ id: "store", text: "Should we drop Postgres?", options: [] }] });
    const second = resend("Yes.");
    expect(second.memoryId).not.toBe(first.memoryId);
    expect(second.supersedes).toEqual([first.memoryId]);
  });
});

describe("an answer that is not a decision stays private", () => {
  it.each([
    ["one_time", "Answered, this time only: Yes, delete it."],
    ["lean", "Leaning, not decided: Yes, delete it."],
    [undefined, "Answered: Yes, delete it."],
  ])("strength %s saves no memory, only a line in the person's own log", async (strength, line) => {
    const extra = strength ? { strength } : {};
    expect(answer("Yes,\ndelete it.", extra)).toEqual({ questionId: "store", saved: "private" });
    expect(resend("Yes,\ndelete it.", extra)).toEqual({ questionId: "store", saved: "private" });
    expect(await memories()).toEqual([]);
    expect(notes()).toEqual([`${line} (question: Should we add Pinecone as a second datastore?)`]);
    expect(notes(OTHER)).toEqual([]);
  });

  it("leaves an earlier decision in place", async () => {
    const decided = answer("Postgres only.");
    answer("Maybe Pinecone, not sure.", { strength: "lean" });
    expect((await memory(decided.memoryId!)).status).toBe("active");
  });
});

describe("a colleague's memories", () => {
  it("are not touched by the same card and question ids", async () => {
    const mine = answer("Postgres only.");
    const theirs = answer("Use Pinecone.", undefined, COLLEAGUE);
    expect(theirs.supersedes).toBeUndefined();
    expect((await memory(mine.memoryId!)).status).toBe("active");
    // The same words from both people are two decisions, each with its own author.
    const same = answer("Postgres only.", undefined, COLLEAGUE);
    expect(same.memoryId).not.toBe(mine.memoryId);
    expect((await memory(same.memoryId!)).author_id).toBe(OTHER);
  });

  it("cannot be named in supersedes, and the refused publish changes nothing", async () => {
    const mine = answer("Postgres only.");
    run({ action: "publish", ...base }, COLLEAGUE);
    const seq = cc.ccGet(OTHER, "search-store").seq;
    const no = refusal(() => resend("Use Pinecone.", { strength: "decision", supersedes: mine.memoryId }, COLLEAGUE));
    expect(no).toMatchObject({ status: 400 });
    expect(no.message).toMatch(/colleague's.*bab_react/);
    expect((await memory(mine.memoryId!)).status).toBe("active");
    expect(cc.ccGet(OTHER, "search-store").seq).toBe(seq);
    expect(await memories()).toHaveLength(1);
  });

  it("and your own ones that only quote the reference line stay as they are", async () => {
    const decided = answer("Postgres only.");
    const ref = (await memory(decided.memoryId!)).body.split("\n").pop()!;
    const { create } = await import("../lib/learnings");
    const quotes = ["mine", "theirs"].map((who) =>
      create({ authorId: who === "mine" ? OWNER : OTHER, title: `How refs look, ${who}`, body: `A decision ends with\n${ref}\nand that is a hash.`, kind: "decision", confirmNotDuplicate: true }),
    );
    expect(answer("Use Pinecone.").supersedes).toEqual([decided.memoryId]);
    for (const q of quotes) expect((await memory(q.id)).status).toBe("active");
  });
});

describe("refused answers", () => {
  it("names the fix for an open or unknown question, a bad strength, missing words and a misplaced supersedes", async () => {
    run({ action: "publish", ...base });
    const send = (item: Record<string, unknown>) => refusal(() => run({ action: "publish", ...base, questions: [], answers: [item] }));
    expect(refusal(() => run({ action: "publish", ...base, answers: [{ id: "store", answer: "Postgres only." }] })).message).toMatch(/still open/);
    expect(send({ id: "nope", answer: "x" }).status).toBe(404);
    expect(send({ id: "store", answer: "x", strength: "maybe" }).status).toBe(400);
    expect(send({ id: "store" }).message).toMatch(/exact words/);
    expect(send({ id: "store", answer: "x", supersedes: "abc" }).message).toMatch(/only with strength/);
    expect(send({ id: "store", answer: "x", strength: "decision", supersedes: "abc" }).status).toBe(404);
    const { create } = await import("../lib/learnings");
    const note = create({ authorId: OWNER, title: "A gotcha", body: "Something learned.", kind: "learning" });
    expect(send({ id: "store", answer: "x", strength: "decision", supersedes: note.id }).message).toMatch(/not a decision/);
  });
});

describe("over MCP", () => {
  it("accepts answers inside the record object and answers savedAnswers", () => {
    cc.runTasksMcp(ME, { action: "publish", id: "search-store", record: base }, ORIGIN);
    const record = { ...base, questions: [], answers: [{ id: "store", answer: "Postgres only.", strength: "decision", aliases: ["second datastore"] }] };
    const out = cc.runTasksMcp(ME, { action: "publish", id: "search-store", record }, ORIGIN) as { savedAnswers: Saved[] };
    expect(out.savedAnswers[0]).toMatchObject({ saved: "company", url: expect.stringContaining("/memory/") });
    // Some clients send a list as JSON text.
    const asText = cc.runTasksMcp(ME, { action: "publish", id: "search-store", record: { ...record, answers: JSON.stringify(record.answers) } }, ORIGIN) as { savedAnswers: Saved[] };
    expect(asText.savedAnswers[0].memoryId).toBe(out.savedAnswers[0].memoryId);
  });

  it("clearing a question without an answer saves nothing, as before", async () => {
    run({ action: "publish", ...base });
    expect(run({ action: "publish", ...base, questions: [] }).savedAnswers).toBeUndefined();
    expect(await memories()).toEqual([]);
    expect(notes()).toEqual([]);
  });
});
