import { headers } from "next/headers";
import { getDb } from "./db";
import { audit } from "./audit";
import { redact } from "./redact";
import { scheduleMaintenance } from "./maintenance";
import { config } from "./config";
import { clientIp } from "./client-ip";
import type { AuditVia } from "./types";
import type { SessionUser } from "./session";

export interface AuditRequestInput {
  /** null for the read-only UI, which needs no identity of its own. */
  actor: (Pick<SessionUser, "id" | "name" | "email"> & { source?: SessionUser["source"] }) | null;
  method: string;
  path: string;
  via: AuditVia;
  /**
   * For high-frequency polls that say nothing new (the inbox list, polled every 15 seconds per open
   * session by a Claude Code mod): write the row only if this identity has no such row for this path
   * in the last `minutes`. The row carries `coalesce: 1` so only other coalesced rows count; an
   * ordinary call to the same path is always written. Never for an anonymous caller.
   */
  coalesce?: { minutes: number };
  /** Extra audit details, merged with the identity source (for example a device error code). */
  details?: Record<string, unknown>;
}

const ANONYMOUS_ACTOR = { id: "anonymous", name: null, email: null };

/** The most characters of a request path an audit row keeps. Real paths are far shorter. */
const AUDIT_PATH_MAX = 200;

/**
 * Writes one audit_log row per data page render / server action / API call, and returns its id
 * (null when nothing was written: a coalesced poll, or a logging failure).
 * Never throws: a logging failure must not break the request it describes.
 */
export async function auditRequest(input: AuditRequestInput): Promise<number | null> {
  // Page views trigger the hourly sweeps and the daily backup copy too, not only agent
  // traffic, so a day with no agent calls still gets them (review, 2026-09-25).
  scheduleMaintenance();
  // A demo page view is anonymous and has no rate limit, so it writes no row: a crawler must not grow the log.
  if (config().demo && input.via === "ui") return null;
  try {
    const h = await headers();
    // A demo stores no visitor address. The rate limiter still counts the call in memory.
    const ip = config().demo ? null : clientIp(h);

    const actor = input.actor
      ? { id: input.actor.id, name: input.actor.name, email: input.actor.email }
      : ANONYMOUS_ACTOR;

    const db = getDb();
    if (input.coalesce && input.actor) {
      const recent = db
        .prepare(
          `SELECT 1 FROM audit_log WHERE actor_id = ? AND path = ? AND entity = 'request'
             AND json_extract(details, '$.coalesce') = 1 AND at > datetime('now', ?) LIMIT 1`,
        )
        .get(actor.id, input.path, `-${input.coalesce.minutes} minutes`);
      if (recent) return null;
    }
    // details.source tells header callers from device callers, for the P1.4 admin page.
    const merged = { ...(input.actor?.source ? { source: input.actor.source } : {}), ...(input.coalesce && input.actor ? { coalesce: 1 } : {}), ...input.details };
    const details = Object.keys(merged).length > 0 ? merged : undefined;
    // A path can carry text the caller chose (an id that matches nothing), so the row keeps a bounded part of it.
    const path = input.path.slice(0, AUDIT_PATH_MAX);
    return audit(db, actor, input.method, "request", path, input.via, { ip, path, details });
  } catch (err) {
    console.error("auditRequest failed", err);
    return null;
  }
}

/** The most query text a search audit row keeps, after redaction. */
export const SEARCH_QUERY_MAX = 120;
/** Longer query text is not stored at all: redact() is never handed more than this. */
const SEARCH_QUERY_RAW_MAX = 4000;

/**
 * Adds what a search found to its own audit row (written before the search ran): `results`, the
 * number of matches, and `q`, the query text after redact(), cut to SEARCH_QUERY_MAX characters.
 * The query is never stored unredacted. `weak`, when given, is stored as 0 or 1 (since
 * SEARCH_WEAK_SINCE in lib/usage.ts): the answer had results, but none held half the query's terms.
 * Other details on the row (source, cx) are kept.
 * /usage reads these for "Searches with no good match". Never throws.
 */
export function recordSearchOutcome(
  auditId: number | null | undefined,
  outcome: { results: number; query?: string; weak?: boolean },
): void {
  if (auditId == null) return;
  try {
    const results = Math.max(0, Math.trunc(outcome.results));
    const weak = outcome.weak === undefined ? null : outcome.weak && results > 0 ? 1 : 0;
    // Redact the text as it came, line breaks included (a "key: value" line is masked only on its
    // own line), and only then tidy the spaces and cut it.
    // The query text is kept only when nothing or only weak matches were found: that is all /usage
    // reads, and it keeps ordinary queries (which may name a client or a colleague) out of the audit log.
    // A demo keeps result counts and drops the text: a missed search would otherwise store what a visitor typed.
    const raw = config().demo ? "" : results === 0 || weak === 1 ? (outcome.query ?? "") : "";
    const q =
      raw.trim() && raw.length <= SEARCH_QUERY_RAW_MAX ? redact(raw).replace(/\s+/g, " ").trim().slice(0, SEARCH_QUERY_MAX).trim() : "";
    const sets = ["'$.results', ?"];
    const args: Array<number | string> = [results];
    if (weak !== null) {
      sets.push("'$.weak', ?");
      args.push(weak);
    }
    if (q) {
      sets.push("'$.q', ?");
      args.push(q);
    }
    getDb()
      .prepare(`UPDATE audit_log SET details = json_set(COALESCE(details, '{}'), ${sets.join(", ")}) WHERE id = ?`)
      .run(...args, auditId);
  } catch (err) {
    console.error("recordSearchOutcome failed", err);
  }
}
