/**
 * In-memory per-actor rate limit. Single replica (see docs/spec.md
 * "Architecture"), so process memory is a fine store — no Redis.
 *
 * These only stop a runaway loop (decided: raise them a lot). They
 * are the one source of the numbers: every error text that states a limit is built from them.
 */

const WINDOW_MS = 60_000;
/** Requests a person's agent may make a minute (was 120). */
export const RATE_LIMIT_PER_MINUTE = 2000;
/** The browser routes' own bucket, same size, so a busy agent cannot starve the person's clicks (was 120). */
export const UI_RATE_LIMIT_PER_MINUTE = 2000;
/** Requests a minute from one address that no identity could be resolved for (was the general 120). */
export const ANON_RATE_LIMIT_PER_MINUTE = 1000;
/**
 * Requests a minute, process-wide, for anonymous /mcp calls that have no verified per-caller key
 * (no BAB_CLIENT_IP_HEADER and no Mcp-Session-Id). A constant, not configurable.
 */
export const ANON_GLOBAL_LIMIT_PER_MINUTE = 3000;
/** New identities one address may create an hour from declared headers, before any identity exists (keyed by IP). */
export const ANON_NEW_IDENTITIES_PER_HOUR = 60;
const HOUR_MS = 3_600_000;
const LIMIT = RATE_LIMIT_PER_MINUTE;

interface Bucket {
  count: number;
  windowStart: number;
  windowMs: number;
}

const buckets = new Map<string, Bucket>();

let clock: () => number = () => Date.now();

// Without pruning, one bucket per distinct actorId ever seen sits in memory
// forever (an unbounded-growth leak for a long-lived single-replica
// process). Sweep stale (expired-window) buckets every PRUNE_INTERVAL_HITS
// calls instead of on every call, so the prune itself stays cheap.
const PRUNE_INTERVAL_HITS = 500;
let hitsSinceLastPrune = 0;

function pruneStaleBuckets(now: number) {
  for (const [actorId, bucket] of buckets) {
    if (now - bucket.windowStart >= bucket.windowMs) buckets.delete(actorId);
  }
}

/**
 * The same limit in a bucket of its own, for the browser routes under /inbox. The agent API
 * spends the plain bucket under the same person's id, so a busy agent session must not be able
 * to 429 that person's nav badge poll.
 */
export function checkUiRateLimit(actorId: string): boolean {
  return checkRateLimit(`ui:${actorId}`, UI_RATE_LIMIT_PER_MINUTE);
}

/** True while this address may still create a new identity from declared headers this hour. */
export function checkAnonNewIdentity(ip: string | null): boolean {
  // No resolvable address: nothing to key on, and a shared "unknown" bucket would let one caller lock out all the others.
  if (ip === null) return true;
  return checkRateLimit(`anon-new:${ip}`, ANON_NEW_IDENTITIES_PER_HOUR, HOUR_MS);
}

/** True if this request is allowed; false once the key is over `limit` (default: the general one) for the current window. */
export function checkRateLimit(actorId: string, limit: number = LIMIT, windowMs: number = WINDOW_MS): boolean {
  const now = clock();

  hitsSinceLastPrune += 1;
  if (hitsSinceLastPrune >= PRUNE_INTERVAL_HITS) {
    hitsSinceLastPrune = 0;
    pruneStaleBuckets(now);
  }

  const bucket = buckets.get(actorId);

  if (!bucket || now - bucket.windowStart >= bucket.windowMs) {
    buckets.set(actorId, { count: 1, windowStart: now, windowMs });
    return true;
  }

  bucket.count += 1;
  return bucket.count <= limit;
}

/** Seconds until the fixed-window bucket `key` opens again, at least 1: the Retry-After of a 429. */
export function retryAfterSeconds(key: string): number {
  const bucket = buckets.get(key);
  if (!bucket) return 1;
  return Math.max(1, Math.ceil((bucket.windowStart + bucket.windowMs - clock()) / 1000));
}

function tooMany(key: string): Response {
  return Response.json({ error: "Rate limit exceeded" }, { status: 429, headers: { "Retry-After": String(retryAfterSeconds(key)) } });
}

/** The anonymous link routes, each with its own process-wide bucket for failed token lookups. */
export type LinkRoute = "files-up" | "files-dl" | "cc-backfill";

/**
 * The anonymous link routes (upload, download, backfill), before the token lookup: only the
 * per-address bucket, and only when the address is verified. A 429 Response, or null to go on.
 * The process-wide bucket is not spent here, so a flood of wrong tokens cannot lock out a
 * caller holding a good link.
 */
export function linkAddressLimit(ip: string | null): Response | null {
  if (ip === null) return null;
  const key = `anon:${ip}`;
  return checkRateLimit(key, ANON_RATE_LIMIT_PER_MINUTE) ? null : tooMany(key);
}

/**
 * After a failed token lookup on a link route: spends that route's process-wide bucket
 * (ANON_GLOBAL_LIMIT_PER_MINUTE). A 429 Response once it is spent, or null to answer the 404.
 */
export function linkMissLimit(route: LinkRoute): Response | null {
  const key = `anon-link-miss:${route}`;
  return checkRateLimit(key, ANON_GLOBAL_LIMIT_PER_MINUTE) ? null : tooMany(key);
}

/**
 * A download link is reusable for its hour, so a good one could be fetched without end when no
 * client address is verified. Each file gets its own bucket of ANON_RATE_LIMIT_PER_MINUTE fetches
 * through links. Keyed on the file id, never on the token. A 429 Response, or null to go on.
 */
export function linkFileLimit(fileId: string): Response | null {
  const key = `anon-link-file:${fileId}`;
  return checkRateLimit(key, ANON_RATE_LIMIT_PER_MINUTE) ? null : tooMany(key);
}

/** Key-value store calls a person may make a minute on average (lib/kv.ts), on top of the general limit. */
export const KV_RATE_LIMIT_PER_MINUTE = 60;
/** Key-value store calls a person may make at once before the per-minute pace applies. */
export const KV_RATE_LIMIT_BURST = 20;

interface TokenBucket {
  tokens: number;
  at: number;
}
const kvBuckets = new Map<string, TokenBucket>();

/**
 * A token bucket per person for the key-value store: KV_RATE_LIMIT_BURST calls at once, then one
 * more each 60 / KV_RATE_LIMIT_PER_MINUTE seconds. True if this call is allowed (and spends a token).
 */
export function checkKvRateLimit(actorId: string): boolean {
  const now = clock();
  const perMs = KV_RATE_LIMIT_PER_MINUTE / WINDOW_MS;
  if (kvBuckets.size > 10_000) {
    for (const [k, b] of kvBuckets) if (b.tokens + (now - b.at) * perMs >= KV_RATE_LIMIT_BURST) kvBuckets.delete(k);
  }
  const b = kvBuckets.get(actorId) ?? { tokens: KV_RATE_LIMIT_BURST, at: now };
  const tokens = Math.min(KV_RATE_LIMIT_BURST, b.tokens + Math.max(0, now - b.at) * perMs);
  if (tokens < 1) {
    kvBuckets.set(actorId, { tokens, at: now });
    return false;
  }
  kvBuckets.set(actorId, { tokens: tokens - 1, at: now });
  return true;
}

/**
 * BAB Tasks calls a person may make a minute on average (lib/tasks.ts), on top of the general limit (was 60).
 * One budget for all of a person's sessions and scripts, so it has to fit many sessions publishing every turn.
 */
export const CC_RATE_LIMIT_PER_MINUTE = 300;
/** BAB Tasks calls a person may make at once before the per-minute pace applies (was 20). */
export const CC_RATE_LIMIT_BURST = 100;
const ccBuckets = new Map<string, TokenBucket>();

/** The same token bucket as the key-value store's, in a map of its own, so one store cannot spend the other's budget. */
export function checkTasksRateLimit(actorId: string): boolean {
  const now = clock();
  const perMs = CC_RATE_LIMIT_PER_MINUTE / WINDOW_MS;
  if (ccBuckets.size > 10_000) {
    for (const [k, b] of ccBuckets) if (b.tokens + (now - b.at) * perMs >= CC_RATE_LIMIT_BURST) ccBuckets.delete(k);
  }
  const b = ccBuckets.get(actorId) ?? { tokens: CC_RATE_LIMIT_BURST, at: now };
  const tokens = Math.min(CC_RATE_LIMIT_BURST, b.tokens + Math.max(0, now - b.at) * perMs);
  if (tokens < 1) {
    ccBuckets.set(actorId, { tokens, at: now });
    return false;
  }
  ccBuckets.set(actorId, { tokens: tokens - 1, at: now });
  return true;
}

/** Test-only: inject a fake clock so a test can advance past the window without sleeping. */
export function _setClockForTests(fn: () => number): void {
  clock = fn;
}

/** Test-only: clears all buckets and restores the real clock. */
export function resetForTests(): void {
  buckets.clear();
  kvBuckets.clear();
  ccBuckets.clear();
  clock = () => Date.now();
  hitsSinceLastPrune = 0;
}

/** Test-only: number of buckets currently held (to assert pruning actually shrinks memory). */
export function _bucketCountForTests(): number {
  return buckets.size;
}

