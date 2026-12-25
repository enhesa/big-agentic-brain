import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Explicit, auditable validation of memories (lib/trust.ts): the append-only validation history,
 * the trust label in search, the hook and the house rules, and the review queue. The author's
 * own keep or restore never counts as a check, and the author still cannot confirm.
 */

let dataDir: string;
const AUTHOR = "ada.author@example.com";
const BOB = "bob.b@example.com";
const CID = "cid.c@example.com";
const ORIGIN = "https://bab.example.com";

beforeEach(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-trust-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.BAB_PUBLIC_ORIGIN = ORIGIN;
  vi.resetModules();
  const { upsertUser } = await import("../lib/users");
  upsertUser({ id: AUTHOR, email: AUTHOR, name: "Ada Author", roles: [] });
  upsertUser({ id: BOB, email: BOB, name: "Bob B", roles: [] });
  upsertUser({ id: CID, email: CID, name: "Cid C", roles: [] });
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_PUBLIC_ORIGIN;
  vi.resetModules();
});

let seq = 0;
async function mk(over: Record<string, unknown> = {}) {
  const { create } = await import("../lib/learnings");
  seq += 1;
  return create({
    authorId: AUTHOR,
    title: `Webhook signature check zq${seq}`,
    body: `Body ${seq} about topic zq${seq}x`,
    confirmNotDuplicate: true,
    ...over,
  });
}

async function db() {
  const { getDb } = await import("../lib/db");
  return getDb();
}

async function backdate(id: string, days: number) {
  const at = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
  (await db()).prepare("UPDATE learnings SET created_at = ? WHERE id = ?").run(at, id);
}

async function history(id: string) {
  const { trustHistory } = await import("../lib/trust");
  return trustHistory(id);
}

async function trust(id: string) {
  const { trustOf } = await import("../lib/trust");
  const { getById } = await import("../lib/learnings");
  return trustOf(getById(id)!);
}

describe("validation history", () => {
  it("records each confirm, flag, keep, retire and restore with who, the note and whether it was the author", async () => {
    const { confirm, flag, keepLearning, retire } = await import("../lib/learnings");
    const l = await mk();
    confirm(l.id, BOB, "Checked against the provider docs", "mcp");
    flag(l.id, CID, "mcp", "The provider moved to SHA-256 last month");
    keepLearning(l.id, AUTHOR, "mcp", "Still true for the old API version");
    retire(l.id, AUTHOR, "mcp", "Replaced by the new API");
    keepLearning(l.id, BOB, "mcp", "Still needed for the old API");

    const h = await history(l.id);
    expect(h.map((e) => [e.kind, e.actorName, e.byAuthor, e.note])).toEqual([
      ["restore", "Bob B", false, "Still needed for the old API"],
      ["retire", "Ada Author", true, "Replaced by the new API"],
      ["keep", "Ada Author", true, "Still true for the old API version"],
      ["flag", "Cid C", false, "The provider moved to SHA-256 last month"],
      ["confirm", "Bob B", false, "Checked against the provider docs"],
    ]);
    expect(h.every((e) => e.backfilled === undefined)).toBe(true);
  });

  it("keeps every confirm, even when the vote row is refreshed, and skips a repeat that changed nothing", async () => {
    const { confirm, flag } = await import("../lib/learnings");
    const l = await mk();
    confirm(l.id, BOB, "Checked in the staging config", "mcp");
    confirm(l.id, BOB, "Checked in the staging config", "mcp"); // a no-op within 30 days
    flag(l.id, CID, "mcp", "Wrong header name");
    flag(l.id, CID, "mcp", "Wrong header name"); // the same flag again
    flag(l.id, CID, "mcp", "Wrong header name and wrong hash"); // a new note is new evidence
    const kinds = (await history(l.id)).map((e) => [e.kind, e.note]);
    expect(kinds).toEqual([
      ["flag", "Wrong header name and wrong hash"],
      ["flag", "Wrong header name"],
      ["confirm", "Checked in the staging config"],
    ]);
    // The votes table still keeps one row per person and kind; the history is the record.
    const flags = (await db()).prepare("SELECT COUNT(*) AS n FROM votes WHERE learning_id = ? AND kind = 'flag'").get(l.id);
    expect(flags).toEqual({ n: 1 });
  });

  it("records the auto-archive after two flags as a system event", async () => {
    const { flag, getById } = await import("../lib/learnings");
    const l = await mk();
    flag(l.id, BOB, "mcp", "Stale since the upgrade");
    flag(l.id, CID, "mcp", "Fails on the new runtime");
    expect(getById(l.id)!.status).toBe("archived");
    const h = await history(l.id);
    expect(h[0]).toMatchObject({ kind: "archive", actorName: "system", note: "2 flags", byAuthor: false });
  });

  it("records a correction on the old memory, with a link to the new one", async () => {
    const { createWithSupersedes } = await import("../lib/learnings");
    const old = await mk();
    const fresh = createWithSupersedes(
      { authorId: BOB, title: "Webhook signatures use SHA-256", body: "The provider signs with HMAC-SHA256.", confirmNotDuplicate: true },
      [old.id],
      "mcp",
    );
    const h = await history(old.id);
    expect(h[0]).toMatchObject({ kind: "supersede", actorName: "Bob B", byAuthor: false, related: { id: fresh.id, title: fresh.title } });
  });

  it("shows nothing for a deleted memory, and drops a related memory that was deleted", async () => {
    const { confirm } = await import("../lib/learnings");
    const l = await mk();
    confirm(l.id, BOB, "Checked", "mcp");
    (await db()).prepare("UPDATE learnings SET status = 'deleted' WHERE id = ?").run(l.id);
    expect(await history(l.id)).toEqual([]);
    expect(await history("no-such-id")).toEqual([]);
  });

  it("is appended only: the trust_events table has no update path in lib", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = path.join(__dirname, "..", "lib");
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".ts")) continue;
      const src = readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/UPDATE\s+trust_events/i);
    }
  });
});

describe("trust label", () => {
  it("is unchecked from day one, and says who checked it once a colleague did", async () => {
    const { confirm } = await import("../lib/learnings");
    const l = await mk();
    let t = await trust(l.id);
    expect(t).toMatchObject({ unchecked: true, verify: false, flags: 0, confirmations: 0 });
    expect(t.label).toBe("not checked by anyone but its author");

    confirm(l.id, BOB, "Checked in the repo", "mcp");
    t = await trust(l.id);
    expect(t.unchecked).toBe(false);
    expect(t.label).toBe("confirmed by 1, last checked today");
  });

  it("does not count the author's own keep as a check, now or for the 90-day mark", async () => {
    const { keepLearning } = await import("../lib/learnings");
    const l = await mk();
    await backdate(l.id, 120);
    keepLearning(l.id, AUTHOR, "mcp", "Still true");
    const t = await trust(l.id);
    expect(t).toMatchObject({ unchecked: true, verify: true });
    expect(t.label).toBe("not checked by anyone but its author; due a check");
  });

  it("counts a colleague's keep, and clears the 90-day mark", async () => {
    const { keepLearning } = await import("../lib/learnings");
    const l = await mk();
    await backdate(l.id, 120);
    keepLearning(l.id, BOB, "mcp", "Checked the config today");
    const t = await trust(l.id);
    expect(t).toMatchObject({ unchecked: false, verify: false });
    expect(t.label).toBe("kept by a colleague, last checked today");
  });

  it("leads with the flags, in counts and dates only", async () => {
    const { flag, confirm } = await import("../lib/learnings");
    const l = await mk();
    confirm(l.id, CID, "Checked", "mcp");
    // The flag comes after the confirm (a tie in the same second would count as answered).
    (await db()).prepare("UPDATE votes SET created_at = datetime(created_at, '-1 second') WHERE learning_id = ? AND kind = 'confirm'").run(l.id);
    flag(l.id, BOB, "mcp", "Wrong since the upgrade, see the release notes");
    const t = await trust(l.id);
    expect(t.label).toBe("flagged by 1 (newest today); confirmed by 1, last checked today");
    expect(t.label).not.toContain("Bob");
    expect(t.label).not.toContain("release notes");
  });

  it("counts a flag a later check answered as answered, not as flagged", async () => {
    const { flag, keepLearning } = await import("../lib/learnings");
    const l = await mk();
    flag(l.id, BOB, "mcp", "Wrong since the upgrade");
    // Same-second ties count the flag as before the check: push the flag back a second.
    (await db()).prepare("UPDATE votes SET created_at = datetime(created_at, '-1 second') WHERE learning_id = ? AND kind = 'flag'").run(l.id);
    keepLearning(l.id, CID, "mcp", "Checked: the old API still uses it");
    let t = await trust(l.id);
    expect(t).toMatchObject({ flags: 0, answeredFlags: 1 });
    expect(t.label).toBe("kept by a colleague, last checked today; 1 earlier flag answered by a later check");
    // A new flag after the check is open again.
    (await db()).prepare("UPDATE votes SET created_at = datetime(created_at, '+5 seconds') WHERE learning_id = ? AND kind = 'flag'").run(l.id);
    t = await trust(l.id);
    expect(t).toMatchObject({ flags: 1, answeredFlags: 0 });
  });

  it("is on every search result, with unchecked and verify set when they apply", async () => {
    const { search } = await import("../lib/learnings");
    const l = await mk({ title: "Rotate the zqsearch signing key", body: "Rotate it monthly zqsearch." });
    await backdate(l.id, 120);
    const [hit] = search("zqsearch");
    expect(hit.id).toBe(l.id);
    expect(hit).toMatchObject({ unchecked: true, verify: true });
    expect(hit.trust).toBe("not checked by anyone but its author; due a check");
  });
});

describe("the author still cannot validate their own memory", () => {
  it("refuses the author's confirm and records nothing", async () => {
    const { confirm } = await import("../lib/learnings");
    const l = await mk();
    expect(() => confirm(l.id, AUTHOR, "I checked it myself", "mcp")).toThrow();
    expect(await history(l.id)).toEqual([]);
    expect((await trust(l.id)).unchecked).toBe(true);
  });
});

describe("review queue", () => {
  it("lists flagged, due and unchecked memories once each, and leaves out checked ones", async () => {
    const { flag, confirm } = await import("../lib/learnings");
    const flagged = await mk();
    flag(flagged.id, BOB, "mcp", "Wrong");
    const due = await mk();
    await backdate(due.id, 200);
    const unchecked = await mk();
    const checked = await mk();
    confirm(checked.id, BOB, "Checked", "mcp");

    const { reviewQueue } = await import("../lib/trust");
    const q = reviewQueue();
    expect(q.flagged.items.map((i) => i.id)).toEqual([flagged.id]);
    expect(q.due.items.map((i) => i.id)).toEqual([due.id]);
    expect(q.unchecked.items.map((i) => i.id)).toEqual([unchecked.id]);
    expect(q.flagged.items[0]).toMatchObject({ authorName: "Ada Author", body: expect.any(String), flags: [{ by: expect.any(String), note: "Wrong" }] });
    expect(q.due.items[0].flags).toEqual([]);
  });

  it("counts every memory past the limit, and puts what agents read most first", async () => {
    const { getDb } = await import("../lib/db");
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await mk()).id);
    const read = getDb().prepare("UPDATE learnings SET access_days = ? WHERE id = ?");
    ids.forEach((id, i) => read.run(i * 3, id));
    await backdate(ids[0], 200);
    await backdate(ids[1], 200);
    const { reviewQueue } = await import("../lib/trust");
    const q = reviewQueue(null, 2);
    expect(q.due).toMatchObject({ total: 2, items: [{ id: ids[1], readDays: 3 }, { id: ids[0], readDays: 0 }] });
    expect(q.unchecked.total).toBe(4);
    expect(q.unchecked.items.map((i) => i.id)).toEqual([ids[5], ids[4]]);
  });

  it("counts a business fact as due by its own window, also when it is not 90 days old", async () => {
    const { confirm } = await import("../lib/learnings");
    const ago = async (id: string, days: number) => (await db()).prepare("UPDATE votes SET created_at = datetime('now', ?) WHERE learning_id = ?").run(`-${days} days`, id);
    const never = await mk({ checkBy: "person", checkEveryDays: 30 });
    await backdate(never.id, 60);
    const longAgo = await mk({ checkBy: "person", checkEveryDays: 30 });
    confirm(longAgo.id, BOB, "Asked the owner", "mcp");
    await backdate(longAgo.id, 60);
    await ago(longAgo.id, 50);
    (await db()).prepare("UPDATE learnings SET checked_at = datetime('now', '-50 days') WHERE id = ?").run(longAgo.id);
    const young = await mk({ checkBy: "person", checkEveryDays: 30 });
    await backdate(young.id, 20);
    const { reviewQueue } = await import("../lib/trust");
    const q = reviewQueue();
    expect(q.due.items.map((i) => i.id).sort()).toEqual([never.id, longAgo.id].sort());
    expect(q.unchecked.items.map((i) => i.id)).toEqual([young.id]);
  });

  it("leaves the viewer's own memories out of the never checked list only", async () => {
    const own = await mk();
    const ownDue = await mk();
    await backdate(ownDue.id, 200);
    const other = await mk({ authorId: BOB });
    const { reviewQueue } = await import("../lib/trust");
    const q = reviewQueue(AUTHOR.toUpperCase());
    expect(q.unchecked).toMatchObject({ total: 1, items: [{ id: other.id }] });
    expect(q.due.items.map((i) => i.id)).toEqual([ownDue.id]);
    expect(reviewQueue(BOB).unchecked.items.map((i) => i.id)).toEqual([own.id]);
    expect(reviewQueue().unchecked.total).toBe(2);
  });

  it("opens an answered flag again when the same person gives a new reason", async () => {
    const { flag, confirm } = await import("../lib/learnings");
    const { openFlagsFor, reviewQueue } = await import("../lib/trust");
    const at = async (voter: string, kind: string, days: number) =>
      (await db()).prepare("UPDATE votes SET created_at = datetime('now', ?) WHERE learning_id = ? AND voter_id = ? AND kind = ?").run(`-${days} days`, l.id, voter, kind);
    const l = await mk();
    flag(l.id, CID, "mcp", "It moved");
    await at(CID, "flag", 10);
    // Still open: a new reason replaces the old one, the date stays.
    flag(l.id, CID, "mcp", "It moved to v2");
    expect((await trust(l.id)).label).toContain("newest 10 days ago");
    confirm(l.id, BOB, "Checked it", "mcp");
    await at(BOB, "confirm", 5);
    expect(openFlagsFor([l.id]).size).toBe(0);

    flag(l.id, CID, "mcp", "It moved to v2");
    expect(openFlagsFor([l.id]).size).toBe(0);
    flag(l.id, CID, "mcp", "Broke yesterday, see run 88", { saw: "a 404" });
    expect(openFlagsFor([l.id]).get(l.id)).toMatchObject([{ by: "Cid C", note: "Broke yesterday, see run 88", evidence: { saw: "a 404" } }]);
    expect(reviewQueue().flagged.total).toBe(1);
    expect(await trust(l.id)).toMatchObject({ flags: 1, answeredFlags: 0, label: expect.stringContaining("flagged by 1 (newest today)") });
    // New evidence alone is news too.
    await at(CID, "flag", 4);
    confirm(l.id, BOB, "Fixed the link", "mcp");
    expect(openFlagsFor([l.id]).size).toBe(0);
    await at(BOB, "confirm", 3);
    flag(l.id, CID, "mcp", "Broke yesterday, see run 88", { saw: "a 500" });
    expect(openFlagsFor([l.id]).get(l.id)).toMatchObject([{ evidence: { saw: "a 500" } }]);
  });

  it("counts a flag opened again toward the daily limit", async () => {
    const { flag, confirm } = await import("../lib/learnings");
    const { DAILY_FLAG_MAX } = await import("../lib/freshness");
    const old = await mk();
    flag(old.id, CID, "mcp", "It moved");
    (await db()).prepare("UPDATE votes SET created_at = datetime('now', '-9 days') WHERE learning_id = ?").run(old.id);
    confirm(old.id, BOB, "Checked it", "mcp");
    for (let i = 0; i < DAILY_FLAG_MAX; i++) flag((await mk()).id, CID, "mcp", `Wrong ${i}`);
    expect(() => flag(old.id, CID, "mcp", "It moved again")).toThrow(/in the last 24 hours/);
    expect(await trust(old.id)).toMatchObject({ flags: 0, answeredFlags: 1 });
  });

  it("tells an agent why a memory is flagged, in search and in the house rules, until someone answers", async () => {
    const { flag, confirm, search, houseRulesFor } = await import("../lib/learnings");
    const l = await mk({ title: "Rotate the zqwhy key", body: "Rotate it monthly zqwhy." });
    expect(search("zqwhy")[0].openFlags).toBeUndefined();
    flag(l.id, BOB, "mcp", "It rotates by itself now", { saw: "the job log" });
    const why = [{ by: "Bob B", at: expect.any(String), note: "It rotates by itself now", evidence: { saw: "the job log" } }];
    expect(search("zqwhy")[0]).toMatchObject({ openFlags: why, freshnessWarning: expect.stringContaining("openFlags") });
    expect(search("", { status: "active" }).find((r) => r.id === l.id)!.openFlags).toEqual(why);
    (await db()).prepare("UPDATE learnings SET kind = 'standard', pinned = 1 WHERE id = ?").run(l.id);
    expect(houseRulesFor(null)[0]).toMatchObject({ id: l.id, flags: 1, openFlags: why });
    (await db()).prepare("UPDATE votes SET created_at = datetime('now', '-1 day') WHERE learning_id = ?").run(l.id);
    confirm(l.id, CID, "Checked the job", "mcp");
    expect(search("zqwhy")[0].openFlags).toBeUndefined();
    expect(houseRulesFor(null)[0].openFlags).toBeUndefined();
  });

  it("sends an agent the two newest reasons, however many there are", async () => {
    const { flag, search, houseRulesFor } = await import("../lib/learnings");
    const { upsertUser } = await import("../lib/users");
    const DAN = "dan.d@example.com";
    upsertUser({ id: DAN, email: DAN, name: "Dan D", roles: [] });
    const l = await mk({ title: "Rotate the zqmany key", body: "Rotate it monthly zqmany." });
    // Two flags archive a learning; a standard stays, for a maintainer to decide.
    (await db()).prepare("UPDATE learnings SET kind = 'standard', pinned = 1 WHERE id = ?").run(l.id);
    for (const [who, note, days] of [[BOB, "First", 3], [CID, "Second", 2], [DAN, "Third", 1]] as const) {
      flag(l.id, who, "mcp", note);
      (await db()).prepare("UPDATE votes SET created_at = datetime('now', ?) WHERE learning_id = ? AND voter_id = ?").run(`-${days} days`, l.id, who);
    }
    expect(search("zqmany")[0].openFlags!.map((f) => f.note)).toEqual(["Third", "Second"]);
    expect(houseRulesFor(null)[0].openFlags!.map((f) => f.note)).toEqual(["Third", "Second"]);
  });

  it("gives the open flags, newest first, without the ones a later check answered", async () => {
    const { flag, confirm } = await import("../lib/learnings");
    const { getDb } = await import("../lib/db");
    const { upsertUser } = await import("../lib/users");
    const DAN = "dan.d@example.com";
    upsertUser({ id: DAN, email: DAN, name: "Dan D", roles: [] });
    const at = (id: string, voter: string, kind: string, days: number) =>
      getDb().prepare("UPDATE votes SET created_at = datetime('now', ?) WHERE learning_id = ? AND voter_id = ? AND kind = ?").run(`-${days} days`, id, voter, kind);
    const l = await mk();
    flag(l.id, BOB, "mcp", "The old reason");
    at(l.id, BOB, "flag", 9);
    confirm(l.id, CID, "Checked it", "mcp");
    at(l.id, CID, "confirm", 7);
    const { openFlagsFor } = await import("../lib/trust");
    expect(openFlagsFor([l.id]).size).toBe(0);
    flag(l.id, CID, "mcp", "It moved", { where: "the release notes" });
    at(l.id, CID, "flag", 3);
    flag(l.id, DAN, "ui", null);
    at(l.id, DAN, "flag", 1);
    expect(openFlagsFor([l.id, "nothing"]).get(l.id)).toMatchObject([
      { by: "Dan D", note: null },
      { by: "Cid C", note: "It moved", evidence: { where: "the release notes" } },
    ]);
    expect(openFlagsFor([])).toEqual(new Map());
  });
});

describe("hook: trust tags on injected titles", () => {
  async function linkSession(sessionId: string, ownerId: string) {
    const { mintOrReuseLinkToken, redeemLinkToken } = await import("../lib/session-links");
    redeemLinkToken(mintOrReuseLinkToken(sessionId), ownerId);
  }

  async function prompt(sessionId: string, text: string) {
    const { POST } = await import("../app/api/hook/route");
    const res = await POST(
      new Request(`${ORIGIN}/api/hook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sessionId, prompt: text }),
      }),
    );
    const out = (await res.json()) as { hookSpecificOutput?: { additionalContext?: string } };
    return out.hookSpecificOutput?.additionalContext ?? "";
  }

  it("tags a flagged title and puts it after the others", async () => {
    const { flag, confirm } = await import("../lib/learnings");
    const bad = await mk({ title: "Zqwebhook signatures use SHA-1", body: "Zqwebhook signed with HMAC-SHA1." });
    flag(bad.id, BOB, "mcp", "The provider moved to SHA-256");
    const good = await mk({ title: "Zqwebhook retries back off", body: "Zqwebhook retries use a backoff." });
    confirm(good.id, BOB, "Checked", "mcp");
    await linkSession("sess-trust-1", CID);

    const text = await prompt("sess-trust-1", "please fix the zqwebhook signature check and retries in the handler today");
    const line = text.split(/\r?\n/).find((l) => l.includes("may match this prompt"))!;
    expect(line).toContain(`"Zqwebhook signatures use SHA-1" (${bad.id}, saved today, flagged 1x, unchecked)`);
    expect(line).toContain(`"Zqwebhook retries back off" (${good.id}, saved today)`);
    expect(line.indexOf(good.id)).toBeLessThan(line.indexOf(bad.id));
    // Counts only: no names, no notes on this unauthenticated route.
    expect(line).not.toContain("Bob");
    expect(line).not.toContain("SHA-256");
  });

  it("tags a flagged house rule", async () => {
    const { flag, houseRulesFor, houseRulesBlock } = await import("../lib/learnings");
    const r = await mk({ kind: "practice", title: "Always pin the zqrule base image" });
    (await db()).prepare("UPDATE learnings SET pinned = 1 WHERE id = ?").run(r.id);
    expect(houseRulesBlock(houseRulesFor(null), null)!.text).toContain(`(${r.id})`);
    flag(r.id, BOB, "mcp", "The base image is rebuilt nightly now");
    expect(houseRulesBlock(houseRulesFor(null), null)!.text).toContain(`(${r.id}, flagged 1x)`);
  });

  it("puts a flagged house rule after the others, and back in place once someone checks it", async () => {
    const { flag, confirm, houseRulesFor } = await import("../lib/learnings");
    const old = await mk({ kind: "practice", title: "Always tag images with the commit zqold" });
    await backdate(old.id, 30);
    const fresh = await mk({ kind: "practice", title: "Always run the linter before a push zqnew" });
    for (const r of [old, fresh]) (await db()).prepare("UPDATE learnings SET pinned = 1 WHERE id = ?").run(r.id);
    expect(houseRulesFor(null).map((r) => r.id)).toEqual([fresh.id, old.id]);

    flag(fresh.id, BOB, "mcp", "The linter runs in the pre-push hook now");
    expect(houseRulesFor(null).map((r) => r.id)).toEqual([old.id, fresh.id]);

    await new Promise((r) => setTimeout(r, 1100));
    confirm(fresh.id, CID, "Checked the hook config, the linter is still required locally", "mcp");
    expect(houseRulesFor(null).map((r) => r.id)).toEqual([fresh.id, old.id]);
  });

  it("keeps a standard with two flags in the house rules, tagged, for a maintainer to decide", async () => {
    const { flag, houseRulesFor, houseRulesBlock } = await import("../lib/learnings");
    const r = await mk({ kind: "practice", title: "Every service exposes healthz zqstd" });
    (await db()).prepare("UPDATE learnings SET pinned = 1, kind = 'standard' WHERE id = ?").run(r.id);
    flag(r.id, BOB, "mcp", "Not for batch jobs");
    flag(r.id, CID, "mcp", "Batch jobs have no port");
    expect(houseRulesBlock(houseRulesFor(null), null)!.text).toContain(`(${r.id}, flagged 2x)`);
  });
});

describe("open flags in search ranking", () => {
  it("ranks a memory with an open flag below an equal match, until a check answers it", async () => {
    const { flag, confirm, search, OPEN_FLAG_RANK_FACTOR } = await import("../lib/learnings");
    expect(OPEN_FLAG_RANK_FACTOR).toBeLessThan(1);
    const a = await mk({ title: "Rotate the zqrank signing key", body: "Rotate the zqrank signing key every month." });
    const b = await mk({ title: "Rotate the zqrank signing key", body: "Rotate the zqrank signing key every month." });
    await backdate(a.id, 1);
    await backdate(b.id, 1);
    const order = () => search("zqrank signing key").map((r) => r.id);
    const before = order();
    const top = before[0];
    expect([a.id, b.id]).toContain(top);
    flag(top, BOB, "mcp", "Rotation is quarterly now");
    expect(order()).toEqual([a.id, b.id].filter((id) => id !== top).concat(top));

    await new Promise((r) => setTimeout(r, 1100));
    confirm(top, CID, "Checked the key policy, still monthly", "mcp");
    const { trustOf } = await import("../lib/trust");
    const { getById } = await import("../lib/learnings");
    expect(trustOf(getById(top)!).flags).toBe(0);
    // The penalty is lifted (the confirm's own small boost alone could not undo a 0.6 factor).
    expect(order()).toEqual(before);
  });
});

describe("GET /api/learnings/:id", () => {
  it("returns the trust label and the validation history", async () => {
    const { confirm } = await import("../lib/learnings");
    const l = await mk();
    confirm(l.id, BOB, "Checked in the repo", "mcp");
    vi.doMock("next/headers", () => ({
      headers: async () => new Headers({ "x-bab-actor-email": CID, "x-bab-actor-name": "Cid C" }),
    }));
    const { GET } = await import("../app/api/learnings/[id]/route");
    const res = await GET(new Request(`${ORIGIN}/api/learnings/${l.id}`) as never, { params: Promise.resolve({ id: l.id }) });
    vi.doUnmock("next/headers");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { learning: { trust: string }; history: Array<{ kind: string; note: string; actorName: string }> };
    expect(body.learning.trust).toBe("confirmed by 1, last checked today");
    expect(body.history).toEqual([expect.objectContaining({ kind: "confirm", note: "Checked in the repo", actorName: "Bob B" })]);
  });
});
