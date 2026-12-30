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
    // The person's own card says that colleagues can read it, whatever the agent tells them.
    expect(notes()).toEqual([
      "Decided, shared with colleagues: No second datastore. Postgres only, even for vectors. Ask me again next year. (question: Should we add Pinecone as a second datastore?)",
    ]);
    expect(notes(OTHER)).toEqual([]);
  });

  it("stays on the person's card for a week, however much is logged after it", () => {
    answer("Yes, this once.", { strength: "one_time" });
    answer("Postgres only.");
    for (let i = 0; i < 6; i++) run({ action: "publish", ...base, questions: [], worked: `Step ${i}` });
    const lines = (days: number) => cc.ccCard(OWNER, "search-store", Date.now() + days * 86_400_000)!.log.map((e) => e.text ?? "");
    expect(lines(0).slice(0, 5).every((t) => t.startsWith("Step"))).toBe(true);
    expect(lines(0).slice(5)).toEqual(["Decided, shared with colleagues: Postgres only. (question: Should we add Pinecone as a second datastore?)"]);
    expect(lines(8)).toHaveLength(5);
    // Listed once while it is also among the newest.
    answer("Postgres, and only Postgres.");
    expect(lines(0).filter((t) => t.includes("and only Postgres"))).toHaveLength(1);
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
    const { subscribe } = await import("../lib/events");
    const seen: string[] = [];
    const stop = subscribe((e) => seen.push(`${e.type} ${JSON.stringify(e)}`));
    const second = patch("Use Pinecone after all.");
    stop();
    expect(second.supersedes).toEqual([first.memoryId]);
    expect((await memory(first.memoryId!)).status).toBe("archived");
    expect(await memory(second.memoryId!)).toMatchObject({ status: "active", supersedes_id: first.memoryId });
    expect(seen.some((e) => e.startsWith("learning.created") && e.includes(second.memoryId!))).toBe(true);
    expect(seen.some((e) => e.startsWith("learning.updated") && e.includes(first.memoryId!))).toBe(true);
  });

  it("saves a retry once, also with several lines or a replaced decision", async () => {
    const words = "Postgres only.\n\nQuestion: is this odd?\n  Ask again next year.  ";
    const ids = [answer(words), resend(words), resend(words)].map((s) => s.memoryId);
    expect(new Set(ids).size).toBe(1);
    expect(await memories()).toHaveLength(1);
    expect(notes()).toHaveLength(1);

    const { create } = await import("../lib/learnings");
    const old = create({ authorId: OWNER, title: "Use Pinecone", body: "We use Pinecone.", kind: "decision", aliases: ["pinecone"] });
    const named = { strength: "decision", supersedes: old.id };
    const saved = answer("No, Postgres only.", named);
    expect(saved.supersedes).toEqual([old.id, ids[0]]);
    expect((await memory(old.id)).status).toBe("archived");
    expect(resend("No, Postgres only.", named)).toEqual({ questionId: "store", saved: "company", memoryId: saved.memoryId, url: saved.url });
  });

  it("keeps the older decision when an agent reuses the id for another question, unless supersedes names it", async () => {
    const first = answer("Yes.");
    const other = { ...base, questions: [{ id: "store", text: "Do we ship the docs in French?", options: [] }] };
    run({ action: "publish", ...other });
    const second = resend("Yes.");
    expect(second.memoryId).not.toBe(first.memoryId);
    expect(second.supersedes).toBeUndefined();
    expect((await memory(first.memoryId!)).status).toBe("active");
    run({ action: "publish", ...other, questions: [{ id: "store", text: "Pinecone or Postgres, asked in other words?", options: [] }] });
    expect(resend("Pinecone.", { strength: "decision", supersedes: first.memoryId }).supersedes).toEqual([first.memoryId]);
    expect((await memory(second.memoryId!)).status).toBe("active");
  });

  it("does not bring back a decision the person deleted, corrected or replaced when a late retry arrives", async () => {
    const { deleteOwn, createWithSupersedes } = await import("../lib/learnings");
    const active = async () => (await memories()).filter((m) => m.status === "active").map((m) => m.body.split("\n")[1] ?? m.body);

    const gone = answer("Postgres only, the CFO said so.");
    deleteOwn(gone.memoryId!, OWNER);
    expect(resend("Postgres only, the CFO said so.")).toMatchObject({ saved: "skipped", memoryId: gone.memoryId, reason: expect.stringContaining("bab_learn") });
    expect(await active()).toEqual([]);

    const wordy = answer("Postgres only, for now and with regret.");
    createWithSupersedes({ authorId: OWNER, title: "Datastore", body: "In short:\nPostgres only." }, [wordy.memoryId!]);
    expect(resend("Postgres only, for now and with regret.").saved).toBe("skipped");
    expect(await active()).toEqual(["Postgres only."]);

    answer("First.");
    answer("Second.");
    expect(resend("First.").saved).toBe("skipped");
    expect(await active()).toEqual(["Postgres only.", "Second."]);
  });

  it("keeps a project decision in its project when it is replaced", async () => {
    const { create } = await import("../lib/learnings");
    const old = create({ authorId: OWNER, title: "Use Pinecone", body: "Here we use Pinecone.", kind: "decision", project: "svc-a" });
    const saved = answer("Postgres here too.", { strength: "decision", supersedes: old.id });
    expect((await memory(saved.memoryId!)).project).toBe("svc-a");
    expect((await memory(answer("Pinecone again.").memoryId!)).project).toBe("svc-a");
  });

  it("ties a decision to its question with a line that redaction leaves alone", async () => {
    const { taskQuestionRef } = await import("../lib/task-decisions");
    const { redact } = await import("../lib/redact");
    for (let i = 0; i < 20_000; i++) {
      const ref = taskQuestionRef(OWNER, "card", { id: `q${i}`, text: "Go?" });
      if (redact(ref) !== ref) throw new Error(`masked: ${ref}`);
    }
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

describe("a refused call", () => {
  it("saves nothing and sends no live event when a later answer is wrong", async () => {
    run({ action: "publish", ...base });
    const { subscribe } = await import("../lib/events");
    const seen: string[] = [];
    const stop = subscribe((e) => seen.push(e.type));
    const good = { id: "store", answer: "Postgres only.", strength: "decision" };
    expect(refusal(() => run({ action: "publish", ...base, questions: [], answers: [good, { ...good, id: "nope" }] })).status).toBe(404);
    stop();
    expect(await memories()).toEqual([]);
    expect(notes()).toEqual([]);
    expect(seen).toEqual([]);
    expect(cc.ccGet(OWNER, "search-store").questions[0].clearedAt).toBeNull();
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

  it("are not touched when they copy the whole text of your decision", async () => {
    const mine = await memory(answer("Postgres only.").memoryId!);
    const { create } = await import("../lib/learnings");
    const copy = create({ authorId: OTHER, title: "Copied", body: mine.body, kind: "decision", confirmNotDuplicate: true });
    expect(answer("Use Pinecone.").supersedes).toEqual([mine.id]);
    expect((await memory(copy.id)).status).toBe("active");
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

describe("a new question under the id of an open one", () => {
  it("does not take the answer to the old one: the refusal says to give it its own id", () => {
    run({ action: "publish", ...base });
    const next = { id: "store", text: "Delete the old table?", options: [] };
    const answers = [{ id: "store", answer: "Postgres only." }];
    expect(refusal(() => run({ action: "publish", ...base, questions: [next], answers })).message).toMatch(/still open.* an id of its own/);
    run({ action: "publish", ...base, questions: [{ ...next, id: "table" }], answers });
    expect(notes()).toEqual(["Answered: Postgres only. (question: Should we add Pinecone as a second datastore?)"]);
  });
});

describe("a question cleared without an answer", () => {
  const two = { ...base, questions: [...base.questions, { id: "docs", text: "Do we ship the docs in French?", options: [] }] };

  it("is named in the reply until its answer comes, which may be a later call", async () => {
    run({ action: "publish", ...two });
    expect(run({ action: "publish", ...two, tasks: [] }).clearedWithoutAnswer).toBeUndefined();
    const out = run({ action: "publish", ...base, questions: [], answers: [{ id: "store", answer: "Postgres only." }] });
    expect(out.clearedWithoutAnswer).toEqual(["docs"]);
    // Named once, by the call that cleared it.
    expect(run({ action: "publish", ...base, title: "Store", questions: [] }).clearedWithoutAnswer).toBeUndefined();
    const late = run({ action: "patch", id: "search-store", answers: [{ id: "docs", answer: "No, English only." }] });
    expect(late.savedAnswers).toEqual([{ questionId: "docs", saved: "private" }]);
    expect(late.clearedWithoutAnswer).toBeUndefined();
    expect(notes()).toContain("Answered: No, English only. (question: Do we ship the docs in French?)");
    expect(await memories()).toEqual([]);
  });

  it("over MCP comes with the way to keep it, for an agent that does not know answers yet", async () => {
    const { ANSWER_HINT } = await import("../lib/mcp-answers");
    cc.runTasksMcp(ME, { action: "publish", id: "search-store", record: base }, ORIGIN);
    const cleared = cc.runTasksMcp(ME, { action: "patch", id: "search-store", record: { questions: [{ id: "store", remove: true }] } }, ORIGIN);
    expect(cleared).toEqual({ id: "search-store", seq: 2, clearedWithoutAnswer: ["store"], answerHint: ANSWER_HINT });
    // What the hint says works as written, and shares nothing.
    const record = JSON.parse(ANSWER_HINT.slice(ANSWER_HINT.indexOf("{"), ANSWER_HINT.lastIndexOf("}") + 1).replace("<question>", "store"));
    const kept = cc.runTasksMcp(ME, { action: "patch", id: "search-store", record }, ORIGIN) as { savedAnswers: Saved[]; answerHint?: string };
    expect(kept.savedAnswers).toEqual([{ questionId: "store", saved: "private" }]);
    expect(kept.answerHint).toBeUndefined();
    expect(await memories()).toEqual([]);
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
