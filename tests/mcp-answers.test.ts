import { describe, it, expect } from "vitest";
import * as A from "../lib/mcp-answers";
import type { LearningRow } from "../lib/types";

const ANA = "ana@example.com";
const BEN = "ben@example.com";
const URL = "https://bab.example.com/memory/m1";
// Built at runtime: masking leaves example.com alone, and the repository holds no other address.
const CUSTOMER_MAIL = ["jane.doe", "customer-corp.com"].join("@");

const ROW: LearningRow = {
  id: "m1",
  author_id: ANA,
  title: "Export needs the region",
  body: "Pass the region, or the invoice export skips VAT lines.",
  tags: '["billing"]',
  repo: null,
  project: "billing",
  confidence: "high",
  status: "active",
  expires_at: null,
  expires_explicit: 0,
  last_accessed_at: "2026-01-05 08:00:00",
  access_days: 3,
  supersedes_id: null,
  score: 2,
  kind: "learning",
  source: "native",
  source_url: null,
  source_version: null,
  model: null,
  applies_to: "[]",
  aliases: '["export without VAT"]',
  pinned: 0,
  pinned_by: null,
  pinned_at: null,
  created_at: "2026-01-01 08:00:00",
  updated_at: "2026-01-02 08:00:00",
  check_by: "agent",
  check_every_days: null,
  checked_at: null,
  disputed_at: null,
  dispute_kind: null,
};

const FLAGS = [
  { by: "Ben", at: "2026-01-04 08:00:00", note: "The region comes from the account now", evidence: { where: "the release notes" } },
  { by: "Cid", at: "2026-01-03 08:00:00", note: null },
];

const HIT = {
  ...ROW,
  ageDays: 0,
  expiresInDays: null,
  appliesTo: [],
  snippet: "Pass the <mark>region</mark>",
  matchedTerms: "2/2",
  authorName: "Ana",
  standing: "fair" as const,
  standingReason: "2 helpful",
  trust: "2 checks",
  freshness: "fresh" as const,
  checkBy: "agent" as const,
  url: URL,
};

describe("a search result", () => {
  it("holds what an agent can act on, and nothing empty, twice or internal", () => {
    expect(A.searchResult(HIT)).toEqual({
      id: "m1",
      title: ROW.title,
      body: ROW.body,
      kind: "learning",
      tags: ["billing"],
      project: "billing",
      ageDays: 0,
      standing: "fair",
      standingReason: "2 helpful",
      confidence: "high",
      trust: "2 checks",
      freshness: "fresh",
      checkBy: "agent",
      matchedTerms: "2/2",
      author_id: ANA,
      authorName: "Ana",
      url: URL,
    });
  });

  it("says everything that is not the default, with the warning right after the title", () => {
    const out = A.searchResult({
      ...HIT,
      stale: "Saved a year ago.",
      verify: true,
      own: true,
      status: "archived",
      pinned: 1,
      source: "confluence",
      source_url: "https://wiki.example.com/1",
      source_version: 4,
      expiresInDays: -2,
      supersededBy: "m2",
      appliesTo: ["node"],
      stackMismatch: true,
      stackHint: "for node",
      model: "model-1",
    });
    expect(Object.keys(out).slice(0, 3)).toEqual(["id", "title", "stale"]);
    expect(out).toMatchObject({
      verify: true,
      own: true,
      status: "archived",
      pinned: true,
      source: "confluence",
      source_url: "https://wiki.example.com/1",
      source_version: 4,
      expiresInDays: -2,
      supersededBy: "m2",
      appliesTo: ["node"],
      stackMismatch: true,
      stackHint: "for node",
      model: "model-1",
    });
  });

  it("gives the reasons of a flagged memory before its text", () => {
    const out = A.searchResult({ ...HIT, freshnessWarning: "Someone flagged this as wrong.", openFlags: FLAGS });
    expect(Object.keys(out).slice(0, 5)).toEqual(["id", "title", "freshnessWarning", "openFlags", "body"]);
    expect(out.openFlags).toEqual([FLAGS[0], { by: "Cid", at: "2026-01-03 08:00:00" }]);
  });

  it("reads the labels of a house rule from its row", () => {
    const { appliesTo: _none, ...rule } = HIT;
    void _none;
    expect(A.searchResult({ ...rule, applies_to: '["docker"]', flags: 0, scope: "_general" })).toMatchObject({ appliesTo: ["docker"], flags: 0, scope: "_general" });
  });

  it("costs little beside its own text: a new column must not reach agents unnoticed", () => {
    const out = JSON.stringify(A.searchResult(HIT));
    expect(out.length - ROW.title.length - ROW.body.length).toBeLessThan(420);
  });
});

describe("text that masking changed", () => {
  const mail = CUSTOMER_MAIL;

  it("a save gives back each changed text, and says so when only a tag or repo changed", () => {
    const sent = { title: ROW.title, body: ROW.body, aliases: ["export without VAT"], tags: ["billing"], repo: undefined, project: "billing" };
    expect(A.learnedMemory(ROW, sent)).toEqual({ learning: A.savedMemory(ROW) });
    const masked = A.learnedMemory({ ...ROW, aliases: '["mail [redacted-email]"]' }, { ...sent, aliases: ["mail " + mail] });
    expect(masked).toMatchObject({ learning: { aliases: ["mail [redacted-email]"] }, maskedHint: A.MASKED_HINT });
    expect(masked.learning).not.toHaveProperty("body");
    expect(A.learnedMemory(ROW, { ...sent, tags: ["x " + mail] })).toHaveProperty("maskedHint");
    expect(A.learnedMemory(ROW, { ...sent, body: "Ask " + mail }).learning).toMatchObject({ body: ROW.body });
  });

  it("trimmed spaces and line ends are no change", () => {
    expect(A.learnedMemory(ROW, { title: ROW.title, body: `  ${ROW.body}\r\n` })).not.toHaveProperty("maskedHint");
  });

  it("a send gives back a masked request, and says so for a masked subject", () => {
    const request = { kind: "review-pr", goal: "Call [redacted-email]", ref: "PR 7" };
    const sentOne = { thread: THREAD, message: { ...MESSAGE, request }, delivery: { page: "none" as const, note: "Sent." }, recipients: [] };
    const out = A.sentMessage(sentOne, { subject: "Export", body: "Hi", request: { ...request, goal: "Call " + mail } });
    expect(out).toMatchObject({ message: { id: "x1", request }, maskedHint: A.MASKED_HINT });
    expect(out.message).not.toHaveProperty("body");
    const subject = A.sentMessage(sentOne, { subject: "About " + mail, body: "Hi", request });
    expect(subject).toMatchObject({ thread: { subject: "Export" }, message: { id: "x1" }, maskedHint: A.MASKED_HINT });
    expect(subject.message).not.toHaveProperty("request");
  });
});

describe("a saved memory", () => {
  it("says how it stands now, not its text", () => {
    expect(A.savedMemory(ROW)).toEqual({ id: "m1", title: ROW.title, status: "active", kind: "learning", project: "billing", tags: ["billing"], confidence: "high", score: 2, check_by: "agent" });
    expect(A.savedMemory({ ...ROW, supersedes_id: "m0", expires_at: "2026-02-01", pinned: 1 })).toMatchObject({ supersedes_id: "m0", expires_at: "2026-02-01", pinned: true });
  });
});

const PEOPLE = [
  { id: ANA, name: "Ana", email: ANA },
  { id: BEN, name: null, email: "ben.b@example.com" },
];
const THREAD = { id: "t1", subject: "Export", created_by: ANA, created_at: "2026-01-01 08:00:00", lease_json: null };
const MESSAGE = { id: "x1", thread_id: "t1", from_id: ANA, to_id: BEN, body: "Hi", read_at: null, created_at: "2026-01-01 08:00:00", kind: "human" as const, request: null };

describe("the inbox", () => {
  it("keeps the names the plugin's panel reads, and says an address once", () => {
    const line = A.inboxLine({ thread: THREAD, participants: PEOPLE, unreadCount: 1, lastMessage: { ...MESSAGE, request: { kind: "review-pr", goal: "Look at it" } } });
    expect(line).toEqual({
      thread: { id: "t1", subject: "Export" },
      participants: [{ id: ANA, name: "Ana" }, { id: BEN, email: "ben.b@example.com" }],
      unreadCount: 1,
      lastMessage: { id: "x1", from_id: ANA, to_id: BEN, created_at: MESSAGE.created_at, request: { kind: "review-pr", goal: "Look at it" }, body: "Hi" },
    });
  });

  it("gives an unread message whole and the start of a read one", () => {
    const body = "word ".repeat(200).trim();
    const line = (unreadCount: number) => A.inboxLine({ thread: THREAD, participants: PEOPLE, unreadCount, lastMessage: { ...MESSAGE, body } }).lastMessage;
    expect(line(1)).toMatchObject({ body });
    expect(line(1)).not.toHaveProperty("cut");
    expect(line(0).cut).toBe(true);
    expect(line(0).body!.length).toBeLessThanOrEqual(A.READ_PREVIEW_CHARS + 1);
    expect(body.startsWith(line(0).body!.replace(/…$/, ""))).toBe(true);
  });

  it("cuts before an emoji that sits on the edge, not through it", () => {
    const body = "a".repeat(A.READ_PREVIEW_CHARS - 1) + "\u{1F600}" + "b".repeat(50);
    const out = A.inboxLine({ thread: THREAD, participants: PEOPLE, unreadCount: 0, lastMessage: { ...MESSAGE, body } }).lastMessage.body;
    expect(out).toBe("a".repeat(A.READ_PREVIEW_CHARS - 1) + "…");
  });

  it("opens a thread with who wrote, when, and who has read it", () => {
    const recipients = [{ id: BEN, name: "Ben", readAt: null }];
    const out = A.openedThread({ thread: THREAD, messages: [{ ...MESSAGE, recipients }] }, PEOPLE, (id) => (id === ANA ? "Ana" : null));
    expect(out.messages).toEqual([{ id: "x1", from_id: ANA, fromName: "Ana", created_at: MESSAGE.created_at, body: "Hi", recipients }]);
  });

  it("answers a send with where it went, and with the text only when it was masked", () => {
    const to = (id: string, page: "none" | "connected") => ({ id, name: null, delivery: { page, note: "Sent." } });
    const one = { thread: THREAD, message: MESSAGE, delivery: { page: "none" as const, note: "Sent." }, recipients: [to(BEN, "none")] };
    expect(A.sentMessage(one, { body: "Hi" })).toEqual({ thread: { id: "t1", subject: "Export" }, message: { id: "x1" }, recipients: [{ id: BEN }], delivery: { page: "none", note: "Sent." } });
    expect(A.sentMessage(one, { body: "Hi " + CUSTOMER_MAIL })).toMatchObject({ message: { id: "x1", body: "Hi" }, maskedHint: A.MASKED_HINT });
    // In a group each person's page says who can see it now.
    expect(A.sentMessage({ ...one, recipients: [to(ANA, "connected"), to(BEN, "none")] }, { body: "Hi" }).recipients).toEqual([{ id: ANA, page: "connected" }, { id: BEN, page: "none" }]);
  });
});

describe("BAB Tasks", () => {
  const RECORD = {
    v: 1 as const,
    id: "billing-export",
    title: "Billing export",
    area: null,
    key: null,
    state: "active" as const,
    kind: "project" as const,
    cadence: null,
    deadline: null,
    priority: null,
    tasks: [{ id: "t1", text: "Build", status: "done" as const, startedAt: "2026-01-01T08:00:00.000Z", finishedAt: "2026-01-02T08:00:00.000Z" }],
    questions: [
      { id: "q1", text: "Which months?", options: [], askedAt: "2026-01-02T08:00:00.000Z", clearedAt: null, session: "s1" },
      { id: "q0", text: "Which format?", options: ["CSV"], askedAt: "2026-01-01T08:00:00.000Z", clearedAt: "2026-01-02T08:00:00.000Z", session: "s1" },
    ],
    health: null,
    links: [],
    source: { machine: null, session: "s1" },
    updatedAt: "2026-01-02T08:00:00.000Z",
    seq: 4,
    publishedBy: "token",
    writers: [{ session: "s1", at: "2026-01-02T08:00:00.000Z" }],
  };

  it("list with an id: what a publish takes, the seq, what needs attention and which questions were cleared", () => {
    expect(A.tasksAnswer("list", { ...RECORD, silent: false, overdue: false, twoWriters: true, openQuestions: 1, progress: 100 })).toEqual({
      v: 1,
      id: "billing-export",
      title: "Billing export",
      state: "active",
      kind: "project",
      tasks: [{ id: "t1", text: "Build", status: "done" }],
      questions: [{ id: "q1", text: "Which months?", askedAt: "2026-01-02T08:00:00.000Z" }],
      clearedQuestionIds: ["q0"],
      source: { session: "s1" },
      seq: 4,
      updatedAt: "2026-01-02T08:00:00.000Z",
      twoWriters: true,
      progress: 100,
    });
  });

  it("list: one short line per initiative, the totals as they are", () => {
    const line = { id: "a", title: "A", area: null, state: "active", kind: "project", priority: null, seq: 1, updatedAt: "2026-01-02T08:00:00.000Z", expiresInDays: 30, openQuestions: 0, staleQuestions: 0, silent: false, overdue: false };
    const out = A.tasksAnswer("list", { initiatives: [line, { ...line, id: "b", kind: "recurring", openQuestions: 2, overdue: true }], lastPush: null });
    expect(out).toEqual({
      initiatives: [
        { id: "a", title: "A", state: "active", seq: 1, updatedAt: line.updatedAt, expiresInDays: 30 },
        { id: "b", title: "A", state: "active", kind: "recurring", seq: 1, updatedAt: line.updatedAt, expiresInDays: 30, openQuestions: 2, overdue: true },
      ],
      lastPush: null,
    });
  });

  it("list: counts the finished projects, and lists them only when all are finished", () => {
    const AT = "2026-01-02T08:00:00.000Z";
    const listed = (...cards: string[]) => {
      const initiatives = cards.map((c, i) => ({ id: `i${i}`, title: "A", state: c.split(" ")[0], kind: c.endsWith(" upkeep") ? "recurring" : "project" }));
      return A.tasksAnswer("list", { initiatives, lastPush: AT }) as { initiatives: { id: string }[]; done?: number; doneHint?: string; hint?: string };
    };
    const ids = (...cards: string[]) => listed(...cards).initiatives.map((i) => i.id);
    expect(listed("active", "done", "parked", "done")).toEqual({
      initiatives: [
        { id: "i0", title: "A", state: "active" },
        { id: "i2", title: "A", state: "parked" },
      ],
      done: 2,
      doneHint: A.DONE_HINT,
      lastPush: AT,
    });
    expect(listed("active")).toEqual({ initiatives: [{ id: "i0", title: "A", state: "active" }], lastPush: AT });
    // A scheduled run finds its card here, also a finished one.
    expect(listed("active", "done upkeep", "done")).toMatchObject({ initiatives: [{ id: "i0" }, { id: "i1", state: "done", kind: "recurring" }], done: 1 });
    // All finished: that is no first use, so they are listed.
    expect(ids("done")).toEqual(["i0"]);
    expect(ids("done", "done upkeep")).toEqual(["i0", "i1"]);
    // An empty list is a first use only when there is no initiative in any state.
    expect(listed()).toEqual({ initiatives: [], hint: A.NONE_HINT, lastPush: AT });
    expect(A.tasksAnswer("list", { initiatives: [], lastPush: null })).toEqual({ initiatives: [], lastPush: null });
  });

  it("publish and patch: the new seq and the questions still open", () => {
    const questions = RECORD.questions.map(({ id, askedAt, clearedAt }) => ({ id, askedAt, clearedAt }));
    expect(A.tasksAnswer("patch", { id: "billing-export", seq: 5, questions, logged: "e1" })).toEqual({ id: "billing-export", seq: 5, openQuestionIds: ["q1"], logged: true });
    expect(A.tasksAnswer("publish", { id: "billing-export", seq: 5, questions: [], dismissed: ["q9"], unchanged: true })).toEqual({ id: "billing-export", seq: 5, dismissed: ["q9"], unchanged: true });
    // A question cleared without its answer: the reply says how to still keep it.
    expect(A.tasksAnswer("patch", { id: "billing-export", seq: 6, questions: [], clearedWithoutAnswer: ["q1"] })).toEqual({ id: "billing-export", seq: 6, clearedWithoutAnswer: ["q1"], answerHint: A.ANSWER_HINT });
  });

  it("leaves every other action's answer alone", () => {
    expect(A.tasksAnswer("remove", { removed: false })).toEqual({ removed: false });
  });
});
