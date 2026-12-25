import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { parseDbTime } from "./dates";
import { verifyDueIds } from "./swarm-gc";
import type { LearningKind, LearningRow } from "./types";
import { readEvidence, type FlagEvidence } from "./evidence";
import { flagAnswerSql, freshnessFor } from "./freshness";

/**
 * Explicit, auditable validation of memories (docs/spec.md "Trust labels and validation history").
 *
 * - The history: every confirm, flag, keep, restore, retire and supersede is one row in
 *   `trust_events` (migration v58), never updated, with who, when, the note and whether the actor
 *   is the author. `votes` keeps one row per person and kind and the audit log is purged, so this
 *   table is the record. Shown on the memory page and in GET /api/learnings/:id (`history`).
 * - The label: a plain line for each memory where agents and people read it (search results, the
 *   hook, the memory list and page), from counts and dates only, never note text or names:
 *   "flagged by 1 (newest 2 days ago); not checked by anyone but its author". A memory nobody else
 *   has checked is `unchecked` from day one; after VERIFY_AFTER_DAYS without a check it is also
 *   due a check (`verify`, lib/swarm-gc.ts). The author's own keep or restore never counts as a check.
 *
 * This module imports no lib module that writes learnings, so lib/learnings.ts can import it.
 */

export const TRUST_EVENT_KINDS = [
  "confirm",
  "flag",
  "keep",
  "restore",
  "retire",
  "supersede",
  "archive",
  // Self-healing memory (lib/checks.ts): a person's answer to "Is this still true?", and a change
  // of who checks it. A non-author Yes is stored as a confirm, so recheck_yes is the author's own.
  "recheck_yes",
  "recheck_no",
  "recheck_unsure",
  "recheck_agent",
  "check_by_changed",
] as const;
export type TrustEventKind = (typeof TRUST_EVENT_KINDS)[number];

/** The newest events a memory page and GET /api/learnings/:id return. */
export const TRUST_HISTORY_LIMIT = 50;

/**
 * Appends one event. Call it inside the same transaction as the vote or status change it records,
 * next to the audit() call. `note` must already be normalized and redacted by the caller.
 */
export function recordTrustEvent(
  db: DatabaseSync,
  e: {
    learningId: string;
    actorId: string;
    kind: TrustEventKind;
    authorId: string;
    note?: string | null;
    relatedId?: string | null;
    /** Structured evidence on a flag or a correction (lib/evidence.ts), already validated and redacted. */
    evidence?: FlagEvidence | null;
  },
): void {
  db.prepare(
    "INSERT INTO trust_events (learning_id, actor_id, kind, by_author, note, related_id, evidence) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    e.learningId,
    e.actorId,
    e.kind,
    e.actorId.toLowerCase() === e.authorId.toLowerCase() ? 1 : 0,
    e.note ?? null,
    e.relatedId ?? null,
    e.evidence ? JSON.stringify(e.evidence) : null,
  );
}

export interface TrustEvent {
  kind: TrustEventKind;
  actorName: string;
  /** true when the author did it (a keep, restore, retire or correction of their own memory). */
  byAuthor: boolean;
  note: string | null;
  /** For a supersede: the memory that replaced this one. */
  related?: { id: string; title: string };
  /** SQLite datetime text (UTC). */
  at: string;
  /** Copied from older records by migration v58: the date is the newest one those records kept. */
  backfilled?: true;
  /** Structured evidence on a flag or a correction: failure, tried, saw, where. */
  evidence?: FlagEvidence;
}

/**
 * The validation history of one memory, newest first, at most `limit` events. Plain data: every
 * surface renders the notes as text. A deleted memory has none: its notes often paraphrase it.
 */
export function trustHistory(learningId: string, limit: number = TRUST_HISTORY_LIMIT): TrustEvent[] {
  const db = getDb();
  const row = db.prepare("SELECT status FROM learnings WHERE id = ?").get(learningId) as { status: string } | undefined;
  if (!row || row.status === "deleted") return [];
  const rows = db
    .prepare(
      `SELECT t.kind AS kind, t.by_author AS byAuthor, t.note AS note, t.at AS at, t.backfilled AS backfilled, t.evidence AS evidence,
              t.related_id AS relatedId, r.title AS relatedTitle, r.status AS relatedStatus,
              COALESCE(u.name, t.actor_id) AS actorName
       FROM trust_events t
       LEFT JOIN users u ON u.id = t.actor_id
       LEFT JOIN learnings r ON r.id = t.related_id
       WHERE t.learning_id = ?
       ORDER BY t.id DESC LIMIT ?`,
    )
    .all(learningId, limit) as Array<{
    kind: TrustEventKind;
    byAuthor: number;
    note: string | null;
    at: string;
    backfilled: number;
    evidence: string | null;
    relatedId: string | null;
    relatedTitle: string | null;
    relatedStatus: string | null;
    actorName: string;
  }>;
  return rows.map((r) => ({
    kind: r.kind,
    actorName: r.actorName,
    byAuthor: r.byAuthor === 1,
    note: r.note,
    ...(r.relatedId && r.relatedTitle != null && r.relatedStatus !== "deleted"
      ? { related: { id: r.relatedId, title: r.relatedTitle } }
      : {}),
    at: r.at,
    ...(r.backfilled === 1 ? { backfilled: true as const } : {}),
    ...(readEvidence(r.evidence) ? { evidence: readEvidence(r.evidence)! } : {}),
  }));
}

export interface TrustSummary {
  /**
   * Distinct people whose flag no later check answered: a confirm, keep or restore after the flag
   * by someone other than the author, or by a maintainer (flagAnswerSql in lib/freshness.ts; a tie
   * in the same second counts as before, like swarm-gc). The flags stay on record in the history
   * either way.
   */
  flags: number;
  /** The newest of those open flags. */
  lastFlagAt: string | null;
  /** Distinct people whose flag a later check answered. */
  answeredFlags: number;
  /** Distinct people other than the author who confirmed it. */
  confirmations: number;
  /** Newest check by someone other than the author: a confirm, keep or restore. */
  lastCheckedAt: string | null;
  /** Nobody but the author has ever confirmed, kept or restored it. */
  unchecked: boolean;
  /** Over VERIFY_AFTER_DAYS old and not checked by anyone else inside that window (search's `verify`). */
  verify: boolean;
  /** The line agents and people read. Counts and dates only. */
  label: string;
}

const DAY_MS = 86_400_000;

/** What trustFor needs of a memory. */
export type TrustRow = Pick<LearningRow, "id" | "created_at" | "author_id"> & { status: string };

function daysAgo(at: string, now: number): string {
  const d = Math.max(0, Math.floor((now - parseDbTime(at).getTime()) / DAY_MS));
  return d === 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
}

/** The label for one summary, see TrustSummary.label. */
export function trustLabel(s: Omit<TrustSummary, "label">, now: number = Date.now()): string {
  const parts: string[] = [];
  if (s.flags > 0) parts.push(`flagged by ${s.flags} (newest ${daysAgo(s.lastFlagAt!, now)})`);
  if (s.unchecked) parts.push("not checked by anyone but its author");
  else if (s.confirmations > 0) {
    parts.push(`confirmed by ${s.confirmations}, last checked ${daysAgo(s.lastCheckedAt!, now)}`);
  } else parts.push(`kept by a colleague, last checked ${daysAgo(s.lastCheckedAt!, now)}`);
  if (s.answeredFlags > 0) parts.push(`${s.answeredFlags === 1 ? "1 earlier flag" : `${s.answeredFlags} earlier flags`} answered by a later check`);
  if (s.verify) parts.push("due a check");
  return parts.join("; ");
}

/**
 * A short tag for the hook's one-line lists, or "" for a memory with no warning: "flagged 2x",
 * "unchecked", "due a check". The hook route has no sign-in, so counts only.
 */
export function trustTag(s: Pick<TrustSummary, "flags" | "unchecked" | "verify">): string {
  const parts: string[] = [];
  if (s.flags > 0) parts.push(`flagged ${s.flags}x`);
  if (s.unchecked) parts.push("unchecked");
  if (s.verify) parts.push("due a check");
  return parts.join(", ");
}

/**
 * The trust summary of each row, in three queries however many rows there are (the grouped votes,
 * the flags, and verifyDueIds). Votes by the author never count as a check; a maintainer's keep or
 * restore of their own memory still answers a flag on it (flagAnswerSql in lib/freshness.ts).
 */
export function trustFor(
  rows: Array<TrustRow>,
  now: number = Date.now(),
): Map<string, TrustSummary> {
  const out = new Map<string, TrustSummary>();
  if (rows.length === 0) return out;
  const db = getDb();
  const ids = [...new Set(rows.map((r) => r.id))];
  const marks = ids.map(() => "?").join(",");
  const votes = db
    .prepare(
      `SELECT v.learning_id AS id, v.kind AS kind, (lower(v.voter_id) = lower(l.author_id)) AS own,
              COUNT(DISTINCT lower(v.voter_id)) AS n, MAX(v.created_at) AS last
       FROM votes v JOIN learnings l ON l.id = v.learning_id
       WHERE v.learning_id IN (${marks}) AND v.kind IN ('confirm', 'keep', 'restore')
         AND ${flagAnswerSql("v", "l")}
       GROUP BY v.learning_id, v.kind, own`,
    )
    .all(...ids) as Array<{ id: string; kind: string; own: number | bigint; n: number | bigint; last: string }>;
  // One row per flag (votes keeps one per person), so each can be weighed against the newest check.
  const flagRows = db
    .prepare(`SELECT learning_id AS id, lower(voter_id) AS voter, created_at AS at FROM votes WHERE learning_id IN (${marks}) AND kind = 'flag'`)
    .all(...ids) as Array<{ id: string; voter: string; at: string }>;
  const flagsBy = new Map<string, Array<{ voter: string; at: string }>>();
  for (const f of flagRows) {
    if (!flagsBy.has(f.id)) flagsBy.set(f.id, []);
    flagsBy.get(f.id)!.push(f);
  }
  const by = new Map<string, Map<string, { n: number; last: string }>>();
  // The newest check that answers a flag (flagAnswerSql): any of the checks below, or a
  // maintainer's keep or restore of their own memory, which is not a check for the label.
  const answeredAt = new Map<string, string>();
  for (const v of votes) {
    if (v.last > (answeredAt.get(v.id) ?? "")) answeredAt.set(v.id, v.last);
    if (Number(v.own) === 1) continue;
    if (!by.has(v.id)) by.set(v.id, new Map());
    by.get(v.id)!.set(v.kind, { n: Number(v.n), last: v.last });
  }
  const due = verifyDueIds(db, rows, now);
  for (const r of rows) {
    const k = by.get(r.id) ?? new Map<string, { n: number; last: string }>();
    const checks = ["confirm", "keep", "restore"].map((kind) => k.get(kind)?.last).filter((x): x is string => !!x);
    const lastCheckedAt = checks.length > 0 ? checks.sort().at(-1)! : null;
    const flags = flagsBy.get(r.id) ?? [];
    const flagsAnsweredAt = answeredAt.get(r.id) ?? null;
    const open = flags.filter((f) => flagsAnsweredAt === null || f.at > flagsAnsweredAt);
    const openVoters = new Set(open.map((f) => f.voter));
    const answered = new Set(flags.map((f) => f.voter).filter((v) => !openVoters.has(v)));
    const base = {
      flags: openVoters.size,
      lastFlagAt: open.length > 0 ? open.map((f) => f.at).sort().at(-1)! : null,
      answeredFlags: answered.size,
      confirmations: k.get("confirm")?.n ?? 0,
      lastCheckedAt,
      unchecked: lastCheckedAt === null,
      verify: due.has(r.id),
    };
    out.set(r.id, { ...base, label: trustLabel(base, now) });
  }
  return out;
}

/** trustFor for one memory. */
export function trustOf(row: TrustRow, now: number = Date.now()): TrustSummary {
  return trustFor([row], now).get(row.id)!;
}

/** A flagged search result carries the reasons of at most this many open flags, newest first. */
export const SEARCH_OPEN_FLAGS = 2;

/** A flag no later check answered, with the reason the colleague gave. */
export interface OpenFlag {
  by: string;
  /** SQLite datetime text (UTC). */
  at: string;
  note: string | null;
  evidence?: FlagEvidence;
}

/**
 * Why each memory is flagged: its open flags, newest first. A memory without one is not in the map.
 * Open is the rule of trustFor: newer than the newest check that answers a flag (flagAnswerSql).
 */
export function openFlagsFor(ids: string[]): Map<string, OpenFlag[]> {
  const out = new Map<string, OpenFlag[]>();
  if (ids.length === 0) return out;
  const rows = getDb()
    .prepare(
      `SELECT f.learning_id AS id, COALESCE(u.name, f.voter_id) AS by, f.created_at AS at, f.note AS note,
              (SELECT t.evidence FROM trust_events t
               WHERE t.learning_id = f.learning_id AND t.kind = 'flag' AND t.actor_id = f.voter_id ORDER BY t.id DESC LIMIT 1) AS evidence
       FROM votes f JOIN learnings l ON l.id = f.learning_id LEFT JOIN users u ON u.id = f.voter_id
       WHERE f.learning_id IN (${ids.map(() => "?").join(",")}) AND f.kind = 'flag'
         AND f.created_at > COALESCE((SELECT MAX(c.created_at) FROM votes c
           WHERE c.learning_id = f.learning_id AND c.kind IN ('confirm', 'keep', 'restore') AND ${flagAnswerSql("c", "l")}), '')
       ORDER BY f.created_at DESC, f.rowid DESC`,
    )
    .all(...ids) as Array<{ id: string; by: string; at: string; note: string | null; evidence: string | null }>;
  for (const { id, evidence, ...flag } of rows) {
    const read = readEvidence(evidence);
    out.set(id, [...(out.get(id) ?? []), { ...flag, ...(read ? { evidence: read } : {}) }]);
  }
  return out;
}

/** One memory of the review page (app/memory/review). */
export interface ReviewItem {
  id: string;
  title: string;
  body: string;
  kind: LearningKind;
  authorId: string;
  authorName: string;
  createdAt: string;
  /** On how many days an agent read it. */
  readDays: number;
  trust: TrustSummary;
  /** Its open flags, newest first. */
  flags: OpenFlag[];
}

export const REVIEW_LISTS = ["flagged", "due", "unchecked"] as const;
export type ReviewList = (typeof REVIEW_LISTS)[number];

/**
 * flagged: active memories with a flag no later check answered, newest flag first.
 * due: a tech fact over 90 days old that nobody else checked lately, or a business fact past its window.
 * unchecked: nobody but the author has checked it, and it is in neither list above. The viewer's own
 * are left out: only a colleague's check takes one off this list.
 * The last two start with what agents read on the most days: a wrong one does the most harm there.
 */
export type ReviewQueue = Record<ReviewList, { items: ReviewItem[]; total: number }>;

/** At most this many memories in each list of the review page. */
export const REVIEW_QUEUE_LIMIT = 30;

/**
 * The maintainer's review page: what a person may want to look at. It changes nothing; the page's
 * buttons call confirm, keep and retire (lib/learnings.ts) like an agent would. BAB works without
 * anyone using it: flags, the sweeps and the labels do not wait for it.
 */
export function reviewQueue(viewerId: string | null = null, limit: number = REVIEW_QUEUE_LIMIT, now: number = Date.now()): ReviewQueue {
  const db = getDb();
  type Row = Pick<LearningRow, "id" | "author_id" | "created_at" | "status"> & { byOthers: number; byPerson: number };
  // Every active memory, light: the counts say how many wait, also past the limit.
  const rows = db
    .prepare(
      `SELECT l.id, l.author_id, l.created_at, l.status, l.check_by = 'person' AS byPerson, EXISTS (
         SELECT 1 FROM votes v WHERE v.learning_id = l.id AND v.kind IN ('confirm', 'keep', 'restore')
           AND lower(v.voter_id) <> lower(l.author_id)) AS byOthers
       FROM learnings l WHERE l.status = 'active' ORDER BY l.access_days DESC, l.created_at DESC, l.id`,
    )
    .all() as unknown as Row[];
  const withFlag = new Set((db.prepare("SELECT DISTINCT learning_id AS id FROM votes WHERE kind = 'flag'").all() as Array<{ id: string }>).map((r) => r.id));
  // trustFor drops the flags a later check answered, so a decision on this page takes the memory off the list.
  const flagTrust = trustFor(rows.filter((r) => withFlag.has(r.id)), now);
  const flagged = [...flagTrust].filter(([, t]) => t.flags > 0).sort(([, a], [, b]) => b.lastFlagAt!.localeCompare(a.lastFlagAt!)).map(([id]) => id);
  const listed = new Set(flagged);
  const rest = rows.filter((r) => !listed.has(r.id));
  const verify = verifyDueIds(db, rest, now);
  // A business fact has its own window, from 30 days, and is due a person's check (lib/freshness.ts).
  const fresh = freshnessFor(rest.filter((r) => r.byPerson).map((r) => r.id), now);
  const due = rest.filter((r) => verify.has(r.id) || fresh.get(r.id)?.checkDue).map((r) => r.id);
  for (const id of due) listed.add(id);
  const own = (r: Row) => viewerId !== null && r.author_id.toLowerCase() === viewerId.toLowerCase();
  const unchecked = rest.filter((r) => !r.byOthers && !listed.has(r.id) && !own(r)).map((r) => r.id);

  const lists = { flagged, due, unchecked };
  const shown = REVIEW_LISTS.flatMap((list) => lists[list].slice(0, limit));
  const flags = openFlagsFor(shown);
  const items = new Map<string, ReviewItem>();
  if (shown.length > 0) {
    const full = db
      .prepare(
        `SELECT l.id, l.title, l.body, l.kind, l.author_id, l.created_at, l.status, l.access_days, u.name AS authorName
         FROM learnings l LEFT JOIN users u ON u.id = l.author_id WHERE l.id IN (${shown.map(() => "?").join(",")})`,
      )
      .all(...shown) as unknown as Array<Pick<LearningRow, "id" | "title" | "body" | "kind" | "author_id" | "created_at" | "status" | "access_days"> & { authorName: string | null }>;
    const trust = trustFor(full, now);
    for (const r of full) {
      items.set(r.id, {
        id: r.id,
        title: r.title,
        body: r.body,
        kind: r.kind,
        authorId: r.author_id,
        authorName: r.authorName ?? r.author_id,
        createdAt: r.created_at,
        readDays: r.access_days,
        trust: trust.get(r.id)!,
        flags: flags.get(r.id) ?? [],
      });
    }
  }
  const part = (list: ReviewList) => ({ items: lists[list].slice(0, limit).map((id) => items.get(id)!), total: lists[list].length });
  return { flagged: part("flagged"), due: part("due"), unchecked: part("unchecked") };
}
