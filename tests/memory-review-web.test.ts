import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The optional maintainer review page (app/memory/review) and its buttons
 * (POST /memory/[id]/review, lib/review-web.ts): maintainers only, a note on every action, the
 * same rules as an agent (no confirm of your own memory), and every action in the history. Anyone
 * else signed in sees only "Waiting for you" (tests/self-healing-web.test.ts).
 */

let dataDir: string;
const MAINT = "mia.m@example.com";
const BOB = "bob.b@example.com";

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-memory-review-web-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.BAB_TRUST_PROXY_IDENTITY = "1";
  process.env.BAB_MAINTAINERS = MAINT;
  vi.resetModules();
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_TRUST_PROXY_IDENTITY;
  delete process.env.BAB_MAINTAINERS;
  vi.doUnmock("next/headers");
  vi.resetModules();
});

function signedIn(as: "maint" | "bob") {
  const h =
    as === "maint"
      ? { host: "localhost:4310", "x-auth-request-user": "proxy-mia", "x-auth-request-email": "mmia@example.com", "x-auth-request-preferred-username": "Mia M" }
      : { host: "localhost:4310", "x-auth-request-user": "proxy-bob", "x-auth-request-email": "bbob@example.com", "x-auth-request-preferred-username": "Bob B" };
  vi.doMock("next/headers", () => ({ headers: async () => new Headers(h) }));
}

async function link(as: "maint" | "bob") {
  const { linkForTests } = await import("./link-helper");
  await linkForTests(as === "maint" ? "proxy-mia" : "proxy-bob", as === "maint" ? MAINT : BOB);
}

async function seed(authorId = BOB) {
  const { upsertUser } = await import("../lib/users");
  upsertUser({ id: MAINT, email: MAINT, name: "Mia M", roles: [] });
  upsertUser({ id: BOB, email: BOB, name: "Bob B", roles: [] });
  const { create } = await import("../lib/learnings");
  return create({ authorId, title: "Webhook signatures use SHA-1", body: "The provider signs with HMAC-SHA1.", confirmNotDuplicate: true });
}

async function review(id: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const { POST } = await import("../app/memory/[id]/review/route");
  return POST(
    new Request(`http://localhost:4310/memory/${id}/review`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", host: "localhost:4310", origin: "http://localhost:4310", ...headers },
      body: new URLSearchParams(fields).toString(),
    }),
    { params: Promise.resolve({ id }) },
  );
}

const steps = (lines: number) => Array.from({ length: lines }, (_, i) => `- Step ${i + 1} of the runbook`).join("\n");

/** A memory flagged by a colleague, so it is the open one on the Review page. */
async function seedFlagged(body: string) {
  const { create, flag } = await import("../lib/learnings");
  const { upsertUser } = await import("../lib/users");
  upsertUser({ id: MAINT, email: MAINT, name: "Mia M", roles: [] });
  upsertUser({ id: BOB, email: BOB, name: "Bob B", roles: [] });
  const l = create({ authorId: BOB, title: "A runbook", body, confirmNotDuplicate: true });
  flag(l.id, MAINT, "mcp", "Step 2 is gone");
}

async function renderReview(query: { review?: string; list?: string } = {}) {
  const { renderToReadableStream } = await import("react-dom/server.edge");
  const { default: ReviewPage } = await import("../app/memory/review/page");
  const node = await ReviewPage({ searchParams: Promise.resolve(query) });
  return new Response(await renderToReadableStream(node as never)).text();
}

async function history(id: string) {
  const { trustHistory } = await import("../lib/trust");
  return trustHistory(id);
}

describe("the text of a memory on the Review page", () => {
  it("a long one shows its start, with the rest one click away and in the page", async () => {
    signedIn("maint");
    await seedFlagged(steps(30));
    await link("maint");
    const html = await renderReview();
    expect(html).toContain("Step 30 of the runbook");
    // The control comes after the text and before the form.
    expect(html).toMatch(/Step 30 of the runbook[\s\S]*<summary><span[^>]*>Show the whole text<\/span><span[^>]*>Show less<\/span><\/summary><\/details>[\s\S]*name="note"/);
  });

  it("a short one has nothing to open", async () => {
    signedIn("maint");
    await seedFlagged(steps(12));
    await link("maint");
    const html = await renderReview();
    expect(html).toContain("Step 12 of the runbook");
    expect(html).not.toContain("Show the whole text");
  });

  it("counts what a reader sees: a long line of code is one line, and a link does not show its address", async () => {
    signedIn("maint");
    await seedFlagged(["Run this:", "```", "x".repeat(1700), "```", `See [the runbook](https://example.com/${"a".repeat(1700)}).`].join("\n"));
    await link("maint");
    const html = await renderReview();
    expect(html).toContain("the runbook</a>");
    expect(html).not.toContain("Show the whole text");
  });
});

describe("POST /memory/[id]/review", () => {
  it("confirms with the note, as the maintainer, and records it in the history", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    const res = await review(l.id, { action: "confirm", note: "Checked against the provider docs" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:4310/memory/review?review=confirmed#queue");
    const h = await history(l.id);
    expect(h[0]).toMatchObject({ kind: "confirm", actorName: "Mia M", note: "Checked against the provider docs", byAuthor: false });
  });

  it("says so when a repeat confirm within 30 days changed nothing", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    await review(l.id, { action: "confirm", note: "First check" });
    expect((await review(l.id, { action: "confirm", note: "Second check" })).headers.get("location")).toContain("review=recent");
    expect((await history(l.id)).map((e) => e.note)).toEqual(["First check"]);
  });

  it("takes a flagged memory off the Flagged list once the maintainer keeps it", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: "cid.c@example.com", email: "cid.c@example.com", name: "Cid C", roles: [] });
    const { flag } = await import("../lib/learnings");
    flag(l.id, "cid.c@example.com", "mcp", "Provider moved to SHA-256");
    const { reviewQueue } = await import("../lib/trust");
    expect(reviewQueue().flagged.items.map((i) => i.id)).toEqual([l.id]);
    await review(l.id, { action: "keep", note: "Old API still signs with SHA-1" });
    const q = reviewQueue();
    expect(q.flagged).toEqual({ items: [], total: 0 });
    expect(q.unchecked).toEqual({ items: [], total: 0 });
  });

  it("answers a flag that came after the maintainer's own confirm", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    await review(l.id, { action: "confirm", note: "First check" });
    const { getDb } = await import("../lib/db");
    getDb().prepare("UPDATE votes SET created_at = datetime('now', '-2 days') WHERE learning_id = ?").run(l.id);
    const { flag } = await import("../lib/learnings");
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: "cid.c@example.com", email: "cid.c@example.com", name: "Cid C", roles: [] });
    flag(l.id, "cid.c@example.com", "mcp", "Provider moved to SHA-256");
    getDb().prepare("UPDATE votes SET created_at = datetime('now', '-1 days') WHERE learning_id = ? AND kind = 'flag'").run(l.id);
    const { reviewQueue } = await import("../lib/trust");
    expect(reviewQueue().flagged.total).toBe(1);
    expect((await review(l.id, { action: "confirm", note: "Still SHA-1" })).headers.get("location")).toContain("review=confirmed");
    expect(reviewQueue().flagged.total).toBe(0);
  });

  it("goes back to the list it came from, and ignores one it does not know", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    expect((await review(l.id, { action: "confirm", note: "ok", list: "unchecked" })).headers.get("location")).toBe(
      "http://localhost:4310/memory/review?review=confirmed&list=unchecked#queue",
    );
    expect((await review(l.id, { action: "confirm", note: "ok", list: "https://evil.example.com" })).headers.get("location")).toBe(
      "http://localhost:4310/memory/review?review=recent#queue",
    );
  });

  it("retires and keeps with a note", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    expect((await review(l.id, { action: "retire", note: "Provider moved to SHA-256" })).headers.get("location")).toContain("review=retired");
    const { getById } = await import("../lib/learnings");
    expect(getById(l.id)!.status).toBe("archived");
    expect((await review(l.id, { action: "keep", note: "Old API still uses it" })).headers.get("location")).toContain("review=kept");
    expect(getById(l.id)!.status).toBe("active");
    expect((await history(l.id)).map((e) => e.kind)).toEqual(["restore", "retire"]);
  });

  it("needs a note, and refuses one that is too long", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    expect((await review(l.id, { action: "confirm", note: "  " })).headers.get("location")).toContain("review=note");
    expect((await review(l.id, { action: "confirm", note: "x".repeat(301) })).headers.get("location")).toContain("review=long");
    expect((await review(l.id, { action: "approve", note: "ok" })).headers.get("location")).toContain("review=invalid");
    expect(await history(l.id)).toEqual([]);
  });

  it("refuses a maintainer's confirm of their own memory", async () => {
    signedIn("maint");
    const l = await seed(MAINT);
    await link("maint");
    expect((await review(l.id, { action: "confirm", note: "I wrote it, it is right" })).headers.get("location")).toContain("review=own");
    expect(await history(l.id)).toEqual([]);
  });

  it("starts the check clock again on the maintainer's own memory, until a colleague's turn comes", async () => {
    signedIn("maint");
    await seed(MAINT);
    await link("maint");
    const { create } = await import("../lib/learnings");
    const { getDb } = await import("../lib/db");
    const { reviewQueue } = await import("../lib/trust");
    const price = create({ authorId: MAINT, title: "The seat price is 12", body: "Per month.", checkBy: "person", tags: ["sales"], confirmNotDuplicate: true });
    const old = () => getDb().prepare("UPDATE learnings SET created_at = datetime('now', '-200 days'), checked_at = NULL WHERE id = ?").run(price.id);
    old();
    expect(reviewQueue(MAINT).due.total).toBe(1);
    expect((await review(price.id, { action: "recheck", note: "The price list", list: "due" })).headers.get("location")).toContain("review=rechecked&list=due");
    expect(reviewQueue(MAINT)).toMatchObject({ due: { total: 0 }, unchecked: { total: 0 } });
    expect((await history(price.id)).map((e) => [e.kind, e.byAuthor])).toEqual([["recheck_yes", true]]);
    old();
    expect((await review(price.id, { action: "recheck", note: "The price list" })).headers.get("location")).toContain("review=rechecked");
    // A colleague who uses BAB and marked it helpful can be asked now, so a third Yes in a row is theirs.
    const { vote } = await import("../lib/learnings");
    vote(price.id, BOB, "helpful", "ui");
    old();
    expect((await review(price.id, { action: "recheck", note: "The price list" })).headers.get("location")).toContain("review=streak");
    expect(reviewQueue(MAINT).due.total).toBe(1);
  });

  it("is a 404 for anyone who is not a maintainer, and for nobody signed in", async () => {
    signedIn("bob");
    const l = await seed(MAINT);
    await link("bob");
    expect((await review(l.id, { action: "confirm", note: "Looks right" })).status).toBe(404);
    expect(await history(l.id)).toEqual([]);
  });

  it("refuses a cross-site post", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    const res = await review(l.id, { action: "confirm", note: "ok" }, { origin: "https://evil.example.com" });
    expect(res.status).toBe(403);
    expect(await history(l.id)).toEqual([]);
  });
});

describe("GET /memory/review", () => {
  it("shows a maintainer an unchecked memory with its text and the two buttons", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    const html = await renderReview({ review: "confirmed" });
    expect(html).toContain("Review memories");
    expect(html).toContain(`/memory/${l.id}/review`);
    expect(html).toContain("Webhook signatures use SHA-1");
    expect(html).toContain("The provider signs with HMAC-SHA1.");
    expect(html).toMatch(/value="confirm"[^>]*>It is right</);
    expect(html).toMatch(/value="retire"[^>]*>Retire it</);
    expect(html).toContain("Marked as right. Your note is in the memory&#x27;s validation history.");
  });

  it("offers a button that does something on the maintainer's own memory, and none on an unchecked one", async () => {
    signedIn("maint");
    const l = await seed(MAINT);
    await link("maint");
    const unchecked = await renderReview({ list: "unchecked" });
    expect(unchecked).not.toContain(`/memory/${l.id}/review`);
    expect(unchecked).toContain("a colleague checks those");
    const { getDb } = await import("../lib/db");
    getDb().prepare("UPDATE learnings SET created_at = datetime('now', '-200 days') WHERE id = ?").run(l.id);
    expect(await renderReview({ list: "due" })).toMatch(/value="recheck"[^>]*>It is right</);
    const { flag } = await import("../lib/learnings");
    flag(l.id, BOB, "mcp", "Provider moved to SHA-256");
    const flagged = await renderReview({ list: "flagged" });
    expect(flagged).toMatch(/value="keep"[^>]*>It is right</);
    expect(flagged).not.toContain('value="confirm"');
  });

  it("shows why a memory is flagged: every open reason, its evidence and who said it", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: "cid.c@example.com", email: "cid.c@example.com", name: "Cid C", roles: [] });
    const { flag } = await import("../lib/learnings");
    flag(l.id, "cid.c@example.com", "mcp", "Provider moved to <b>SHA-256</b>", { failure: "api_error", saw: "a rejected webhook" });
    const html = await renderReview();
    expect(html).toContain("Why it is flagged");
    expect(html).toContain("Provider moved to &lt;b&gt;SHA-256&lt;/b&gt;");
    expect(html).toContain("Evidence: failure api error; saw a rejected webhook");
    expect(html).toMatch(/Cid C, (just now|\d+ (second|minute)s? ago)/);
  });

  it("shows one list at a time, starting with the first that is not empty, and counts them all", async () => {
    signedIn("maint");
    const l = await seed();
    await link("maint");
    const { create, flag } = await import("../lib/learnings");
    const other = create({ authorId: BOB, title: "Retry queue drains at noon", body: "It drains once a day.", confirmNotDuplicate: true });
    const first = await renderReview();
    expect(first).toMatch(/aria-current="page"[^>]*href="\/memory\/review\?list=unchecked#queue"|href="\/memory\/review\?list=unchecked#queue"[^>]*aria-current="page"/);
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: "cid.c@example.com", email: "cid.c@example.com", name: "Cid C", roles: [] });
    flag(l.id, "cid.c@example.com", "mcp", "Provider moved to SHA-256");
    const flagged = await renderReview();
    expect(flagged).toContain(`/memory/${l.id}/review`);
    expect(flagged).not.toContain(`/memory/${other.id}/review`);
    const tabs = [...flagged.replaceAll("<!-- -->", "").matchAll(/list=(\w+)#queue"[^>]*>[^<]*<span[^>]*>([\d,]+)<\/span>/g)].map((m) => [m[1], m[2]]);
    expect(tabs).toEqual([["flagged", "1"], ["due", "0"], ["unchecked", "1"]]);
    const unchecked = await renderReview({ list: "unchecked" });
    expect(unchecked).toContain(`/memory/${other.id}/review`);
    expect(unchecked).not.toContain(`/memory/${l.id}/review`);
    expect(unchecked).toContain('name="list" value="unchecked"');
    expect(await renderReview({ list: "due" })).toContain("Nothing is due a check.");
    expect(await renderReview({ list: "everything" })).toContain(`/memory/${l.id}/review`);
  });

  it("ignores an unknown ?review= code", async () => {
    signedIn("maint");
    await seed();
    await link("maint");
    const html = await renderReview({ review: "<b>pwned</b>" });
    expect(html).not.toContain("pwned");
  });

  it("shows anyone else only Waiting for you, without the maintainer sections", async () => {
    signedIn("bob");
    await seed();
    await link("bob");
    const html = await renderReview();
    expect(html).toContain("Waiting for you (0)");
    expect(html).toContain("Nothing waits for you.");
    expect(html).not.toContain("For maintainers");
    expect(html).not.toContain("Never checked");
    expect(html).not.toContain("It is right");
  });

  it("is a 404 for nobody signed in", async () => {
    vi.doMock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:4310" }) }));
    await seed();
    await expect(renderReview()).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });
});
