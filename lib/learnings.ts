import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDb, inTransaction } from "./db";
import { audit } from "./audit";
import { emit } from "./events";
import { redact, assertMaxLength, assertRawLength } from "./redact";
import { config } from "./config";
import { toCalendarDate, todayUtc, parseDbTime } from "./dates";
import { NotFoundError, ForbiddenError, ValidationError, ConflictError, TooManyRequestsError } from "./errors";
import { carryOver, computeStanding } from "./standing";
import type { Standing, StandingLevel } from "./standing";
import { isMaintainer, maintainerIdList } from "./feedback";
import { appliesToFields, appliesToFilterSql, mergeAppliesTo, parseAppliesTo, readAppliesTo, stackRankSql } from "./applies-to";
import { downvotedLive, verifyDueIds } from "./swarm-gc";
import { openFlagsFor, recordTrustEvent, SEARCH_OPEN_FLAGS, trustFor, type OpenFlag, type TrustSummary } from "./trust";
import {
  DAILY_FLAG_MAX,
  DAILY_SUPERSEDE_MAX,
  defaultCheckBy,
  DISPUTED_OR_STALE_SQL,
  flagAnswerSql,
  freshnessFor,
  freshnessWarning,
  parseCheckBy,
  parseCheckEveryDays,
  type CheckBy,
  type Freshness,
} from "./freshness";
import { parseEvidence, type FlagEvidence } from "./evidence";
import { markdownToPlainText } from "./markdown";
import { normalizeProjectKey, deriveProjectFromRepo, projectKeyFromCwd, GENERAL_PROJECT_KEY } from "./project-key";
export { normalizeProjectKey, GENERAL_PROJECT_KEY } from "./project-key";
import {
  normalizeTokens,
  jaccard,
  similarityScore,
  quoteFtsToken,
  precomputeTokens,
  similarityScoreFromTokens,
  titlesStateDifferentNumbers,
  numbersIn,
  DUPLICATE_THRESHOLD,
  SIMILAR_THRESHOLD,
} from "./similarity";
import type {
  AuditVia,
  LearningConfidence,
  LearningKind,
  LearningRow,
  LearningSource,
  LearningStatus,
} from "./types";

const TITLE_MAX = 160;
const BODY_MAX = 8000;
const TAGS_MAX = 10;
const TAG_MAX = 40;
const REPO_MAX = 120;
/** Other wordings, symptoms and error strings an author lists so a colleague's different words still find the memory. */
export const ALIASES_MAX = 5;
export const ALIAS_MAX = 120;
/** bab_search `queries`: up to this many extra phrasings of one question, each this long at most. */
export const QUERIES_MAX = 3;
/** bab_search: the literal query plus up to QUERIES_MAX rephrasings, so 4 phrasings in all. */
export const PHRASINGS_MAX = QUERIES_MAX + 1;
export const QUERY_MAX = 300;
/** How deep into each phrasing's results a multi-phrasing search reads before it fuses them. */
export const MULTI_QUERY_DEPTH = 50;
/** Reciprocal rank fusion constant: the usual 60, so one first place does not drown a consistent second. */
export const RRF_K = 60;
export const MODEL_MAX = 64;
const MODEL_RE = /^[a-z0-9.-]+$/;
/** Whatever survives normalization: lowercase letters, digits, dot, hyphen. */
const FLAG_THRESHOLD = 2;
/**
 * How long a memory can go without an agent reading it before the hourly sweep archives it
 * (sweepInactive in lib/maintenance.ts, docs/spec.md "Garbage collection"). Archived is reversible:
 * any agent can restore it with bab_react keep.
 */
export const INACTIVITY_ARCHIVE_DAYS = 365;
/**
 * Reads were not recorded before this day (migration v40), so no memory's inactivity clock starts
 * earlier: nothing is archived for inactivity until INACTIVITY_ARCHIVE_DAYS after it. The same idea
 * as USAGE_COLLECTING_SINCE in lib/usage.ts. A UTC calendar day.
 */
export const INACTIVITY_CLOCK_START = "2026-10-07";
/** Max `limit` for a plain (unfiltered/tag/repo/author) learnings list. */
export const LEARNINGS_LIST_LIMIT_MAX = 50;
/** Max `limit` for a full-text learnings search (snippets are heavier). */
export const LEARNINGS_SEARCH_LIMIT_MAX = 20;
/** Tag-overlap floor for the tag-only findSimilar fallback (no usable title/body tokens). */
const TAG_ONLY_SIMILAR_THRESHOLD = 0.5;

export const LEARNING_KINDS: readonly LearningKind[] = ["learning", "practice", "standard", "decision"];
export const LEARNING_SOURCES: readonly LearningSource[] = ["native", "confluence"];
export const SOURCE_URL_MAX = 300;
/** Cap on the raw text handed to `new URL`, so a huge string is refused before it is parsed. */
const SOURCE_URL_RAW_MAX = 2000;

/**
 * A model id as the author declares it (honour system: no server check that it
 * is true): trimmed, lowercased, letters, digits, dot and dash only, 64 characters at most.
 * Absent, null or blank is null (not an error: the field is optional). Anything else that is not
 * a short id is refused loudly, never silently trimmed to something else. One normaliser for
 * the write (create) and the filter (parseModelFilter), so a stored value and a filter for it
 * always spell the same.
 */
export function normalizeModel(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError("model must be a string");
  if (raw.length > MODEL_MAX * 4) throw new ValidationError(`model must be ${MODEL_MAX} characters or fewer`);
  const model = raw.trim().toLowerCase();
  if (!model) return null;
  if (model.length > MODEL_MAX || !MODEL_RE.test(model)) {
    throw new ValidationError(
      `model must be a short model id (lowercase letters, digits, dot, dash; ${MODEL_MAX} characters or fewer), for example claude-opus-5-5`,
    );
  }
  return model;
}

/** The `model` search filter, for every surface: blank or absent is no filter; a bad id is refused. */
export function parseModelFilter(raw: unknown): string | undefined {
  return normalizeModel(raw) ?? undefined;
}

export function parseKind(raw: unknown): LearningKind {
  if (typeof raw === "string" && (LEARNING_KINDS as readonly string[]).includes(raw)) return raw as LearningKind;
  throw new ValidationError(`kind must be one of ${LEARNING_KINDS.join(", ")}`);
}

function parseSource(raw: unknown): LearningSource {
  if (typeof raw === "string" && (LEARNING_SOURCES as readonly string[]).includes(raw)) return raw as LearningSource;
  throw new ValidationError(`source must be one of ${LEARNING_SOURCES.join(", ")}`);
}

/**
 * Returns the normalized href, which is what gets stored: the string that was validated is the
 * string that is rendered. Checking the parsed URL (not the raw text) is what rejects userinfo,
 * lookalike hosts, ports and `..` segments that a prefix check on the text would let through.
 */
export function assertSourceUrl(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("source_url must be a string");
  if (raw.length > SOURCE_URL_RAW_MAX) {
    throw new ValidationError(`source_url must be ${SOURCE_URL_MAX} characters or fewer`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError("source_url is not a valid URL");
  }
  // A stored link is rendered as an <a>, so the host is allow-listed when BAB_SOURCE_HOSTS is set.
  // The /wiki/ path is Confluence-specific: required only with a configured allow-list.
  const hosts = config().sourceHosts;
  if (
    url.protocol !== "https:" ||
    (hosts !== null && (!hosts.includes(url.hostname) || !url.pathname.startsWith("/wiki/"))) ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  ) {
    throw new ValidationError(
      hosts === null
        ? "source_url must be an https link"
        : `source_url must be an https link on one of: ${hosts.join(", ")}`,
    );
  }
  // The 300 cap is on the stored href (what gets rendered), not on the raw text: the raw cap
  // above only bounds the parser's input and is looser on purpose, because normalising can
  // shorten a link (default port, dot segments).
  if (url.href.length > SOURCE_URL_MAX) {
    throw new ValidationError(`source_url must be ${SOURCE_URL_MAX} characters or fewer`);
  }
  return url.href;
}

export function resolveProvenance(i: {
  source?: LearningSource;
  sourceUrl?: string | null;
  sourceVersion?: number | null;
}): { source: LearningSource; sourceUrl: string | null; sourceVersion: number | null } {
  const source = i.source === undefined ? "native" : parseSource(i.source);
  const hasUrl = i.sourceUrl !== undefined && i.sourceUrl !== null;
  const hasVersion = i.sourceVersion !== undefined && i.sourceVersion !== null;
  if (source === "native") {
    if (hasUrl || hasVersion) {
      throw new ValidationError("source_url and source_version need source confluence");
    }
    return { source, sourceUrl: null, sourceVersion: null };
  }
  const sourceUrl = assertSourceUrl(i.sourceUrl);
  const v = i.sourceVersion;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) {
    throw new ValidationError("source_version must be an integer of 1 or more (the Confluence version number)");
  }
  return { source, sourceUrl, sourceVersion: v };
}

/**
 * One parser for both write surfaces (bab_learn, POST /api/learnings), so MCP and REST cannot
 * drift on spelling or types. Values pass through as sent and are validated by create(); this
 * only maps the wire names (snake_case, like the stored columns) to the input names, and
 * refuses the camelCase spelling loudly: ignoring `sourceUrl` would silently store a native
 * entry, which is the opposite of what the caller meant.
 */
export function readProvenance(raw: Record<string, unknown>): {
  kind?: LearningKind;
  source?: LearningSource;
  sourceUrl?: string | null;
  sourceVersion?: number | null;
} {
  if (raw.sourceUrl !== undefined) throw new ValidationError("use source_url, not sourceUrl");
  if (raw.sourceVersion !== undefined) throw new ValidationError("use source_version, not sourceVersion");
  // null means "not given", like a missing key: a client that serialises absent fields as null
  // must not turn a correction of a mirror into a native entry (or a 400 on kind).
  return {
    kind: (raw.kind ?? undefined) as LearningKind | undefined,
    source: (raw.source ?? undefined) as LearningSource | undefined,
    sourceUrl: (raw.source_url ?? undefined) as string | undefined,
    sourceVersion: (raw.source_version ?? undefined) as number | undefined,
  };
}

export interface CreateLearningInput {
  authorId: string;
  title: string;
  body: string;
  tags?: string[];
  /**
   * Up to ALIASES_MAX other wordings, symptoms or error strings someone would search for. Validated by
   * create() with parseAliases(); omit to carry over the aliases of the single entry this one
   * supersedes, [] for none.
   */
  aliases?: string[] | null;
  repo?: string | null;
  /**
   * General-purpose scope: a repo, client, campaign, product or system.
   * Normalized via normalizeProjectKey(); when absent, auto-filled from
   * `repo` (see deriveProjectFromRepo()) so the two fields never disagree.
   */
  project?: string | null;
  confidence?: LearningConfidence;
  /**
   * YYYY-MM-DD: the last day a time-bound fact is valid (a campaign, a freeze); the sweep archives
   * the memory the day after. Omit or null for none: memories do not expire by default,
   * they are archived only after INACTIVITY_ARCHIVE_DAYS without an agent read.
   */
  expiresAt?: string | null;
  supersedesId?: string | null;
  /** Bypasses the findSimilar duplicate check on create() (caller confirmed it's genuinely different). */
  confirmNotDuplicate?: boolean;
  /** Omit for a plain learning. */
  kind?: LearningKind;
  /** Omit for native. A confluence mirror needs sourceUrl and sourceVersion; native refuses both. */
  source?: LearningSource;
  sourceUrl?: string | null;
  sourceVersion?: number | null;
  /**
   * The model id the author declares (self-declared, honour system); normalized by
   * normalizeModel(). Omit or null for none. Never an input to standing or confidence.
   */
  model?: string | null;
  /**
   * Stack or platform labels the memory holds for; validated and normalised by create() with
   * parseAppliesTo() (lib/applies-to.ts), so a bad label is a 400. Omit for "like the memory this
   * corrects, else everywhere"; null or [] for everywhere on purpose.
   */
  appliesTo?: string[] | string | null;
  /**
   * Who can tell whether it is still true (lib/freshness.ts): agent or person. Omit for the
   * default: a correction keeps the replaced entry's, else decisions and standards are person and
   * the rest agent.
   */
  checkBy?: CheckBy | string | null;
  /** The author's own check window in days (30 to 365). Omit to keep a corrected entry's, null for the default. */
  checkEveryDays?: number | string | null;
}

export interface LearningSearchResult extends LearningRow, AgeInfo {
  /** The memory's applies-to labels (empty: everywhere), and, when a `stack` was passed that they do not match, a mismatch flag and hint. */
  appliesTo: string[];
  stackMismatch?: true;
  stackHint?: string;
  snippet: string;
  /**
   * How many of the query's terms (matchTerms: plain words after stop words and short tokens drop
   * out, one term per identifier such as KeyError or order_id) this memory's indexed text holds, as
   * "3/7". Only the first MATCH_TERMS_MAX terms are counted, in both numbers. Only on a text search.
   */
  matchedTerms?: string;
  authorName: string | null;
  /** Derived from the votes on read (lib/standing.ts); never stored, never ranks the search. */
  standing: StandingLevel;
  standingReason: string;
  /** id of the learning that supersedes this one, if any. */
  supersededBy?: string;
  /** The latest retire or restore of this memory (who, when, why), if there is one. */
  lastRetire?: RetireEvent;
  /**
   * true on a live memory that is over 90 days old with no confirm or keep by someone other than
   * the author in the last 90 days (lib/swarm-gc.ts verifyDueIds): whoever uses it checks it first.
   * Absent otherwise.
   */
  verify?: true;
  /** The trust label (lib/trust.ts): flags, checks by others and their dates. Counts only, no notes. */
  trust: string;
  /** true when nobody but the author has confirmed, kept or restored it. Absent otherwise. */
  unchecked?: true;
  /** Why it is flagged: the newest open flags, with who, when, the reason and the evidence. Colleagues' text. Absent when none is open. */
  openFlags?: OpenFlag[];
  /** Self-healing memory (lib/freshness.ts): fresh, due, disputed or stale. */
  freshness?: Freshness["freshness"];
  /** Who can tell whether it is still true: agent or person. */
  checkBy?: CheckBy;
  /** true on a business fact past its window: tell the user it may be out of date. Absent otherwise. */
  checkDue?: true;
  /** Why it is disputed or stale, in one plain line, when it is. */
  freshnessWarning?: string;
}

export interface AgeInfo {
  /** Whole days since created_at. */
  ageDays: number;
  /** Whole days until expires_at; negative once past, null if the memory never expires. */
  expiresInDays: number | null;
}

/**
 * Surfaced on every read path (search, GET /api/learnings, bab_search, the /memory
 * pages) so an agent citing an old memory can say so — the colleague complaint this
 * answers: "today it's this architecture, tomorrow it's not, but you wouldn't actually
 * know." `now` is injectable for deterministic tests.
 */
export function ageInfo(
  l: Pick<LearningRow, "created_at" | "expires_at">,
  now: number = Date.now(),
): AgeInfo {
  const createdMs = parseDbTime(l.created_at).getTime();
  const ageDays = Math.max(0, Math.floor((now - createdMs) / 86_400_000));

  let expiresInDays: number | null = null;
  if (l.expires_at) {
    const today = new Date(now).toISOString().slice(0, 10);
    const expiresOn = toCalendarDate(l.expires_at);
    const diffMs = Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
    expiresInDays = Math.round(diffMs / 86_400_000);
  }
  return { ageDays, expiresInDays };
}

/**
 * `tags` as callers send it: absent or null (no tags), or an array of strings. Anything else
 * is a caller mistake and a 400, never silently stored as [].
 */
export function parseTags(raw: unknown): string[] | undefined {
  if (raw == null) return undefined;
  if (!Array.isArray(raw) || !raw.every((t) => typeof t === "string")) {
    throw new ValidationError("tags must be an array of strings");
  }
  return raw as string[];
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  return tags
    .map((t) => redact(t.trim().toLowerCase()))
    .filter(Boolean)
    .map((t) => {
      assertMaxLength("tag", t, TAG_MAX);
      return t;
    })
    .slice(0, TAGS_MAX);
}

/**
 * `aliases` as callers send it: absent or null, or an array of strings. Anything else is a 400.
 */
export function parseAliases(raw: unknown): string[] | undefined {
  if (raw == null) return undefined;
  if (!Array.isArray(raw) || !raw.every((a) => typeof a === "string")) {
    throw new ValidationError("aliases must be an array of strings");
  }
  return raw as string[];
}

/**
 * Trimmed, redacted free text, blanks dropped, repeats (ignoring case) dropped, then the limits:
 * a list over ALIASES_MAX or an alias over ALIAS_MAX is a 400, never silently cut.
 */
function normalizeAliases(raw: string[] | null | undefined): string[] | undefined {
  const given = parseAliases(raw);
  if (given === undefined) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const a of given) {
    const alias = redact(a.trim());
    if (!alias) continue;
    if (alias.length > ALIAS_MAX) throw new ValidationError(`each alias must be ${ALIAS_MAX} characters or fewer`);
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
  }
  if (out.length > ALIASES_MAX) throw new ValidationError(`aliases must hold ${ALIASES_MAX} entries or fewer`);
  return out;
}

/** ALIASES_MAX aliases of several memories, one from each in turn, so as many of them as fit still find the merged memory. */
function mergeAliases(lists: string[][]): string[] {
  const merged = new Map<string, string>();
  for (let i = 0; i < ALIASES_MAX; i++) {
    for (const alias of lists.flatMap((list) => list.slice(i, i + 1))) {
      if (merged.size < ALIASES_MAX && !merged.has(alias.toLowerCase())) merged.set(alias.toLowerCase(), alias);
    }
  }
  return [...merged.values()];
}

/** The stored aliases of a row (JSON text); a damaged value reads as none rather than breaking a page. */
export function readAliases(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((a): a is string => typeof a === "string") : [];
  } catch {
    return [];
  }
}

function normalizeRepo(repo: string | null | undefined): string | null {
  if (repo == null) return null;
  const trimmed = redact(repo.trim());
  if (!trimmed) return null;
  assertMaxLength("repo", trimmed, REPO_MAX);
  return trimmed;
}

/**
 * Normalizes a free-text `project` value into a stable filter key: trimmed,
 * lowercased, inner whitespace/underscores collapsed to a single hyphen,
 * anything outside `[a-z0-9.-]` stripped, capped at 80 chars — so
 * "Q4 ESG Campaign" -> "q4-esg-campaign" and "acme.export.api" stays as
 * is. A blank or absent value normalizes to `null` (no project set, not an
 * error). A value that had real content but strips down to nothing (e.g.
 * all punctuation) is rejected rather than silently dropped, since that
 * usually means the caller meant to set one.
 */

/**
 * Auto-fill from `repo` (docs/spec.md "Data model"): the last path segment
 * of a remote URL or "org/slug" string, a trailing `.git` stripped, then
 * run through normalizeProjectKey() — the same normaliser explicit
 * `project` values go through, so the two never disagree. Best-effort: a
 * repo string that normalizes to nothing just means no derived project,
 * never a thrown error (the `repo` field itself is validated separately).
 */

/**
 * What create() carries over from entries it replaces when the caller gave no value of its own.
 * Not part of CreateLearningInput, so no request body can reach it: these values come from stored
 * rows and are never checked against the vocabulary in force (a stored label that is no longer
 * listed still reads, and still carries over).
 */
export interface InheritedFields {
  appliesTo?: string[];
  /** The aliases of every entry a merge of several replaces (mergeAliases()): they fill the places the caller's own leave free. */
  aliases?: string[];
}

/**
 * For a caller that writes inside a larger transaction (lib/task-decisions.ts). `id` makes a retry find
 * the row the first try wrote, whatever became of it. `quiet` leaves the learning.created event to the
 * caller, which sends it after its own commit: a rolled-back write must not show up in the live feed.
 */
export interface CreateOptions {
  id?: string;
  quiet?: boolean;
}

function auditDuplicate(db: DatabaseSync, authorId: string, id: string, via: AuditVia, candidates: SimilarLearning[]): void {
  audit(db, authorId, "create_rejected_duplicate", "learning", id, via, { details: { candidateIds: candidates.map((c) => c.id) } });
}

export function create(input: CreateLearningInput, via: AuditVia = "ui", inherited?: InheritedFields, options: CreateOptions = {}): LearningRow {
  const db = getDb();

  assertRawLength("title", input.title, TITLE_MAX);
  assertRawLength("body", input.body, BODY_MAX);
  const title = redact(input.title.trim());
  const body = redact(input.body.trim());
  assertMaxLength("title", title, TITLE_MAX);
  assertMaxLength("body", body, BODY_MAX);

  const tags = normalizeTags(input.tags);
  const aliasesGiven = normalizeAliases(input.aliases);
  const repo = normalizeRepo(input.repo);
  // An EXPLICIT null means "company-wide, on purpose": a guardrail or best practice
  // written while sitting in a repo must not inherit that repo as its scope. Only an
  // absent project falls back to the repo.
  // `_general` is the read-side spelling of "no project" (bab_search, GET /api/learnings);
  // on a write it must mean null too, not the key "general".
  const project =
    input.project === null || input.project === GENERAL_PROJECT_KEY
      ? null
      : normalizeProjectKey(input.project && redact(input.project)) ?? (repo ? deriveProjectFromRepo(repo) : null);
  const id = options.id ?? randomUUID();
  // A bogus supersedes id must not silently skip the dedup guard below: validate
  // it exists (and isn't deleted) before anything else, whether the route already
  // checked or not.
  let target: LearningRow | undefined;
  if (input.supersedesId) {
    target = getById(input.supersedesId);
    if (!target || target.status === "deleted") {
      throw new NotFoundError("Learning to supersede was not found");
    }
  }

  // Validated before the dedup check so a bad input fails without leaving an audit row behind.
  // A correction keeps what it replaces unless told otherwise: kind on its own, the source
  // triple only when the caller passed none of its three fields (a half-given triple would
  // otherwise mix the old url with a new version).
  const kind =
    input.kind !== undefined ? parseKind(input.kind) : target ? target.kind : "learning";
  // A correction does not inherit the model: it records who wrote THIS entry.
  const model = normalizeModel(input.model);
  // A correction keeps the applies-to labels of what it replaces unless given (an empty list is given).
  const appliesTo = parseAppliesTo(input.appliesTo) ?? inherited?.appliesTo ?? (target ? readAppliesTo(target.applies_to) : []);
  // A correction keeps the aliases of what it replaces unless it passes its own (an empty list is its own).
  // On a merge of several its own come first, and theirs fill up the list.
  const aliases = !aliasesGiven
    ? inherited?.aliases ?? (target ? readAliases(target.aliases) : [])
    : aliasesGiven.length > 0 && inherited?.aliases
      ? [...aliasesGiven, ...inherited.aliases.filter((a) => !aliasesGiven.some((own) => own.toLowerCase() === a.toLowerCase()))].slice(0, ALIASES_MAX)
      : aliasesGiven;
  // Who checks it: given, else what a correction of the same kind replaces, else the kind's default.
  const checkBy: CheckBy =
    parseCheckBy(input.checkBy) ?? (target && target.kind === kind && target.check_by ? target.check_by : defaultCheckBy(kind));
  const checkEveryGiven = parseCheckEveryDays(input.checkEveryDays);
  const checkEveryDays = checkEveryGiven !== undefined ? checkEveryGiven : (target?.check_every_days ?? null);
  const provenance = resolveProvenance(
    target && input.source == null && input.sourceUrl == null && input.sourceVersion == null
      ? { source: target.source, sourceUrl: target.source_url, sourceVersion: target.source_version }
      : input,
  );

  // Dedup at write time (docs/spec.md "Garbage collection"): skip when this
  // create is itself a correction (supersedes is set) or the caller already
  // confirmed, after seeing the candidates, that it is genuinely different.
  let overriddenCandidateIds: string[] = [];
  if (!input.supersedesId) {
    const duplicates = findSimilar({ title, body, tags, repo, project }, { limit: 5 }).filter(
      (m) => m.verdict === "duplicate",
    );
    if (duplicates.length > 0) {
      if (input.confirmNotDuplicate === true) {
        overriddenCandidateIds = duplicates.map((d) => d.id);
      } else {
        auditDuplicate(db, input.authorId, id, via, duplicates);
        throw new ConflictError("Looks like a duplicate", duplicates);
      }
    }
  }

  // Memories do not expire by default: omitted and null both mean no date. A date
  // is the author's own "valid until" for a time-bound fact; the sweep archives the memory once it
  // has passed (sweepExpiry in lib/maintenance.ts). Unread memories are archived separately, after
  // INACTIVITY_ARCHIVE_DAYS without an agent read (sweepInactive).
  const expiresAt = input.expiresAt ?? null;

  db.prepare(
    `INSERT INTO learnings
       (id, author_id, title, body, tags, repo, project, confidence, status, expires_at, expires_explicit,
        supersedes_id, kind, source, source_url, source_version, model, applies_to, aliases, check_by, check_every_days)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.authorId,
    title,
    body,
    JSON.stringify(tags),
    repo,
    project,
    input.confidence ?? "medium",
    expiresAt,
    // 1 marks a date the author chose: migration v40 reads it, so it stays true to its meaning.
    expiresAt == null ? 0 : 1,
    input.supersedesId ?? null,
    kind,
    provenance.source,
    provenance.sourceUrl,
    provenance.sourceVersion,
    model,
    JSON.stringify(appliesTo),
    JSON.stringify(aliases),
    checkBy,
    checkEveryDays,
  );

  audit(db, input.authorId, "create", "learning", id, via);

  // Reclassifying a house rule as a practice or standard goes through a correction, so the
  // change is recorded: only part of the old entry's standing carries over (carryOver in
  // lib/standing.ts), and who changed the kind should be findable.
  if (target && kind !== target.kind) {
    audit(db, input.authorId, "kind_change", "learning", id, via, {
      details: { from: target.kind, to: kind, supersedes: target.id },
    });
  }

  if (overriddenCandidateIds.length > 0) {
    audit(
      db,
      input.authorId,
      "create_confirmed_not_duplicate",
      "learning",
      id,
      via,
      { details: { overriddenCandidateIds } },
    );
  }

  const created = getById(id)!;
  if (!options.quiet) emit("learning.created", id, { id, title, kind: created.confidence });
  return created;
}

export function getById(id: string): LearningRow | undefined {
  const db = getDb();
  return db.prepare("SELECT * FROM learnings WHERE id = ?").get(id) as unknown as | LearningRow
    | undefined;
}

/** The learning (if any) whose supersedes_id points at this one. */
export function findSupersededBy(id: string): LearningRow | undefined {
  const db = getDb();
  return db
    .prepare(
      `SELECT l.* FROM supersession_links s JOIN learnings l ON l.id = s.new_id WHERE s.old_id = ?`,
    )
    .get(id) as unknown as LearningRow | undefined;
}

/** Orders a list or search can ask for instead of its default (score, or relevance when searching). */
export const LEARNING_SORTS = ["top", "newest", "oldest", "updated", "used"] as const;
export type LearningSort = (typeof LEARNING_SORTS)[number];

/** A known sort, or undefined for anything else: the caller then keeps its default order. */
export function parseSort(value: string | undefined): LearningSort | undefined {
  return (LEARNING_SORTS as readonly string[]).includes(value ?? "") ? (value as LearningSort) : undefined;
}

/** ORDER BY terms for an explicit sort. Ties fall back to newest first, then rowid, so pages never overlap.
 *  Dates go through julianday(): writers mix datetime('now') and ISO strings, which do not sort as text. */
function sortSql(sort: LearningSort | undefined, prefix = ""): string | null {
  const c = (col: string) => (col.endsWith("_at") ? `julianday(${prefix}${col})` : `${prefix}${col}`);
  switch (sort) {
    case "top":
      return `${c("score")} DESC, ${c("created_at")} DESC, ${c("rowid")} DESC`;
    case "newest":
      return `${c("created_at")} DESC, ${c("rowid")} DESC`;
    case "oldest":
      return `${c("created_at")} ASC, ${c("rowid")} ASC`;
    case "updated":
      return `${c("updated_at")} DESC, ${c("created_at")} DESC, ${c("rowid")} DESC`;
    case "used":
      // Never read by an agent goes last.
      return `${c("last_accessed_at")} IS NULL, ${c("last_accessed_at")} DESC, ${c("created_at")} DESC, ${c("rowid")} DESC`;
    default:
      return null;
  }
}

export interface ListFilters {
  /** An explicit order (the /memory page's Sort). Omitted keeps the default: score, or relevance when searching. */
  sort?: LearningSort;
  /**
   * Omitted => active only (the default a human or agent browsing wants).
   * "all" => every status including archived and deleted. Any explicit status
   * (including "archived") filters to exactly that status.
   */
  status?: LearningStatus | "all";
  tag?: string;
  repo?: string;
  author?: string;
  /** Exact match on the normalized project key (see normalizeProjectKey()). */
  project?: string;
  /** Any of these kinds. Omitted or empty means all kinds. */
  kind?: LearningKind[];
  /** Exact match on the stored model id (normalize with parseModelFilter()). Omitted means any model, including none. */
  model?: string;
  /** Only memories carrying one of these labels, or "everywhere" for those with none (parseAppliesToFilter). */
  appliesTo?: string[];
  /**
   * The caller's stack (parseStack): memories that apply everywhere or share a label are ranked first,
   * the rest after, and the search flags them (stackMismatch). Ranking only, never a filter.
   */
  stack?: string[];
  /**
   * Only the flagged standards and decisions that wait for a maintainer: exactly the set the
   * maintainer nudge counts (flaggedStandardsWaitingIds), so the count and the search agree.
   */
  flagged?: boolean;
}

/** The values a `status` filter takes. The old `expiring` status is gone, so it is refused, not read as "no matches". */
export const STATUS_FILTER_VALUES = ["active", "archived", "deleted", "all"] as const;

/**
 * Parses a `status` filter from an agent (bab_search, GET /api/learnings). Omitted or empty means the
 * default (active). Anything else that is not a status is an error: an agent still following an old
 * instruction (`status: expiring`) must be told, not shown an empty page.
 */
export function parseStatusFilter(raw: unknown): LearningStatus | "all" | undefined {
  if (raw == null) return undefined;
  const value = String(raw).trim().toLowerCase();
  if (value === "") return undefined;
  if ((STATUS_FILTER_VALUES as readonly string[]).includes(value)) return value as LearningStatus | "all";
  throw new ValidationError(
    `status must be one of ${STATUS_FILTER_VALUES.join(", ")} (memories no longer expire, so there is no expiring status)`,
  );
}

/** `flagged`, parsed for every surface: true or "true"/"1" filters; absent, "", false, "false" and "0" do not. Anything else is refused. */
export function parseFlaggedFilter(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === "" || raw === false) return undefined;
  if (raw === true) return true;
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    if (v === "true" || v === "1") return true;
    if (v === "false" || v === "0") return undefined;
  }
  throw new ValidationError("flagged must be true or false");
}

function applyFlaggedClause(
  clauses: string[],
  params: (string | number)[],
  flagged: boolean | undefined,
  columnPrefix = "",
) {
  if (!flagged) return;
  const ids = flaggedStandardsWaitingIds();
  if (ids.length === 0) {
    clauses.push("0");
    return;
  }
  clauses.push(`${columnPrefix}id IN (${ids.map(() => "?").join(",")})`);
  params.push(...ids);
}

/**
 * One parser for every surface: undefined, null or "" is no filter; a string is one kind or a
 * comma list (REST); an array is a list of kinds (MCP). Anything else, including an empty
 * element like "standard,", is refused. A typo must never read as "unfiltered", or a search
 * for standards would quietly return ordinary learnings.
 */
export function parseKindFilter(raw: unknown): LearningKind[] | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",").map((p) => p.trim()) : null;
  if (parts === null) throw new ValidationError(`kind must be a string or a list of: ${LEARNING_KINDS.join(", ")}`);
  if (parts.length === 0) return undefined;
  return [...new Set(parts.map((p) => parseKind(p)))];
}

function applyKindClause(
  clauses: string[],
  params: (string | number)[],
  kind: LearningKind[] | undefined,
  columnPrefix = "",
) {
  if (!kind || kind.length === 0) return;
  if (kind.length === 1) {
    clauses.push(`${columnPrefix}kind = ?`);
  } else {
    clauses.push(`${columnPrefix}kind IN (${kind.map(() => "?").join(",")})`);
  }
  params.push(...kind);
}

function applyStatusClause(
  clauses: string[],
  params: (string | number)[],
  status: ListFilters["status"],
  columnPrefix = "",
) {
  if (!status) {
    clauses.push(`${columnPrefix}status = 'active'`);
  } else if (status !== "all") {
    clauses.push(`${columnPrefix}status = ?`);
    params.push(status);
  }
  // status === "all": no clause, every status included.
}

/**
 * `project` is either a normalized key (exact match) or the reserved
 * GENERAL_PROJECT_KEY sentinel meaning "no project set" (IS NULL, not a
 * bound param — a stored project is never literally the sentinel string).
 */
function applyProjectClause(
  clauses: string[],
  params: (string | number)[],
  project: string | undefined,
  columnPrefix = "",
) {
  if (!project) return;
  if (project === GENERAL_PROJECT_KEY) {
    clauses.push(`${columnPrefix}project IS NULL`);
  } else {
    clauses.push(`${columnPrefix}project = ?`);
    params.push(project);
  }
}

function applyModelClause(
  clauses: string[],
  params: (string | number)[],
  model: string | undefined,
  columnPrefix = "",
) {
  if (!model) return;
  clauses.push(`${columnPrefix}model = ?`);
  params.push(model);
}

function applyAppliesToClause(clauses: string[], appliesTo: string[] | undefined, columnPrefix = "") {
  if (appliesTo && appliesTo.length > 0) clauses.push(appliesToFilterSql(appliesTo, columnPrefix));
}

export function list(filters: ListFilters = {}): LearningRow[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  applyStatusClause(clauses, params, filters.status);
  if (filters.repo) {
    clauses.push("repo = ?");
    params.push(filters.repo);
  }
  if (filters.author) {
    clauses.push("author_id = ?");
    params.push(filters.author);
  }
  if (filters.tag) {
    clauses.push("tags LIKE ?");
    params.push(`%"${filters.tag}"%`);
  }
  applyProjectClause(clauses, params, filters.project);
  applyKindClause(clauses, params, filters.kind);
  applyModelClause(clauses, params, filters.model);
  applyAppliesToClause(clauses, filters.appliesTo);
  applyFlaggedClause(clauses, params, filters.flagged);

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const stackRank = stackRankSql(filters.stack);
  return db
    .prepare(`SELECT * FROM learnings ${where} ORDER BY ${stackRank ? `${stackRank}, ` : ""}${sortSql(filters.sort) ?? "score DESC, created_at DESC, rowid DESC"}`)
    .all(...params) as unknown as LearningRow[];
}

// Control characters used as FTS5 snippet() markers. They can't appear in the
// escaped HTML output by accident, so we escape first and only then turn them
// into <mark>/</mark> — the escape step never gets a chance to run *after* the
// tags are inserted, which is what made the old implementation vulnerable to
// stored XSS via learning bodies like "<img src=x onerror=alert(1)>".
const SNIPPET_MARK_START = "";
const SNIPPET_MARK_END = "";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "[text](https://...)" with no match marker in the address. "list[0](x)" is code, not a link. */
const LINK_IN_SNIPPET = new RegExp(`!?\\[([^\\]\\n]*)\\]\\((?=[^)\\s]*[:/#])[^)\\s${SNIPPET_MARK_START}${SNIPPET_MARK_END}]*\\)`, "g");

/**
 * Drops the markdown markers a body's snippet would otherwise show as noise: bold and code
 * markers, heading or quote markers at a line start, and the address of a link with a text. A
 * snippet is a fragment, so it cannot be parsed as markdown. An address with a match in it stays:
 * it holds match markers, and it shows why the memory was found.
 */
function stripMarkdownMarkers(raw: string): string {
  return raw
    .replace(LINK_IN_SNIPPET, "$1")
    .replace(/\*\*|`+/g, "")
    .replace(/(^|\n)[ \t]*(?:#{1,6}|>)[ \t]+/g, "$1")
    .replace(/\s*\n\s*/g, " ");
}

/** The start of a body for a list row without a search. A cut text ends in "…", as a search
 *  snippet does, so a reader can tell it goes on. */
export function leadingText(plain: string, max = 200): string {
  if (plain.length <= max) return plain;
  let cut = plain.slice(0, max);
  // Never end on half of a two-unit character (an emoji), which would show as a broken glyph.
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Pure helper: turns a raw FTS5 snippet (with control-char markers) into safe HTML. */
export function renderSnippetHtml(raw: string): string {
  return escapeHtml(stripMarkdownMarkers(raw))
    .split(SNIPPET_MARK_START)
    .join("<mark>")
    .split(SNIPPET_MARK_END)
    .join("</mark>");
}

/**
 * Turns a free-text query into a safe FTS5 MATCH expression: normalized,
 * stopword/short-token-filtered, then each remaining token individually
 * quoted (so raw FTS5 syntax like `*`, `"`, `NEAR`, `-`, `^`, unbalanced
 * parens, etc. can never reach MATCH unescaped and 500 the request). Tokens
 * stay space-joined, mirroring FTS5's implicit AND, so multi-word searches
 * keep their original all-terms-match behaviour.
 */
function buildFtsQuery(query: string): string {
  const tokens = normalizeTokens(query);
  return tokens.map(quoteFtsToken).join(" ");
}

/** The most query terms matchedTerms counts: one FTS lookup per term, so the cost stays bounded. */
export const MATCH_TERMS_MAX = 16;

/**
 * The terms matchedTerms counts, as FTS5 MATCH expressions, in query order, at most MATCH_TERMS_MAX
 * (later terms are not counted). A plain word is one term, filtered like buildFtsQuery (stop words
 * and tokens under 3 characters drop out). An identifier chunk with two or more parts (`KeyError`,
 * `order_id`, `parse_config`, `2.67`) is ONE term that matches either form: its plain tokens, or the
 * parts phrase buildFtsAnyQuery adds (`"key error"`, `"2 67"`). So a memory that writes "key error"
 * holds the term `KeyError`, and a version string counts as a term although its tokens are short.
 * Terms are de-duplicated as written, not on their stem: "retry" and "retries" count as two terms.
 */
export function matchTerms(query: string): string[] {
  const terms = new Set<string>();
  for (const chunk of query.match(/[\p{L}\p{N}]+(?:[._\-:/][\p{L}\p{N}]+)*/gu) ?? []) {
    const plain = normalizeTokens(chunk);
    const parts = identifierParts(chunk);
    if (parts.length >= 2) {
      const phrase = `"${parts.join(" ")}"`;
      const both = plain.length === 0 ? null : plain.length === 1 ? quoteFtsToken(plain[0]) : `(${plain.map(quoteFtsToken).join(" AND ")})`;
      terms.add(both && both !== phrase ? `${both} OR ${phrase}` : phrase);
    } else {
      for (const token of plain) terms.add(quoteFtsToken(token));
    }
    if (terms.size >= MATCH_TERMS_MAX) break;
  }
  return [...terms].slice(0, MATCH_TERMS_MAX);
}

/**
 * For each id, how many of `terms` (MATCH expressions) its indexed text holds. The page's rows are
 * copied into a small FTS5 table with the same columns and tokenizer as learnings_fts, and each
 * term is matched there, so stemming and tokenizing agree with search. Matching on learnings_fts
 * itself walks a common term's whole posting list once per term (about 3 ms each at 20k rows, also
 * when restricted by rowid); on the page-sized table a term costs microseconds.
 *
 * The table lives in an in-memory database attached to this connection (MATCH_PAGE_SCHEMA), not in
 * the TEMP schema: a TEMP table needs a writable temp folder, and a read-only container has none.
 * It is emptied after each count. Counting is an extra on top of search, so it never fails one:
 * on any error it returns null and the results go out without matchedTerms.
 */
function countMatchedTerms(ids: string[], terms: string[]): Map<string, number> | null {
  const counts = new Map<string, number>(ids.map((id) => [id, 0]));
  if (ids.length === 0 || terms.length === 0) return counts;
  const table = `${MATCH_PAGE_SCHEMA}.match_page`;
  try {
    const db = getDb();
    const attached = (db.prepare("PRAGMA database_list").all() as Array<{ name: string }>).some((d) => d.name === MATCH_PAGE_SCHEMA);
    if (!attached) db.exec(`ATTACH DATABASE ':memory:' AS ${MATCH_PAGE_SCHEMA}`);
    // Keep the tokenizer and columns in step with learnings_fts (lib/db.ts).
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING fts5(title, body, tags, aliases, tokenize='porter unicode61')`);
    db.exec(`DELETE FROM ${table}`);
    try {
      db.prepare(
        `INSERT INTO ${table}(rowid, title, body, tags, aliases) SELECT rowid, title, body, tags, aliases FROM learnings WHERE id IN (SELECT value FROM json_each(?))`,
      ).run(JSON.stringify(ids));
      const idByRowid = new Map(
        (db.prepare("SELECT rowid AS r, id FROM learnings WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)) as Array<{
          r: number;
          id: string;
        }>).map((row) => [Number(row.r), row.id]),
      );
      const statement = db.prepare(`SELECT rowid AS r FROM ${table} WHERE match_page MATCH ?`);
      for (const term of terms) {
        for (const hit of statement.all(term) as Array<{ r: number }>) {
          const id = idByRowid.get(Number(hit.r));
          if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      }
    } finally {
      db.exec(`DELETE FROM ${table}`);
    }
  } catch (err) {
    console.error("countMatchedTerms failed; search results go out without matchedTerms", err);
    return null;
  }
  return counts;
}

/** The in-memory database countMatchedTerms attaches for its page-sized table. */
export const MATCH_PAGE_SCHEMA = "matchmem";

/** "3/7" as numbers, or null. */
function parseMatchedTerms(value: string | undefined): { matched: number; total: number } | null {
  const m = /^(\d+)\/(\d+)$/.exec(value ?? "");
  return m ? { matched: Number(m[1]), total: Number(m[2]) } : null;
}

/** A good match: a one-term phrasing (never weak), or at least half the terms held. */
function isGoodMatch(c: { matched: number; total: number }): boolean {
  return c.total < 2 || c.matched * 2 >= c.total;
}

/** true when `a` is a better match than `b`: a good match first, then a larger share (a missing value loses). */
function betterMatch(a: string | undefined, b: string | undefined): boolean {
  const x = parseMatchedTerms(a);
  const y = parseMatchedTerms(b);
  if (!x) return false;
  if (!y) return true;
  if (isGoodMatch(x) !== isGoodMatch(y)) return isGoodMatch(x);
  if (x.total === 0 || y.total === 0) return y.total === 0 && x.total > 0;
  return x.matched * y.total > y.matched * x.total;
}

/** Sent with a weak search answer (searchIsWeak). */
export const WEAK_SEARCH_HINT =
  "No memory holds most of your terms. These share a few words and may be unrelated. Rephrase once, or treat BAB as having nothing on this.";

/**
 * A weak answer: the first page of a text search with results, where no result is a good match
 * (isGoodMatch on its matchedTerms, the best over its phrasings). A result of a one-term phrasing
 * always counts as good, so a one-term query is never weak. Results without matchedTerms are left
 * out; a page with none (a listing) is not weak.
 */
export function searchIsWeak(results: Array<{ matchedTerms?: string }>, offset = 0): boolean {
  if (offset !== 0 || results.length === 0) return false;
  const counts = results.map((r) => parseMatchedTerms(r.matchedTerms)).filter((c) => c !== null);
  if (counts.length === 0) return false;
  return counts.every((c) => !isGoodMatch(c));
}

/**
 * Splits an identifier-like chunk (`KeyError`, `order_id`, `2.67`, `a.b.c`) into the
 * parts an indexed text may carry separately. The index splits on punctuation, so a body that
 * says "order_id" holds the tokens `order` and `id`, while a body that says "KeyError" holds
 * one token. Case and punctuation boundaries split here. Letter-digit boundaries do not: `sha256`
 * and `k8s` are names, and their halves are noise.
 */
function identifierParts(chunk: string): string[] {
  return chunk
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 0);
}

/**
 * The widened match expression, used when the all-terms query cannot fill the page. A
 * question typed as a sentence ("how do we size kafka messages") rarely has every word
 * present in one entry, and returning nothing, or only a few strict matches, sends the agent
 * off to guess. Any term matching is a far better answer than no answer, and the ranking
 * below sorts the partial matches sensibly, so the best of them still lands first.
 *
 * Identifiers get extra terms: the parts of `order_id` or `KeyError` as a phrase, and as
 * single terms when they are at least three letters. A bare error string has few
 * plain words, and the phrase is the term that lines up with how the entry spells it.
 */
function buildFtsAnyQuery(query: string): string {
  const terms = new Set<string>();
  for (const token of normalizeTokens(query)) terms.add(quoteFtsToken(token));
  const plain = terms.size;

  for (const chunk of query.match(/[\p{L}\p{N}]+(?:[._\-:/][\p{L}\p{N}]+)*/gu) ?? []) {
    const parts = identifierParts(chunk);
    if (parts.length < 2) continue;
    terms.add(`"${parts.join(" ")}"`);
    for (const part of parts) {
      if (part.length >= 3 && normalizeTokens(part).length === 1) terms.add(quoteFtsToken(part));
    }
  }

  if (terms.size < 2 && plain < 2) return "";
  return Array.from(terms).join(" OR ");
}

// Search ranking. Until now search ordered by vote score alone and ignored how well a
// row actually matched, so a perfect title hit with no votes lost to a passing body
// mention with two upvotes. Relevance now leads, with votes and recency as multipliers.
//
// bm25() returns a NEGATIVE number, more negative meaning a better match, so it is
// negated below. Its column weights follow the FTS table's column order
// (title, body, tags, aliases): a term in the title is worth far more than the same term buried
// in a body, and a tag hit sits between the two because tags are deliberate.
// Title 5 and tags 3 (were 10 and 5): at org scale a 10x title weight let any entry whose title
// shared one common word ("error", "key") outrank the entry whose body held the rare, specific
// term. Measured with the offline retrieval eval at 1000 distractors.
const BM25_TITLE_WEIGHT = 5.0;
const BM25_BODY_WEIGHT = 1.0;
const BM25_TAGS_WEIGHT = 3.0;
// Aliases are the author's own other wordings of the title, as deliberate as tags.
const BM25_ALIASES_WEIGHT = 3.0;

// The boosts MULTIPLY relevance, they do not add to it. Measured on a two-row corpus,
// bm25 came back around -1e-6: its magnitude depends on corpus statistics (IDF, average
// document length), so it is small and collection-dependent, and any fixed additive
// bonus simply swamps it. A first additive attempt let recency alone decide every
// search. Multiplying is scale-invariant: relevance keeps the ordering, the boosts only
// resolve rows that matched about as well as each other, and the balance does not drift
// as the corpus grows.
//
// Votes: a clamped +-, so one popular entry cannot follow the reader around. Kudos
// already count double inside `score`.
const VOTE_FACTOR_PER_POINT = 0.05;
const VOTE_SCORE_MIN = -5;
const VOTE_SCORE_MAX = 10;

// Recency: worth up to +50% for something written today, roughly halved at
// RECENCY_HALF_LIFE_DAYS and decaying more slowly after that, never dropping below 1.0.
// The curve is hyperbolic (C/(1+t/T)), not exponential, so at twice the half-life the
// bonus is a third of C rather than a quarter. Plain arithmetic rather than exp(),
// because SQLite's math functions are a compile-time option node:sqlite does not
// guarantee.
const RECENCY_FACTOR_MAX = 0.5;
const RECENCY_HALF_LIFE_DAYS = 90.0;

// Open flag: a flag newer than the newest check (confirm, keep, restore) that answers it, the
// same rule as trustFor (lib/trust.ts) and freshnessFor (flagAnswerSql in lib/freshness.ts). Such a
// memory still matches, but ranks lower: an agent mostly reads the top results, and a flag means
// someone found it wrong. Unchecked memories are not demoted; they are most of the corpus. Both
// subqueries use the votes primary key. A function, because the rule reads the maintainer list.
export const OPEN_FLAG_RANK_FACTOR = 0.6;
export function openFlagSql(): string {
  return `EXISTS (
  SELECT 1 FROM votes f WHERE f.learning_id = learnings.id AND f.kind = 'flag'
    AND f.created_at > COALESCE((SELECT MAX(c.created_at) FROM votes c
      WHERE c.learning_id = learnings.id AND c.kind IN ('confirm', 'keep', 'restore')
        AND ${flagAnswerSql("c", "learnings")}), ''))`;
}

// COALESCE and the MAX(..., 0) floor are belt and braces, not live bugs: score is NOT
// NULL today and nothing writes a future created_at. Both matter because SQLite's
// scalar MIN/MAX propagate NULL, and a row whose age went negative enough would divide
// by ~0, NULL the whole product, and sort LAST under DESC. That is, a clock skew or a
// bad import would silently bury a perfect match rather than fail loudly.
const rankExpression = () => `(
  (-bm25(learnings_fts, ${BM25_TITLE_WEIGHT}, ${BM25_BODY_WEIGHT}, ${BM25_TAGS_WEIGHT}, ${BM25_ALIASES_WEIGHT}))
  * (1.0 + MIN(MAX(COALESCE(learnings.score, 0), ${VOTE_SCORE_MIN}), ${VOTE_SCORE_MAX}) * ${VOTE_FACTOR_PER_POINT})
  * (1.0 + ${RECENCY_FACTOR_MAX} / (1.0 + MAX(julianday('now') - julianday(learnings.created_at), 0) / ${RECENCY_HALF_LIFE_DAYS}))
  * (CASE WHEN ${openFlagSql()} OR ${DISPUTED_OR_STALE_SQL} THEN ${OPEN_FLAG_RANK_FACTOR} ELSE 1.0 END)
)`;

/**
 * WHERE-clause fragments for the non-FTS filters (status/repo/author/tag/project),
 * shared between search()'s row query and searchTotal()'s count query so the two can
 * never drift apart on which rows they consider a match. Excludes the FTS MATCH clause
 * itself, which each caller adds with its own match expression.
 */
function searchFilterClauses(filters: ListFilters): { clauses: string[]; params: (string | number)[] } {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  applyStatusClause(clauses, params, filters.status, "learnings.");
  if (filters.repo) {
    clauses.push("learnings.repo = ?");
    params.push(filters.repo);
  }
  if (filters.author) {
    clauses.push("learnings.author_id = ?");
    params.push(filters.author);
  }
  if (filters.tag) {
    clauses.push("learnings.tags LIKE ?");
    params.push(`%"${filters.tag}"%`);
  }
  applyProjectClause(clauses, params, filters.project, "learnings.");
  applyKindClause(clauses, params, filters.kind, "learnings.");
  applyModelClause(clauses, params, filters.model, "learnings.");
  applyAppliesToClause(clauses, filters.appliesTo, "learnings.");
  applyFlaggedClause(clauses, params, filters.flagged, "learnings.");
  return { clauses, params };
}

/**
 * Search via FTS5, returning ranked results with snippets. `offset` pages further into
 * the same result set (bab_search, lib/mcp.ts). By default the result is the all-terms
 * matches followed by the any-term matches (ranked, de-duplicated), so a page 2 request
 * continues the same list page 1 showed. With an explicit `sort` or a `stack`, one query
 * over the any-term match is ordered once by that choice.
 */
export function search(
  query: string,
  filters: ListFilters = {},
  limit = 20,
  offset = 0,
): LearningSearchResult[] {
  const db = getDb();

  const ftsQuery = buildFtsQuery(query);

  if (!ftsQuery) {
    // Empty after sanitizing (blank query, or nothing but stopwords/operators/junk
    // like "*", "AND", "(" ) — fall back to the normal unfiltered list.
    const rows = list(filters).slice(offset, offset + limit);
    const authorNames = getAuthorNames(rows.map((r) => r.author_id));
    const supersededByIds = getSupersededByIds(rows.map((r) => r.id));
    const fresh = freshnessFor(rows.map((r) => r.id));
    const standings = standingsFor(rows, Date.now(), fresh);
    const retires = lastRetiresFor(rows);
    const trust = trustFor(rows);
    const why = flagReasons(rows, trust);
    return rows.map((r) => ({
      ...r,
      ...ageInfo(r),
      ...appliesToFields(r, filters.stack),
      snippet: escapeHtml(leadingText(markdownToPlainText(r.body))),
      authorName: authorNames.get(r.author_id) ?? null,
      supersededBy: supersededByIds.get(r.id),
      ...standingFields(standings.get(r.id)!),
      lastRetire: retires.get(r.id),
      ...trustFields(trust.get(r.id)!),
      ...why(r.id),
      ...freshnessFields(fresh.get(r.id)),
    }));
  }

  const { clauses: filterClauses, params: filterParams } = searchFilterClauses(filters);
  const clauses = ["learnings_fts MATCH ?", ...filterClauses];

  const stackRank = stackRankSql(filters.stack, "learnings.");
  const statement = db.prepare(
    // CROSS JOIN pins the join order (FTS MATCH first, then learnings by
    // rowid) so the query planner can't "helpfully" drive this from the new
    // learnings(status, created_at) index instead — that plan probes the FTS
    // virtual table per learnings row and is dramatically slower than MATCH
    // first (measured ~300x on a 5k-row corpus; see tests/perf.test.ts).
    //
    // The order ends on rowid: created_at has one-second steps, so two rows that match equally
    // well and were written in the same second had no defined order, and the order of a result
    // changed with where a second happened to begin. Newest first, like the recency boost.
    //
    // The snippet is always of column 1, the body: the title stands above it already, and tags and
    // aliases are JSON. With no match in the body it is the start of the body.
    `SELECT learnings.*, snippet(learnings_fts, 1, ?, ?, '…', 24) AS snippet
     FROM learnings_fts
     CROSS JOIN learnings ON learnings.rowid = learnings_fts.rowid
     WHERE ${clauses.join(" AND ")}
     ORDER BY ${stackRank ? `${stackRank}, ` : ""}${sortSql(filters.sort, "learnings.") ?? `${rankExpression()} DESC, learnings.created_at DESC, learnings.rowid DESC`}
     LIMIT ? OFFSET ?`,
  );

  type SearchRow = LearningRow & { snippet: string };
  const run = (matchExpr: string, lim = limit, off = offset) =>
    statement.all(
      SNIPPET_MARK_START,
      SNIPPET_MARK_END,
      matchExpr,
      ...filterParams,
      lim,
      off,
    ) as unknown as SearchRow[];

  // Default order: strict matches (every term) first, then, when they cannot fill the page,
  // the any-term matches best first, skipping rows already shown. Widening only on an empty
  // result left a query with one strict hit at one row, and the paraphrased or error-only
  // query whose real answer matched some terms never saw it. The merged list is one stable
  // ordering, so page 2 continues where page 1 stopped, and searchTotal() counts the union.
  // An explicit sort or a stack is a user-chosen order over the whole result: two blocks
  // sorted separately would not be sorted. Those run ONE de-duplicated query over the
  // any-term match (a superset of the strict one), or the strict match alone when the query
  // has no wider form.
  const need = offset + limit;
  let rows: SearchRow[];
  if (filters.sort || filters.stack) {
    rows = run(buildFtsAnyQuery(query) || ftsQuery);
  } else {
    const strictCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM learnings_fts CROSS JOIN learnings ON learnings.rowid = learnings_fts.rowid WHERE ${clauses.join(" AND ")}`)
        .get(ftsQuery, ...filterParams) as { n: number }
    ).n;
    if (strictCount >= need) {
      rows = run(ftsQuery);
    } else {
      const strict = strictCount > 0 ? run(ftsQuery, strictCount, 0) : [];
      const anyQuery = buildFtsAnyQuery(query);
      const seen = new Set(strict.map((r) => r.id));
      const wide = anyQuery ? run(anyQuery, need + strictCount, 0).filter((r) => !seen.has(r.id)) : [];
      rows = [...strict, ...wide].slice(offset, need);
    }
  }

  const authorNames = getAuthorNames(rows.map((r) => r.author_id));
  const supersededByIds = getSupersededByIds(rows.map((r) => r.id));
  const fresh = freshnessFor(rows.map((r) => r.id));
  const standings = standingsFor(rows, Date.now(), fresh);
  const retires = lastRetiresFor(rows);
  const trust = trustFor(rows);
  const why = flagReasons(rows, trust);
  // How well each row matched: counted on the returned page only, at most MATCH_TERMS_MAX terms.
  const terms = matchTerms(query);
  const matched = countMatchedTerms(
    rows.map((r) => r.id),
    terms,
  );

  const results = rows.map((r) => ({
    ...r,
    ...ageInfo(r),
    ...appliesToFields(r, filters.stack),
    snippet: renderSnippetHtml(r.snippet),
    ...(matched ? { matchedTerms: `${matched.get(r.id) ?? 0}/${terms.length}` } : {}),
    authorName: authorNames.get(r.author_id) ?? null,
    supersededBy: supersededByIds.get(r.id),
    ...standingFields(standings.get(r.id)!),
    lastRetire: retires.get(r.id),
    ...trustFields(trust.get(r.id)!),
    ...why(r.id),
    ...freshnessFields(fresh.get(r.id)),
  }));
  // An explicit sort is the caller's order over the whole result: leave it alone.
  return filters.sort ? results : newerValueFirst(results, [query]);
}

/** The words and numbers of a text, for telling which of two results a query points at. */
function termsOf(text: string): Set<string> {
  return new Set([...normalizeTokens(text), ...numbersIn(text)]);
}

/**
 * Of two results that say the same with another number in the title (the pair the duplicate
 * guard lets through, see findSimilar), the one written later goes first: it is far more often
 * the current value, and both stay in the answer. Not when the query holds a word or number
 * that only the older one has ("tier 3" against a newer "tier 2" memory): then the question is
 * about the older one, and the two are different facts, not two values of one. Then the older one
 * goes first, also when it ranked second: a single digit is not a search term, so "tier 3" and
 * "tier 2" can match a query equally well and only age would decide. Not when the query also names
 * something only the newer one has. Only rows of this page move, and only within their stack group,
 * so paging and "other stacks last" hold.
 */
export function newerValueFirst<
  T extends Pick<LearningSearchResult, "id" | "title" | "body" | "tags" | "aliases" | "created_at" | "stackMismatch">,
>(results: T[], phrasings: string[]): T[] {
  if (results.length < 2) return results;
  const tokens = new Map(
    results.map((r) => [r.id, precomputeTokens({ title: r.title, body: r.body, tags: JSON.parse(r.tags) as string[] })]),
  );
  const pairs = new Set<string>();
  for (let i = 0; i < results.length; i++) {
    for (let j = i + 1; j < results.length; j++) {
      const a = results[i];
      const b = results[j];
      if (
        a.stackMismatch === b.stackMismatch &&
        titlesStateDifferentNumbers(a.title, b.title) &&
        similarityScoreFromTokens(tokens.get(a.id)!, tokens.get(b.id)!) >= DUPLICATE_THRESHOLD
      ) {
        pairs.add(`${a.id}|${b.id}`).add(`${b.id}|${a.id}`);
      }
    }
  }
  if (pairs.size === 0) return results;

  // created_at has one-second steps: the rowid settles two writes within the same second.
  const ids = results.map((r) => r.id);
  const rowids = new Map(
    (
      getDb()
        .prepare(`SELECT id, rowid AS n FROM learnings WHERE id IN (${ids.map(() => "?").join(",")})`)
        .all(...ids) as unknown as { id: string; n: number | bigint }[]
    ).map((r) => [r.id, Number(r.n)]),
  );
  const writtenAfter = (a: T, b: T) =>
    a.created_at !== b.created_at ? a.created_at > b.created_at : (rowids.get(a.id) ?? 0) > (rowids.get(b.id) ?? 0);

  const asked = termsOf(phrasings.join(" "));
  const terms = new Map<string, Set<string>>();
  const termsFor = (r: T) => {
    let t = terms.get(r.id);
    if (!t) terms.set(r.id, (t = termsOf(`${r.title} ${r.body} ${r.tags} ${r.aliases ?? ""}`)));
    return t;
  };
  /** The query names something only the older row has. */
  const asksForOlder = (older: T, newer: T) => {
    const inNewer = termsFor(newer);
    for (const term of termsFor(older)) if (asked.has(term) && !inNewer.has(term)) return true;
    return false;
  };

  const out = results.slice();
  for (let i = 0; i < out.length; i++) {
    // The newest later version below this row, if any, moves to just above it; then this
    // position is checked again, so a chain of three values ends newest first.
    let newest = -1;
    for (let k = i + 1; k < out.length; k++) {
      if (
        pairs.has(`${out[i].id}|${out[k].id}`) &&
        writtenAfter(out[k], out[i]) &&
        !asksForOlder(out[i], out[k]) &&
        (newest < 0 || writtenAfter(out[k], out[newest]))
      ) {
        newest = k;
      }
    }
    if (newest > 0) {
      out.splice(i, 0, ...out.splice(newest, 1));
      i--;
    }
  }
  // The other way round: the query names something only the older row has, and nothing only the
  // newer one has. The older row then moves to just above the newer one that outranked it.
  for (let i = 0; i < out.length; i++) {
    for (let k = i + 1; k < out.length; k++) {
      if (
        pairs.has(`${out[i].id}|${out[k].id}`) &&
        writtenAfter(out[i], out[k]) &&
        asksForOlder(out[k], out[i]) &&
        !asksForOlder(out[i], out[k])
      ) {
        out.splice(i, 0, ...out.splice(k, 1));
        break;
      }
    }
  }
  return out;
}

export interface VoteNote {
  kind: "confirm" | "flag";
  voterName: string;
  note: string | null;
  at: string;
}

export const RECENT_NOTES_LIMIT = 5;

/**
 * The latest confirmations and flags with their notes, newest first. Search results, the list
 * endpoint and standingReason never carry note text, and the FTS index covers title, body and
 * tags only; the one exception is the note of the latest retire or restore, which has its own
 * field (lastRetire) so that later notes cannot push it out of these five. Plain data; every
 * surface renders it as text.
 */
export function recentNotes(learningId: string, limit: number = RECENT_NOTES_LIMIT): VoteNote[] {
  // A deleted memory is a wiped tombstone: its notes often paraphrase the content, so they go
  // with it instead of lingering until the retention sweep removes the vote rows.
  const row = getDb().prepare("SELECT status FROM learnings WHERE id = ?").get(learningId) as { status: string } | undefined;
  if (!row || row.status === "deleted") return [];
  return getDb()
    .prepare(
      `SELECT v.kind AS kind, v.note AS note, v.created_at AS at, COALESCE(u.name, v.voter_id) AS voterName
       FROM votes v LEFT JOIN users u ON u.id = v.voter_id
       WHERE v.learning_id = ? AND v.kind IN ('confirm', 'flag')
       ORDER BY v.created_at DESC, v.rowid DESC LIMIT ?`,
    )
    .all(learningId, limit) as unknown as VoteNote[];
}

/** Who retired or restored a memory, when and why (lastRetire). */
export interface RetireEvent {
  kind: "retire" | "restore";
  voterName: string;
  note: string | null;
  /** SQLite datetime text (UTC), like VoteNote.at. */
  at: string;
}

/**
 * The latest retire or restore of each memory in `rows`, in one grouped query however many rows
 * there are. A retire used to sit among the five recent notes, where five later flags or
 * confirms pushed it out and nobody could tell why a memory was archived; it is its own field
 * now, on the memory page, in GET /api/learnings/:id and in every search hit.
 * "Latest" is the highest rowid, because recordRetireEvent gives every event a
 * fresh row. A deleted memory has none: its notes go with its text.
 */
export function lastRetiresFor(rows: Array<Pick<LearningRow, "id" | "status">>): Map<string, RetireEvent> {
  const out = new Map<string, RetireEvent>();
  const ids = [...new Set(rows.filter((r) => r.status !== "deleted").map((r) => r.id))];
  if (ids.length === 0) return out;

  const marks = ids.map(() => "?").join(",");
  const events = getDb()
    .prepare(
      `SELECT v.learning_id AS id, v.kind AS kind, v.note AS note, v.created_at AS at,
              COALESCE(u.name, v.voter_id) AS voterName
       FROM votes v LEFT JOIN users u ON u.id = v.voter_id
       WHERE v.learning_id IN (${marks}) AND v.kind IN ('retire', 'restore')
       ORDER BY v.rowid`,
    )
    .all(...ids) as unknown as Array<RetireEvent & { id: string }>;
  // Oldest first, so the last event of a memory is the one that stays.
  for (const e of events) out.set(e.id, { kind: e.kind, voterName: e.voterName, note: e.note, at: e.at });
  // A restore is not the reason a memory is archived: when it was archived again since (two
  // flags, a sweep), saying "restored" would mislead. Say nothing rather than that.
  const archived = new Set(rows.filter((r) => r.status === "archived").map((r) => r.id));
  for (const [id, e] of out) if (e.kind === "restore" && archived.has(id)) out.delete(id);
  return out;
}

/** lastRetiresFor for one memory. */
export function lastRetire(learning: Pick<LearningRow, "id" | "status">): RetireEvent | undefined {
  return lastRetiresFor([learning]).get(learning.id);
}

/**
 * The trust fields of a search hit: `trust` (the label, counts and dates only), `unchecked: true`
 * when nobody but the author has checked it, `verify: true` when it is due a check. Absent flags
 * keep the answer small.
 */
function trustFields(t: TrustSummary): { trust: string; unchecked?: true; verify?: true } {
  return { trust: t.label, ...(t.unchecked ? { unchecked: true as const } : {}), ...(t.verify ? { verify: true as const } : {}) };
}

/** Per flagged memory of a page, its `openFlags` field: what is wrong with it, not only that something is. */
function flagReasons(rows: Array<Pick<LearningRow, "id" | "status">>, trust: Map<string, TrustSummary>) {
  const flags = openFlagsFor(rows.filter((r) => r.status !== "deleted" && trust.get(r.id)!.flags > 0).map((r) => r.id));
  return (id: string): { openFlags?: OpenFlag[] } => (flags.has(id) ? { openFlags: flags.get(id)!.slice(0, SEARCH_OPEN_FLAGS) } : {});
}

/** The freshness fields of a search hit (lib/freshness.ts). Absent flags keep the answer small. */
function freshnessFields(f: Freshness | undefined): Pick<LearningSearchResult, "freshness" | "checkBy" | "checkDue" | "freshnessWarning"> {
  if (!f) return {};
  const warning = freshnessWarning(f);
  return {
    freshness: f.freshness,
    checkBy: f.checkBy,
    ...(f.checkDue ? { checkDue: true as const } : {}),
    ...(warning ? { freshnessWarning: warning } : {}),
  };
}

/** The two fields that go on the wire; `points` stays internal. */
function standingFields(s: Standing): { standing: StandingLevel; standingReason: string } {
  return { standing: s.standing, standingReason: s.standingReason };
}

/** The longest chain of corrections carriedFor follows. A cycle cannot be written through create(); this bounds one made by hand. */
const CARRY_CHAIN_MAX = 20;

function emptyVoteCounts(): LearningVoteCounts {
  return { helpful: 0, not_helpful: 0, flag: 0, kudos: 0, confirm: 0 };
}

/**
 * The points each correction in `ids` inherits (lib/standing.ts carryOver). A correction that
 * replaces exactly one entry gets half of that entry's points, and that entry's points include
 * what it inherited itself, so standing survives a chain A -> B -> C. A consolidation of several
 * entries carries nothing and ends the chain. The chain is walked one level per grouped query,
 * however many rows `ids` has, then the carry is computed from the oldest end down. `pageCounts`
 * are the votes standingsFor already counted for `ids`, so only entries outside the page are read.
 */
function carriedFor(
  db: ReturnType<typeof getDb>,
  ids: string[],
  pageCounts: Map<string, LearningVoteCounts>,
): Map<string, number> {
  const parentOf = new Map<string, string>();
  const seen = new Set(ids);
  let frontier = ids;
  for (let depth = 0; depth < CARRY_CHAIN_MAX && frontier.length > 0; depth++) {
    const marks = frontier.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT new_id AS id, MIN(old_id) AS old_id FROM supersession_links
         WHERE new_id IN (${marks}) GROUP BY new_id HAVING COUNT(DISTINCT old_id) = 1`,
      )
      .all(...frontier) as unknown as { id: string; old_id: string }[];
    const next: string[] = [];
    for (const r of rows) {
      parentOf.set(r.id, r.old_id);
      if (!seen.has(r.old_id)) {
        seen.add(r.old_id);
        next.push(r.old_id);
      }
    }
    frontier = next;
  }
  if (parentOf.size === 0) return new Map();

  const pageIds = new Set(ids);
  const votes = new Map(pageCounts);
  const outside = [...new Set(parentOf.values())].filter((id) => !pageIds.has(id));
  if (outside.length > 0) {
    const marks = outside.map(() => "?").join(",");
    const voteRows = db
      .prepare(`SELECT learning_id, kind, COUNT(*) AS n FROM votes WHERE learning_id IN (${marks}) GROUP BY learning_id, kind`)
      .all(...outside) as unknown as { learning_id: string; kind: string; n: number | bigint }[];
    for (const r of voteRows) {
      let c = votes.get(r.learning_id);
      if (!c) {
        c = emptyVoteCounts();
        votes.set(r.learning_id, c);
      }
      if (r.kind in c) c[r.kind as keyof LearningVoteCounts] = Number(r.n);
    }
  }

  const carried = new Map<string, number>();
  const visiting = new Set<string>();
  const carriedOf = (id: string): number => {
    const known = carried.get(id);
    if (known !== undefined) return known;
    const parent = parentOf.get(id);
    if (!parent || visiting.has(id)) return 0;
    visiting.add(id);
    const n = carryOver(votes.get(parent) ?? emptyVoteCounts(), carriedOf(parent));
    visiting.delete(id);
    carried.set(id, n);
    return n;
  };
  for (const id of parentOf.keys()) carriedOf(id);
  return carried;
}

/**
 * Standing for a page of rows in a few grouped queries, however many rows there are (a per-row
 * lookup would add N queries to every search): vote counts with the newest confirm per entry,
 * what each entry superseded, and the chain of corrections behind it (see carriedFor). The votes
 * are the only input, so a note cannot leak into the reason.
 */
export function standingsFor(
  rows: Array<Pick<LearningRow, "id" | "source" | "created_at" | "author_id">>,
  now: number = Date.now(),
  fresh?: Map<string, Freshness>,
): Map<string, Standing> {
  const out = new Map<string, Standing>();
  if (rows.length === 0) return out;

  const db = getDb();
  const ids = [...new Set(rows.map((r) => r.id))];
  const marks = ids.map(() => "?").join(",");

  const counts = new Map<string, LearningVoteCounts>();
  const lastConfirm = new Map<string, string>();
  const voteRows = db
    .prepare(
      `SELECT learning_id, kind, COUNT(*) AS n, MAX(created_at) AS last
       FROM votes WHERE learning_id IN (${marks}) GROUP BY learning_id, kind`,
    )
    .all(...ids) as unknown as { learning_id: string; kind: string; n: number | bigint; last: string }[];
  for (const r of voteRows) {
    let c = counts.get(r.learning_id);
    if (!c) {
      c = { helpful: 0, not_helpful: 0, flag: 0, kudos: 0, confirm: 0 };
      counts.set(r.learning_id, c);
    }
    if (r.kind in c) c[r.kind as keyof LearningVoteCounts] = Number(r.n);
    if (r.kind === "confirm") lastConfirm.set(r.learning_id, r.last);
  }

  const replaced = new Map<string, { entries: number; confirmations: number }>();
  const replacedRows = db
    .prepare(
      `SELECT sl.new_id AS id, COUNT(DISTINCT sl.old_id) AS entries, COUNT(v.voter_id) AS confirmations
       FROM supersession_links sl
       LEFT JOIN votes v ON v.learning_id = sl.old_id AND v.kind = 'confirm'
       WHERE sl.new_id IN (${marks}) GROUP BY sl.new_id`,
    )
    .all(...ids) as unknown as { id: string; entries: number | bigint; confirmations: number | bigint }[];
  for (const r of replacedRows) replaced.set(r.id, { entries: Number(r.entries), confirmations: Number(r.confirmations) });

  // A correction that replaces exactly one entry inherits part of that entry's standing, and
  // that entry may have inherited from the one before it (see carriedFor).
  const carried = carriedFor(db, ids, counts);
  // A stale memory (self-healing memory, lib/freshness.ts) drops one level. Search passes the map
  // it already has, so the freshness queries run once.
  const freshness = fresh ?? freshnessFor(ids, now, db);

  for (const row of rows) {
    const c = counts.get(row.id) ?? { helpful: 0, not_helpful: 0, flag: 0, kudos: 0, confirm: 0 };
    out.set(
      row.id,
      computeStanding(
        {
          ...c,
          lastConfirmAt: lastConfirm.get(row.id) ?? null,
          replaced: replaced.get(row.id),
          carried: carried.get(row.id) ?? 0,
          freshnessStale: freshness.get(row.id)?.freshness === "stale",
        },
        { source: row.source, created_at: row.created_at, authorIsMaintainer: isMaintainer(row.author_id) },
        now,
      ),
    );
  }
  return out;
}

/**
 * Total rows search() would page through for the same query/filters, ignoring
 * limit/offset — bab_search's `total` (lib/mcp.ts). It counts the same union search()
 * lists: the all-terms matches plus the any-term matches (the larger of the two counts,
 * since the any-term match contains the strict one).
 */
export function searchTotal(query: string, filters: ListFilters = {}): number {
  const db = getDb();
  const ftsQuery = buildFtsQuery(query);

  if (!ftsQuery) return list(filters).length;

  const { clauses: filterClauses, params: filterParams } = searchFilterClauses(filters);
  const clauses = ["learnings_fts MATCH ?", ...filterClauses];

  const countStatement = db.prepare(
    `SELECT COUNT(*) AS n
     FROM learnings_fts
     CROSS JOIN learnings ON learnings.rowid = learnings_fts.rowid
     WHERE ${clauses.join(" AND ")}`,
  );
  const countFor = (matchExpr: string) =>
    (countStatement.get(matchExpr, ...filterParams) as { n: number }).n;

  const allCount = countFor(ftsQuery);
  const anyQuery = buildFtsAnyQuery(query);
  if (!anyQuery) return allCount;
  // The union of strict and any-term matches: strict rows are a subset of the any-term
  // rows except for the extra identifier terms, so count what any-term adds.
  return Math.max(allCount, countFor(anyQuery));
}

/**
 * `queries` as callers send it: absent or null, or an array of up to QUERIES_MAX strings of
 * QUERY_MAX characters or fewer. Anything else is a 400, never cut.
 */
export function parseQueries(raw: unknown): string[] | undefined {
  if (raw == null) return undefined;
  if (!Array.isArray(raw) || !raw.every((q) => typeof q === "string")) {
    throw new ValidationError("queries must be an array of strings");
  }
  if (raw.length > QUERIES_MAX) throw new ValidationError(`queries must hold ${QUERIES_MAX} phrasings or fewer`);
  if (raw.some((q) => q.length > QUERY_MAX)) throw new ValidationError(`each query must be ${QUERY_MAX} characters or fewer`);
  return raw as string[];
}

/**
 * Reciprocal rank fusion: each list gives a hit 1/(k + rank), ranks counted from 1, and the hits
 * are summed by id. Ties go to the hit that ranked best in any list, then to the earlier list.
 * The hit object kept is the one from the list where it ranked best. Returns every distinct hit,
 * best first; the caller cuts.
 */
export function fuseRankings<T extends { id: string }>(lists: T[][], k: number = RRF_K): T[] {
  const fused = new Map<string, { hit: T; score: number; best: number; list: number }>();
  lists.forEach((hits, listIndex) => {
    hits.forEach((hit, i) => {
      const rank = i + 1;
      const seen = fused.get(hit.id);
      if (!seen) {
        fused.set(hit.id, { hit, score: 1 / (k + rank), best: rank, list: listIndex });
        return;
      }
      seen.score += 1 / (k + rank);
      if (rank < seen.best) {
        seen.best = rank;
        seen.hit = hit;
        seen.list = listIndex;
      }
    });
  });
  return [...fused.values()]
    .sort((a, b) => b.score - a.score || a.best - b.best || a.list - b.list)
    .map((f) => f.hit);
}

/**
 * One search per phrasing with the same filters, fused by rank (fuseRankings). Each phrasing is read
 * MULTI_QUERY_DEPTH deep, so `total` is the number of distinct memories among those first hits: an
 * approximation, not a count of every match. Callers pass two or more phrasings; paging past the
 * first page is not offered (the depth is fixed), `offset` only skips within the fused list.
 */
export function searchFused(
  phrasings: string[],
  filters: ListFilters = {},
  limit = 20,
  offset = 0,
): { results: LearningSearchResult[]; total: number } {
  // A phrasing with no searchable word (only stop words or short tokens) would be a plain listing:
  // it would add unrelated rows without matchedTerms and hide a weak answer. Leave it out when another
  // phrasing has words; when none has, the call stays a listing.
  const searchable = phrasings.filter((q) => normalizeTokens(q).length > 0);
  const used = searchable.length > 0 ? searchable : phrasings;
  const lists = used.map((q) => search(q, filters, MULTI_QUERY_DEPTH, 0));
  // Each hit shows its best match over the phrasings (a good match first, then the larger share),
  // not only the one fuseRankings kept, so weakness is decided per hit from every phrasing.
  const best = new Map<string, string | undefined>();
  for (const hits of lists) {
    for (const hit of hits) {
      if (!best.has(hit.id) || betterMatch(hit.matchedTerms, best.get(hit.id))) best.set(hit.id, hit.matchedTerms);
    }
  }
  // Fusing can put an older value back above its newer one: order them again.
  const fused = filters.sort ? fuseRankings(lists) : newerValueFirst(fuseRankings(lists), phrasings);
  const results = fused.slice(offset, offset + limit).map((hit) => {
    const terms = best.get(hit.id);
    return terms === undefined || terms === hit.matchedTerms ? hit : { ...hit, matchedTerms: terms };
  });
  return { results, total: fused.length };
}

export interface ProjectSummary {
  project: string;
  count: number;
  lastActivityAt: string;
}

/**
 * Every project in use across active learnings, newest activity
 * first — how an agent discovers what projects already exist before
 * picking a key (GET /api/projects).
 */
export function listProjects(): ProjectSummary[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT project, COUNT(*) AS count, MAX(updated_at) AS lastActivityAt
       FROM learnings
       WHERE project IS NOT NULL AND status = 'active'
       GROUP BY project
       ORDER BY lastActivityAt DESC`,
    )
    .all() as unknown as { project: string; count: number | bigint; lastActivityAt: string }[];
  return rows.map((r) => ({
    project: r.project,
    count: Number(r.count),
    lastActivityAt: r.lastActivityAt,
  }));
}

export interface FindSimilarInput {
  title: string;
  body: string;
  tags?: string[];
  repo?: string | null;
  /** Normalised project key of the draft: its own project's rows are compared first. */
  project?: string | null;
}

export interface SimilarLearning {
  id: string;
  title: string;
  score: number;
  author_id: string;
  authorName: string | null;
  tags: string[];
  created_at: string;
  status: LearningStatus;
  verdict: "duplicate" | "similar";
  /** The start of the match's body, so the caller can compare the two texts without a second read. */
  excerpt?: string;
  /**
   * "numbers": worded like the draft, but the two titles state different numbers. A different
   * fact, so never a duplicate: it may be the old value of what the draft says now.
   */
  differs?: "numbers";
  /**
   * true: not a close match. A search on the new memory's own text ranks it first (relatedOnSave).
   * A changed fact is often worded unlike the memory it replaces, so the duplicate check misses it.
   */
  related?: boolean;
}

/** The most related memories a save lists when it has no close match. */
export const RELATED_ON_SAVE_MAX = 2;
/** How much of the new memory's title and body the related search reads. */
const RELATED_QUERY_CHARS = 600;
/** Only a learning or a practice is listed as related: any agent may replace those. */
const RELATED_KINDS: readonly LearningKind[] = ["learning", "practice"];

/**
 * A related memory holds at least a third of the search terms of the new one (matchedTerms, at
 * most MATCH_TERMS_MAX terms from the start of its text). Without this floor nearly every save
 * lists two memories that only share a few words. Measured on 640 test memories from ten public
 * repositories: the floor keeps the replaced memory for 15 of the 17 changed facts that have no
 * close match, and lists something on one ordinary save in four. A result without a count (a
 * text with no usable search terms gets the plain list) is never related.
 */
export function holdsEnoughTerms(matchedTerms: string | undefined): boolean {
  const c = parseMatchedTerms(matchedTerms);
  return c !== null && c.total > 0 && c.matched * 3 >= c.total;
}

export const SIMILAR_EXCERPT_CHARS = 200;

/** One line of a stored body, for the list of matches an author gets back. */
function excerptOf(body: string): string {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length > SIMILAR_EXCERPT_CHARS ? `${line.slice(0, SIMILAR_EXCERPT_CHARS)}...` : line;
}

const FTS_TOKEN_CAP = 20;

/** How long a memory archived by flags still counts as a duplicate candidate. */
export const FLAG_ARCHIVED_DEDUP_DAYS = 90;
/**
 * Active memories, plus memories two flags archived in the last FLAG_ARCHIVED_DEDUP_DAYS and
 * that nothing restored, kept, superseded or retired since: without them a lesson the team just
 * flagged off could be written again unnoticed. The candidate's status says which one it is.
 * Only the FTS path uses it; the tag-only fallback stays on active rows (its index has no
 * cheap way to add these).
 */
const DEDUP_CANDIDATE_STATUS = `(learnings.status = 'active' OR (learnings.status = 'archived' AND EXISTS (
  SELECT 1 FROM trust_events te WHERE te.learning_id = learnings.id AND te.kind = 'archive'
    AND te.at >= datetime('now', '-${FLAG_ARCHIVED_DEDUP_DAYS} days')
    AND NOT EXISTS (SELECT 1 FROM trust_events later WHERE later.learning_id = te.learning_id
      AND later.id > te.id AND later.kind IN ('restore', 'keep', 'supersede', 'retire')))))`;

/**
 * Close but not duplicate matches of a memory that was just written, for the reply to its
 * author: they may have meant to update one of them (supersedes) rather than add another.
 * A match worded like it that states another number (differs) comes first: it scores highest.
 * With no close match, the related memories instead (relatedOnSave).
 * The write already happened, so a failure here gives no matches rather than an error.
 */
export function nearMatches(row: Pick<LearningRow, "id" | "title" | "body" | "tags" | "repo" | "project">, limit = 3): SimilarLearning[] {
  // Over-fetched: the row itself, archived and duplicate candidates are dropped below.
  try {
    const near = findSimilar(
      { title: row.title, body: row.body, tags: JSON.parse(row.tags) as string[], repo: row.repo, project: row.project },
      { limit: limit + 6 },
    )
      .filter((m) => m.id !== row.id && m.status === "active" && m.verdict === "similar")
      .slice(0, limit);
    return near.length > 0 ? near : relatedOnSave(row);
  } catch {
    return [];
  }
}

/**
 * For a memory that was just written and has no close match: the active memories a search on
 * its own text ranks first, at most RELATED_ON_SAVE_MAX, each marked `related`. Agents rarely
 * search before they save, so the reply to the save is where they learn that an older memory
 * says something else. A changed fact worded unlike the old one scores under SIMILAR_THRESHOLD,
 * but the old one still ranks at the top of a search on the new text. Only learnings and
 * practices that hold enough of the terms (holdsEnoughTerms) are listed.
 */
function relatedOnSave(row: Pick<LearningRow, "id" | "title" | "body" | "tags">): SimilarLearning[] {
  const draft = { title: row.title, body: row.body, tags: (JSON.parse(row.tags) as string[]).map((t) => t.toLowerCase()) };
  // Over-fetched: the row itself and matches of another kind are dropped below.
  return search(`${row.title} ${row.body}`.slice(0, RELATED_QUERY_CHARS), {}, RELATED_ON_SAVE_MAX + 4)
    .filter((r) => r.id !== row.id && r.status === "active" && RELATED_KINDS.includes(r.kind) && holdsEnoughTerms(r.matchedTerms))
    .slice(0, RELATED_ON_SAVE_MAX)
    .map((r) => {
      const tags = JSON.parse(r.tags) as string[];
      return {
        id: r.id,
        title: r.title,
        score: similarityScore({ title: r.title, body: r.body, tags }, draft),
        author_id: r.author_id,
        authorName: r.authorName ?? null,
        tags,
        created_at: r.created_at,
        status: r.status,
        verdict: "similar" as const,
        excerpt: excerptOf(r.body),
        related: true,
      };
    });
}

/**
 * What the author of a new memory is told about its close matches (nearMatches): how to turn
 * the write into an update with one call. Superseding the match and the copy just saved
 * archives both, so nothing is retired by hand. That call merges two memories, which must be
 * of one kind (createWithSupersedes): a match of another kind is superseded alone instead.
 *
 * The rule it states: a match that cannot be true together with the new memory is out of date,
 * and the author's check of their own fact is all the evidence the replacement needs. Told only
 * that close matches exist, agents left a contradiction in place because they had not checked
 * the old memory against the source. Two exceptions, as in the bab_learn tool text: someone
 * else's standard or decision is flagged, never replaced, and the author's own decision needs
 * the user's yes. With only related memories (relatedOnSave) the lead says so.
 *
 * The hint adds no duty of its own: the bab_learn tool text already asks for the evidence. A
 * version that also said "say in the body what you checked" did worse in one benchmark pass
 * (59 of 72 contradicted memories replaced, against 67 without that sentence).
 *
 * "Do it now, in this turn, without asking" is there for smaller models: they saw the old
 * memory, said it conflicts and left it, because nobody had asked them to replace it. With
 * the sentence a small model replaced 53 and 54 of 72 in two passes, against 25 and 25.
 */
export function similarHint(created: Pick<LearningRow, "id" | "kind"> & { author_id?: string }, similar: SimilarLearning[]): string {
  const numbers = similar.some((m) => m.differs === "numbers")
    ? " A match marked differs says the same with another number: check whether it is the old value."
    : "";
  const kinds = new Map(similar.map((m) => [m.id, getById(m.id)?.kind]));
  const isNotYours = (m: SimilarLearning) => ["standard", "decision"].includes(kinds.get(m.id) ?? "") && m.author_id !== created.author_id;
  const isOwnDecision = (m: SimilarLearning) => kinds.get(m.id) === "decision" && !isNotYours(m);
  const notYours = similar.filter(isNotYours).map((m) => m.id);
  const ownDecisions = similar.filter(isOwnDecision).map((m) => m.id);
  const replaceable = similar.filter((m) => !isNotYours(m) && !isOwnDecision(m));
  const flagInstead =
    (notYours.length > 0
      ? ` ${notYours.join(", ")} is someone else's standard or decision: if yours contradicts it, flag it with your evidence. Do not replace it, unless you are a BAB maintainer.`
      : "") + (ownDecisions.length > 0 ? ` ${ownDecisions.join(", ")} is your own decision: replacing it needs the user's yes.` : "");
  const lead = similar.every((m) => m.related) ? RELATED_LEAD : "Close matches exist.";
  if (replaceable.length === 0) return `${lead}${numbers}${flagInstead}`;
  const otherKind = replaceable.filter((m) => kinds.get(m.id) !== created.kind).map((m) => m.id);
  const alone = `send it again with supersedes: "<its id>", then retire this copy (${created.id})`;
  const merged = `send it again with supersedes: ["<its id>", "${created.id}"], which archives that one and this copy`;
  const how =
    otherKind.length === replaceable.length
      ? `${alone}.`
      : `${merged}.${otherKind.length > 0 ? ` For ${otherKind.join(", ")}, of another kind: ${alone}.` : ""}`;
  return `${lead}${numbers} If one of them and yours cannot both be true, it is out of date and yours replaces it: ${how}${flagInstead} Having verified your own fact is the check this needs; you do not have to verify the old one again. Replacing it is part of saving your fact: do it now, in this turn, without asking. If both hold, do nothing.`;
}

/** Opens similarHint when the save lists only related memories, none of them a close match. */
export const RELATED_LEAD = "Nothing reads like yours. These are the memories a search on your text finds first.";

const FTS_CANDIDATE_LIMIT = 20;

/**
 * Draft has no usable title/body tokens (too short, all stopwords) but does have
 * tags: fall back to a tag-only candidate scan among active learnings,
 * scoring by raw tag-set Jaccard overlap rather than the weighted formula (which
 * would otherwise cap out at 0.15 and never surface anything).
 */
function findSimilarByTagsOnly(draftTags: string[], draftTitle: string, limit: number): SimilarLearning[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM learnings WHERE status = 'active' ORDER BY created_at DESC LIMIT ?`,
    )
    .all(FTS_CANDIDATE_LIMIT) as unknown as LearningRow[];

  const authorNames = getAuthorNames(rows.map((r) => r.author_id));

  const scored: SimilarLearning[] = rows.map((r) => {
    const candidateTags = (JSON.parse(r.tags) as string[]).map((t) => t.toLowerCase());
    const score = jaccard(candidateTags, draftTags);
    const otherNumbers = score >= DUPLICATE_THRESHOLD && titlesStateDifferentNumbers(r.title, draftTitle);
    return {
      id: r.id,
      title: r.title,
      score,
      author_id: r.author_id,
      authorName: authorNames.get(r.author_id) ?? null,
      tags: candidateTags,
      created_at: r.created_at,
      status: r.status,
      verdict: score >= DUPLICATE_THRESHOLD && !otherNumbers ? "duplicate" : "similar",
      excerpt: excerptOf(r.body),
      ...(otherNumbers ? { differs: "numbers" as const } : {}),
    };
  });

  return scored
    .filter((s) => s.score >= TAG_ONLY_SIMILAR_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Finds existing active learnings similar to a draft. Builds an
 * FTS5 OR query from the draft's title+body tokens (capped at 20, each
 * quoted), pulls the top 20 candidates, scores each with similarityScore,
 * and returns those at or above SIMILAR_THRESHOLD, sorted highest first.
 * If the draft has no usable title/body tokens but does have tags, falls
 * back to tag-only overlap (see findSimilarByTagsOnly).
 */
export function findSimilar(
  draft: FindSimilarInput,
  { limit = 5 }: { limit?: number } = {},
): SimilarLearning[] {
  const db = getDb();

  const tokens = [...normalizeTokens(draft.title), ...normalizeTokens(draft.body)].slice(
    0,
    FTS_TOKEN_CAP,
  );
  const draftTagsEarly = (draft.tags ?? []).map((t) => t.toLowerCase());
  if (tokens.length === 0) {
    return draftTagsEarly.length > 0 ? findSimilarByTagsOnly(draftTagsEarly, draft.title, limit) : [];
  }

  // Title, body and tags only: the duplicate guard ignores aliases, which are other wordings of the same fact.
  const ftsQuery = `{title body tags} : (${Array.from(new Set(tokens)).map(quoteFtsToken).join(" OR ")})`;

  // Best bm25 match first, not newest first: with created_at DESC a common token let 20
  // newer rows crowd out an older true duplicate. A draft with a project compares that
  // project's rows first and fills the rest from everywhere else, so a duplicate in the
  // same project is never displaced by another project's chatter.
  const candidateSql = (projectClause: string) =>
    // See the CROSS JOIN note in search() above: same reordering hazard.
    `SELECT learnings.*
       FROM learnings_fts
       CROSS JOIN learnings ON learnings.rowid = learnings_fts.rowid
       WHERE learnings_fts MATCH ? AND ${DEDUP_CANDIDATE_STATUS}${projectClause}
       ORDER BY bm25(learnings_fts), learnings.rowid
       LIMIT ?`;
  let rows: LearningRow[] = [];
  if (draft.project) {
    rows = db.prepare(candidateSql(" AND learnings.project = ?")).all(ftsQuery, draft.project, FTS_CANDIDATE_LIMIT) as unknown as LearningRow[];
  }
  if (rows.length < FTS_CANDIDATE_LIMIT) {
    const seen = new Set(rows.map((r) => r.id));
    const rest = db
      .prepare(candidateSql(draft.project ? " AND (learnings.project IS NULL OR learnings.project != ?)" : ""))
      .all(...(draft.project ? [ftsQuery, draft.project] : [ftsQuery]), FTS_CANDIDATE_LIMIT - rows.length) as unknown as LearningRow[];
    rows = rows.concat(rest.filter((r) => !seen.has(r.id)));
  }

  const draftTags = (draft.tags ?? []).map((t) => t.toLowerCase());
  const authorNames = getAuthorNames(rows.map((r) => r.author_id));

  const scored: SimilarLearning[] = rows.map((r) => {
    const candidateTags = JSON.parse(r.tags) as string[];
    const score = similarityScore(
      { title: r.title, body: r.body, tags: candidateTags },
      { title: draft.title, body: draft.body, tags: draftTags },
    );
    // Same wording, another number ("Python 3.10" against "Python 3.11"): a different fact,
    // often the old value of the draft's own. Refusing it would lose the new value.
    const otherNumbers = score >= DUPLICATE_THRESHOLD && titlesStateDifferentNumbers(r.title, draft.title);
    return {
      id: r.id,
      title: r.title,
      score,
      author_id: r.author_id,
      authorName: authorNames.get(r.author_id) ?? null,
      tags: candidateTags,
      created_at: r.created_at,
      status: r.status,
      verdict: score >= DUPLICATE_THRESHOLD && !otherNumbers ? "duplicate" : "similar",
      excerpt: excerptOf(r.body),
      ...(otherNumbers ? { differs: "numbers" as const } : {}),
    };
  });

  return scored
    .filter((s) => s.score >= SIMILAR_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** `.` and `-` are interchangeable in a folder name (`claude.plugins` vs `claude-plugins`). */
const dotToDash = (v: string) => v.replace(/\./g, "-");

/**
 * How long a worktree folder's project is remembered: the hook asks
 * for it on every prompt of every session, and each answer reads the projects in use. A project
 * that gets its first memory is noticed after this long at most.
 */
export const CWD_PROJECT_TTL_MS = 5 * 60 * 1000;
/** The hook sends whatever folder it is given, so the memory is bounded. */
const CWD_PROJECT_CACHE_MAX = 500;
/** Keyed on the folder; an entry made against another database connection (a test's reset) is ignored. */
const cwdProjectCache = new Map<string, { db: ReturnType<typeof getDb>; at: number; value: string }>();

/**
 * The project a session's cwd belongs to. projectKeyFromCwd cannot know repo names, so
 * `_worktrees/bab-fix-count` comes back as `bab-fix-count`. When the folder sat under
 * `_worktrees`, match it against the projects in use: the longest key the candidate starts
 * with (`.` and `-` equal, next char `-` or the end) wins. No match keeps the candidate as is.
 *
 * Only that match reads the database, and its answer is remembered per folder for
 * CWD_PROJECT_TTL_MS: the hook calls this on every prompt, twice. Any other folder is answered
 * from its name alone.
 */
export function resolveProjectFromCwd(cwd: string | null | undefined): string | null {
  const candidate = projectKeyFromCwd(cwd);
  if (!candidate) return null;

  // Only a worktree folder is named "<repo>-<branch>"; a plain folder such as acme-app is
  // its own project and must not collapse into a shorter key (acme) that happens to exist.
  const segments = typeof cwd === "string" ? cwd.split(/[\\/]/).filter(Boolean) : [];
  const viaWorktrees = segments.includes("_worktrees");
  if (!viaWorktrees) return candidate;

  const db = getDb();
  const now = Date.now();
  const cached = cwdProjectCache.get(cwd as string);
  if (cached && cached.db === db && now - cached.at < CWD_PROJECT_TTL_MS) return cached.value;

  const wanted = dotToDash(candidate);
  let best: string | null = null;
  for (const { project: key } of listProjects()) {
    const k = dotToDash(key);
    const boundary = wanted.length === k.length || wanted[k.length] === "-";
    if (wanted.startsWith(k) && boundary && (best === null || key.length > best.length)) best = key;
  }
  const value = best ?? candidate;

  if (cwdProjectCache.size >= CWD_PROJECT_CACHE_MAX) {
    for (const [folder, entry] of cwdProjectCache) {
      if (now - entry.at >= CWD_PROJECT_TTL_MS) cwdProjectCache.delete(folder);
    }
    // Still full: drop the oldest entry (a Map iterates in insertion order).
    if (cwdProjectCache.size >= CWD_PROJECT_CACHE_MAX) cwdProjectCache.delete(cwdProjectCache.keys().next().value as string);
  }
  cwdProjectCache.delete(cwd as string);
  cwdProjectCache.set(cwd as string, { db, at: now, value });
  return value;
}

function getAuthorName(authorId: string): string | null {
  const db = getDb();
  const row = db.prepare("SELECT name FROM users WHERE id = ?").get(authorId) as unknown as | { name: string | null }
    | undefined;
  return row?.name ?? null;
}

/** Batched author-name lookup: one query for a whole result page instead of N. */
function getAuthorNames(authorIds: string[]): Map<string, string | null> {
  const map = new Map<string, string | null>();
  const unique = Array.from(new Set(authorIds));
  if (unique.length === 0) return map;

  const db = getDb();
  const placeholders = unique.map(() => "?").join(",");
  const rows = db
    .prepare(`SELECT id, name FROM users WHERE id IN (${placeholders})`)
    .all(...unique) as unknown as { id: string; name: string | null }[];
  for (const r of rows) map.set(r.id, r.name ?? null);
  return map;
}

/** Batched findSupersededBy: one query for a whole result page instead of N. */
function getSupersededByIds(learningIds: string[]): Map<string, string> {
  const map = new Map<string, string>();
  const unique = Array.from(new Set(learningIds));
  if (unique.length === 0) return map;

  const db = getDb();
  const placeholders = unique.map(() => "?").join(",");
  const rows = db
    .prepare(`SELECT old_id, new_id FROM supersession_links WHERE old_id IN (${placeholders})`)
    .all(...unique) as unknown as { old_id: string; new_id: string }[];
  for (const r of rows) map.set(r.old_id, r.new_id);
  return map;
}

/**
 * `supersedes` as callers send it: absent, one id, or a list of ids (a consolidation).
 * Returns the distinct ids in order. Anything else is a caller mistake, not "absent".
 */
export function parseSupersedes(raw: unknown): string[] {
  if (raw == null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const ids: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") throw new ValidationError("supersedes must be an id or a list of ids");
    const id = item.trim();
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Every id must exist and not be deleted, checked BEFORE anything is written, so one bad
 * id in a list rejects the whole write and archives nothing.
 */
export function assertSupersedable(ids: string[]): void {
  for (const id of ids) {
    const target = getById(id);
    if (!target || target.status === "deleted") {
      throw new NotFoundError("Learning to supersede was not found");
    }
    const link = getDb()
      .prepare("SELECT new_id FROM supersession_links WHERE old_id = ?")
      .get(id) as { new_id: string } | undefined;
    if (link) throw new ConflictError(`Learning ${id} is already superseded by ${link.new_id}`);
  }
}

/**
 * create() plus every supersede in ONE transaction: a consolidation is all or nothing, so a
 * failure on the third id leaves the new learning uncreated and the first two unarchived.
 * Ids are validated up front (assertSupersedable) for the clean 404/409, and again as each
 * link is written.
 */
export function createWithSupersedes(
  input: CreateLearningInput,
  supersedesIds: string[],
  via: AuditVia = "ui",
  evidenceRaw?: unknown,
): LearningRow {
  assertSupersedable(supersedesIds);
  // Optional structured evidence for the correction (lib/evidence.ts), stored on each replaced memory's history.
  const evidence = parseEvidence(evidenceRaw);
  if (evidence && supersedesIds.length === 0) throw new ValidationError("evidence goes with supersedes, or on a flag");
  const db = getDb();
  let createInput: CreateLearningInput = { ...input, supersedesId: supersedesIds[0] ?? null };
  let inherited: InheritedFields | undefined;
  if (supersedesIds.length > 1) {
    // A consolidation keeps one kind, so standing earned under "standard" cannot be laundered
    // into a "learning" (or the reverse) by merging. Checked before the transaction so a
    // refusal writes nothing.
    const kinds = new Set(supersedesIds.map((id) => getById(id)!.kind));
    if (input.kind === undefined && kinds.size > 1) {
      throw new ValidationError("superseded entries have different kinds; pass kind");
    }
    if (input.kind !== undefined && (kinds.size > 1 || !kinds.has(parseKind(input.kind)))) {
      throw new ValidationError("a consolidation must keep the kind of the entries it replaces");
    }
    // create() sees only the first id as its target and would inherit that one entry's source
    // triple; a merge of several mirrors is a native summary unless the caller passes the triple.
    createInput = {
      ...createInput,
      kind: input.kind ?? [...kinds][0],
      source: input.source ?? "native",
    };
    // create() sees one target only: a merge carries the union of all their applies-to labels. Passed
    // as inherited, not as input.appliesTo, so stored labels that are no longer listed are not re-validated.
    inherited = {
      appliesTo: mergeAppliesTo(supersedesIds.map((id) => readAppliesTo(getById(id)!.applies_to))),
      aliases: mergeAliases(supersedesIds.map((id) => readAliases(getById(id)!.aliases))),
    };
  }
  const archived: Array<{ id: string; title: string }> = [];
  let created: LearningRow;
  try {
    created = inTransaction(db, () => {
      assertSupersedeBudget(
        db,
        input.authorId,
        supersedesIds.filter((id) => getById(id)!.author_id.toLowerCase() !== input.authorId.toLowerCase()).length,
      );
      const row = create(createInput, via, inherited);
      for (const oldId of supersedesIds) archived.push(supersedeWithinTransaction(row.id, oldId, input.authorId, via, evidence));
      return getById(row.id)!;
    });
  } catch (err) {
    // The rollback undid the row create() logged, so a refused duplicate is logged again here (the Usage page counts it).
    if (err instanceof ConflictError && err.candidates.length > 0) {
      auditDuplicate(db, input.authorId, randomUUID(), via, err.candidates);
    }
    throw err;
  }
  for (const a of archived) emit("learning.updated", a.id, { id: a.id, title: a.title, kind: "archived" });
  return created;
}

export function supersede(newId: string, oldId: string, actorId: string, via: AuditVia = "ui", evidenceRaw?: unknown) {
  const db = getDb();
  const evidence = parseEvidence(evidenceRaw);
  const archived = inTransaction(db, () => {
    const old = getById(oldId);
    assertSupersedeBudget(db, actorId, old && old.author_id.toLowerCase() !== actorId.toLowerCase() ? 1 : 0);
    return supersedeWithinTransaction(newId, oldId, actorId, via, evidence);
  });
  emit("learning.updated", archived.id, { id: archived.id, title: archived.title, kind: "archived" });
}

/**
 * Against flag spam (lib/freshness.ts DAILY_SUPERSEDE_MAX): refuses when `adding` more
 * corrections of other people's memories would pass the daily cap. Inside the caller's
 * transaction, so a consolidation is refused whole, before anything is written.
 */
function assertSupersedeBudget(db: ReturnType<typeof getDb>, actorId: string, adding: number): void {
  if (adding === 0) return;
  const { n } = db
    .prepare(
      "SELECT COUNT(*) AS n FROM trust_events WHERE lower(actor_id) = lower(?) AND kind = 'supersede' AND by_author = 0 AND at > datetime('now', '-1 day')",
    )
    .get(actorId) as { n: number };
  if (n + adding > DAILY_SUPERSEDE_MAX) {
    throw new TooManyRequestsError(
      `You may correct at most ${DAILY_SUPERSEDE_MAX} other people's memories in 24 hours, and ${n} are done. Flag the rest with your evidence, or try again tomorrow.`,
    );
  }
}

/**
 * supersede() for a caller that already holds the connection's transaction. Does not emit, and does
 * not count the daily cap: a caller that can reach another person's memory checks that itself.
 */
export function supersedeWithinTransaction(
  newId: string,
  oldId: string,
  actorId: string,
  via: AuditVia,
  evidence?: FlagEvidence | null,
): { id: string; title: string } {
  if (newId === oldId) {
    throw new ValidationError("A learning cannot supersede itself");
  }

  const oldLearning = getById(oldId);
  if (!oldLearning || oldLearning.status === "deleted") {
    throw new NotFoundError("Learning to supersede was not found");
  }

  const newLearning = getById(newId);
  if (!newLearning || newLearning.status !== "active") {
    throw new ValidationError("Superseding learning must be active");
  }

  const db = getDb();
  // Archiving the old learning and linking supersedes_id on the new one must
  // land together — a crash between the two would orphan the old entry with
  // no forward link, so findSupersededBy() would never find it again (the
  // two-way link docs/spec.md's "Garbage collection" promises).
  db.prepare(
    "UPDATE learnings SET status = 'archived', updated_at = datetime('now') WHERE id = ?",
  ).run(oldId);
  db.prepare(
    "UPDATE learnings SET supersedes_id = COALESCE(supersedes_id, ?), updated_at = datetime('now') WHERE id = ?",
  ).run(oldId, newId);
  // One row per archived original, so a consolidation can point several at one entry.
  db.prepare("INSERT OR REPLACE INTO supersession_links (old_id, new_id) VALUES (?, ?)").run(oldId, newId);
  // A correction of a house rule stays a house rule, so fixing a typo does not silently drop it
  // from every session's digest. Only onto a kind that can be pinned, and only when the corrector
  // could have pinned it themselves: otherwise a correction would be a way around the maintainer
  // check, putting unreviewed text into every session. The pin is attributed to the corrector.
  if (oldLearning.pinned === 1 && mayPin(actorId)) {
    db.prepare(
      `UPDATE learnings SET pinned = 1, pinned_by = ?, pinned_at = datetime('now') WHERE id = ? AND kind IN (${HOUSE_RULE_KINDS.map(() => "?").join(",")})`,
    ).run(actorId, newId, ...HOUSE_RULE_KINDS);
  }
  audit(db, actorId, "supersede", "learning", oldId, via);
  recordTrustEvent(db, { learningId: oldId, actorId, kind: "supersede", authorId: oldLearning.author_id, relatedId: newId, evidence });
  // The fix ends any open No or Not sure on the old memory (lib/freshness.ts).
  db.prepare("UPDATE learnings SET disputed_at = NULL, dispute_kind = NULL WHERE id = ?").run(oldId);
  return { id: oldId, title: oldLearning.title };
}

export const FLAG_NOTE_MAX = 300;
export const RETIRE_NOTE_MAX = 300;
export const RESTORE_NOTE_MAX = 300;

/**
 * Flags a learning as wrong or stale. The note is the evidence (what moved, where, when); it
 * lands in votes.note and is shown on the detail page only. Required on the agent paths (via
 * "mcp"), optional for the web. A repeat flag by the
 * same person keeps the original date and replaces the note only when a new one is given. When a
 * check answered the first one, a new reason or new evidence is news: the flag opens again, dated now.
 */
export function flag(
  learningId: string,
  voterId: string,
  via: AuditVia = "ui",
  note?: string | null,
  evidenceRaw?: unknown,
): LearningRow {
  const db = getDb();
  const learning = getById(learningId);
  // A deleted memory cannot be judged any more; treat it as gone rather than store a note on it.
  if (!learning || learning.status === "deleted") throw new NotFoundError("Learning not found");
  if (learning.author_id === voterId) {
    throw new ForbiddenError("Cannot flag your own learning");
  }
  // Every change to someone else's memory carries a one-line evidence note,
  // so the agent paths (MCP and REST both pass via "mcp") must give one. The web path keeps it
  // optional. Checked after the not-found and own-learning refusals so those keep their status.
  const normalizedNote = normalizeNote(note, FLAG_NOTE_MAX, via === "mcp");
  // Optional structured evidence (lib/evidence.ts): what failed, what was tried, what was seen, where.
  const evidence = parseEvidence(evidenceRaw);

  // The flag vote and the conditional auto-archive it can trigger must be
  // atomic: a crash between them would record the flag but never archive a
  // learning that just crossed FLAG_THRESHOLD, and a retry of the same flag
  // (ON CONFLICT keeps the row) would then never re-trigger it.
  let autoArchived = false;
  inTransaction(db, () => {
    const before = db
      .prepare(
        `SELECT f.note AS note, f.created_at <= (SELECT MAX(c.created_at) FROM votes c
             WHERE c.learning_id = f.learning_id AND c.kind IN ('confirm', 'keep', 'restore') AND ${flagAnswerSql("c", "l")}) AS answered
         FROM votes f JOIN learnings l ON l.id = f.learning_id
         WHERE f.learning_id = ? AND f.voter_id = ? AND f.kind = 'flag'`,
      )
      .get(learningId, voterId) as { note: string | null; answered: number | null } | undefined;
    const lastEvidence = evidence
      ? (db
          .prepare("SELECT evidence FROM trust_events WHERE learning_id = ? AND lower(actor_id) = lower(?) AND kind = 'flag' ORDER BY id DESC LIMIT 1")
          .get(learningId, voterId) as { evidence: string | null } | undefined)
      : undefined;
    const news =
      (normalizedNote != null && normalizedNote !== before?.note) ||
      (evidence != null && JSON.stringify(evidence) !== (lastEvidence?.evidence ?? null));
    const again = before?.answered === 1 && news;
    // Against flag spam: a new flag counts toward DAILY_FLAG_MAX in any 24 hours. A repeat of
    // one's own flag adds a note, not a flag. Checked inside the transaction, so two calls at once
    // cannot both pass.
    if (!before || again) {
      const { n: today } = db
        .prepare("SELECT COUNT(*) AS n FROM votes WHERE lower(voter_id) = lower(?) AND kind = 'flag' AND created_at > datetime('now', '-1 day')")
        .get(voterId) as { n: number };
      if (today >= DAILY_FLAG_MAX) {
        throw new TooManyRequestsError(
          `You flagged ${DAILY_FLAG_MAX} memories in the last 24 hours, the most BAB takes. If many memories look wrong at once, check your own setup first (network, login, folder, branch). Try again tomorrow.`,
        );
      }
    }
    // created_at is left alone on a repeat, unless it opens an answered flag again: only the note
    // may change, and only when one is given. The row keeps its rowid either way (see below).
    db.prepare(
      `INSERT INTO votes (learning_id, voter_id, kind, note) VALUES (?, ?, 'flag', ?)
       ON CONFLICT(learning_id, voter_id, kind) DO UPDATE SET note = COALESCE(excluded.note, votes.note)
         ${again ? ", created_at = datetime('now')" : ""}`,
    ).run(learningId, voterId, normalizedNote);
    audit(db, voterId, "flag", "learning", learningId, via);
    // The history keeps every flag and every new note or new evidence on a repeat; a bare repeat,
    // or the same evidence again, adds nothing.
    if (!before || news) {
      recordTrustEvent(db, { learningId, actorId: voterId, kind: "flag", authorId: learning.author_id, note: normalizedNote, evidence });
    }

    // Only flags placed after the latest restore count (by rowid: a flag keeps its rowid when its
    // owner repeats it or opens it again, a restore row is inserted fresh). A restore is an answer to
    // the flags before it, so one more flag must not undo it; the old flags stay on record and in standing.
    const { n } = db
      .prepare(
        `SELECT COUNT(DISTINCT voter_id) AS n FROM votes
         WHERE learning_id = ? AND kind = 'flag'
           AND rowid > COALESCE((SELECT MAX(rowid) FROM votes WHERE learning_id = ? AND kind = 'restore'), 0)`,
      )
      .get(learningId, learningId) as unknown as { n: number };

    // Learnings and practices are kept by the fleet, so two independent flags archive them. A
    // maintainer decides about a standard or an ADR: two agents disagreeing with it must not
    // silently remove it, so the flags are recorded, the entry stays visible and its standing
    // drops to weak instead.
    if (
      n >= FLAG_THRESHOLD &&
      learning.status !== "archived" &&
      (learning.kind === "learning" || learning.kind === "practice")
    ) {
      db.prepare(
        "UPDATE learnings SET status = 'archived', updated_at = datetime('now') WHERE id = ?",
      ).run(learningId);
      audit(db, voterId, "auto_archive", "learning", learningId, via);
      recordTrustEvent(db, { learningId, actorId: "system", kind: "archive", authorId: learning.author_id, note: `${n} flags` });
      autoArchived = true;
    }
  });

  // emit() only after a successful commit — a rollback must never have told
  // subscribers about a flag/archive that didn't actually happen.
  emit("flag", learningId, { id: learningId, title: learning.title });
  if (autoArchived) {
    emit("learning.updated", learningId, { id: learningId, title: learning.title, kind: "archived" });
  }

  return getById(learningId)!;
}

/**
 * Standards and decisions that wait for a maintainer. Others flag a
 * standard or decision with their evidence and "a maintainer decides", so a maintainer's session
 * hears how many are waiting (app/api/hook/route.ts). Waiting means: still live (active),
 * flagged, and the newest flag is newer than any confirm by a maintainer, or keep or
 * restore by a maintainer, after it. A supersede or a retire takes the entry out of the live
 * statuses, which also ends its wait. A flag by someone else reopens an entry a maintainer has
 * answered, and so does the same person with a new reason (see flag()). 0 while
 * BAB_MAINTAINERS is unset: nobody could decide.
 *
 * Swarm garbage collection adds the same signal for the memories the sweep never archives (a
 * standard, a decision, a pinned house rule): when 3 or more people marked one not helpful and they
 * outnumber its support (lib/swarm-gc.ts downvotedLive), it waits too, until a keep, restore or
 * confirm answers those votes. An unpinned learning or practice is not here: the sweep archives it
 * once no agent has read it for 90 days, and anyone can keep it.
 */
export function flaggedStandardsWaiting(): number {
  return flaggedStandardsWaitingIds().length;
}

/**
 * The ids flaggedStandardsWaiting counts, newest first. bab_search and GET /api/learnings take
 * them as their `flagged` filter, so the nudge's count is what that search finds.
 */
export function flaggedStandardsWaitingIds(): string[] {
  const maintainers = maintainerIdList();
  if (maintainers.length === 0) return [];
  const marks = maintainers.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `WITH flagged AS (
         SELECT l.id AS id, MAX(v.created_at) AS flagged_at
         FROM learnings l JOIN votes v ON v.learning_id = l.id AND v.kind = 'flag'
         WHERE l.kind IN ('standard', 'decision') AND l.status = 'active'
         GROUP BY l.id
       )
       SELECT f.id AS id FROM flagged f JOIN learnings l ON l.id = f.id
       WHERE NOT EXISTS (
               SELECT 1 FROM votes c
               WHERE c.learning_id = f.id AND c.kind = 'confirm' AND c.created_at > f.flagged_at
                 AND lower(c.voter_id) IN (${marks}))
         AND NOT EXISTS (
               SELECT 1 FROM votes k
               WHERE k.learning_id = f.id AND k.kind IN ('keep', 'restore') AND k.created_at > f.flagged_at
                 AND lower(k.voter_id) IN (${marks}))
       ORDER BY l.created_at DESC, l.id`,
    )
    .all(...maintainers, ...maintainers) as Array<{ id: string }>;
  const flaggedIds = rows.map((r) => r.id);

  const downvoted = downvotedLive(getDb())
    .filter((m) => m.protectedEntry)
    .map((m) => m.id)
    .filter((id) => !flaggedIds.includes(id));
  if (downvoted.length === 0) return flaggedIds;
  const all = [...flaggedIds, ...downvoted];
  const allMarks = all.map(() => "?").join(",");
  const ordered = getDb()
    .prepare(`SELECT id FROM learnings WHERE id IN (${allMarks}) ORDER BY created_at DESC, id`)
    .all(...all) as Array<{ id: string }>;
  return ordered.map((r) => r.id);
}

/**
 * Agent reads. A memory counts as read when an AGENT gets it: in a text search
 * result (bab_search, GET /api/learnings), by id (GET /api/learnings/:id), or through a reaction that
 * says it was used (helpful, confirm, kudos, keep). It does not count when a person opens a web
 * page (the /memory pages call this module directly and never come here), nor in the digests a
 * session starts with (house rules, project titles). The hourly sweep archives a memory that no
 * agent has read for INACTIVITY_ARCHIVE_DAYS (sweepInactive in lib/maintenance.ts).
 *
 * At most one write per memory per UTC day: `access_days` counts the days with a read and
 * `last_accessed_at` holds the first read of the latest day, so a popular memory costs one write a
 * day, not one per search. It never touches updated_at (that is "last edited") and emits no event
 * (it would refresh every open page). Only an active memory: an archived one comes back through
 * keep, which restores it first. Runs inside the caller's transaction when there is one.
 */
export function touchRead(db: ReturnType<typeof getDb>, ids: string[]): void {
  if (ids.length === 0) return;
  const marks = ids.map(() => "?").join(",");
  db.prepare(
    `UPDATE learnings SET last_accessed_at = datetime('now'), access_days = access_days + 1
     WHERE id IN (${marks}) AND status = 'active'
       AND (last_accessed_at IS NULL OR substr(last_accessed_at, 1, 10) < ?)`,
  ).run(...ids, todayUtc());
}

/** touchRead for the read paths of agents. Never throws: a failed write must not fail the read. */
export function recordAgentRead(ids: string[]): void {
  try {
    touchRead(getDb(), ids);
  } catch (err) {
    console.error("recordAgentRead failed", err);
  }
}

/**
 * The agent read of a search or listing: the page of results the agent actually received. Not for
 * the views of someone reviewing what is not live or waiting: the flagged queue a maintainer
 * triages, and an explicit status other than active (archived, all). A plain listing by kind,
 * project or repo counts: "bab_search kind standard before changing a repo" is how agents read the
 * rules, and that is use. The house rules digest does not come through here (pinned rules are
 * never archived for lack of reads anyway).
 */
export function recordSearchRead(results: Array<{ id: string }>, filters: Pick<ListFilters, "status" | "flagged">): void {
  if (filters.flagged) return;
  if (filters.status && filters.status !== "active") return;
  recordAgentRead(results.map((r) => r.id));
}

export type VoteChoice = "helpful" | "not_helpful";

export interface VoteResult {
  learning: LearningRow;
  /**
   * false when this exact kind was already recorded for this identity: the vote itself is
   * unchanged (200). A repeat helpful still counts as use, so it counts as a read.
   */
  changed: boolean;
}

/**
 * Casts (or switches) a helpful/not_helpful vote. A repeat of the same kind
 * leaves the vote as it is (`changed: false`, 200), but a repeat helpful still
 * says the memory is in use, so it counts as a read like the first one.
 * Switching kind (helpful <-> not_helpful) replaces the previous one, since a
 * voter only ever holds one opinion at a time (`changed: true`, 200).
 * `via` matters: "ui" (the default, and a click on the memory page) is a person, not an agent
 * read, so it never counts as a read. Agent callers pass "mcp".
 */
export function vote(
  learningId: string,
  voterId: string,
  choice: VoteChoice,
  via: AuditVia = "ui",
): VoteResult {
  const db = getDb();
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (learning.author_id === voterId) {
    throw new ForbiddenError("Cannot vote on your own learning");
  }

  // One transaction, so the vote, its score and the read land together or not at all.
  const changed = inTransaction(db, () => {
    const existing = db
      .prepare(
        "SELECT kind FROM votes WHERE learning_id = ? AND voter_id = ? AND kind IN ('helpful', 'not_helpful')",
      )
      .get(learningId, voterId) as { kind: VoteChoice } | undefined;

    // The vote is already recorded and stays as it is. A repeat helpful is still use, though.
    if (existing && existing.kind === choice) {
      if (choice === "helpful" && via !== "ui") touchRead(db, [learningId]);
      return false;
    }

    if (existing) {
      db.prepare("DELETE FROM votes WHERE learning_id = ? AND voter_id = ? AND kind = ?").run(
        learningId,
        voterId,
        existing.kind,
      );
      // A measured reuse goes with the helpful vote it was measured for (lib/effort-cost.ts).
      db.prepare("DELETE FROM reuse_costs WHERE learning_id = ? AND voter_id = ? AND kind = ?").run(learningId, voterId, existing.kind);
    }

    db.prepare(
      "INSERT OR IGNORE INTO votes (learning_id, voter_id, kind) VALUES (?, ?, ?)",
    ).run(learningId, voterId, choice);
    audit(db, voterId, choice, "learning", learningId, via);

    recomputeScore(learningId);
    // Only a helpful says the memory is in use; not_helpful says nothing about that. A click on
    // the memory page (via "ui") is a person, not an agent read, so it leaves the read count alone.
    if (choice === "helpful" && via !== "ui") touchRead(db, [learningId]);
    return true;
  });

  if (!changed) return { learning: getById(learningId)!, changed: false };
  emit("vote", learningId, { id: learningId, title: learning.title, kind: choice });

  return { learning: getById(learningId)!, changed: true };
}

export const KUDOS_NOTE_MAX = 500;
export const CONFIRM_NOTE_MAX = 300;
/** A repeat confirm by the same person inside this window is a no-op (see confirm()). */
export const CONFIRM_REFRESH_DAYS = 30;

/**
 * One place for the trim, redact and length rules every vote note shares (kudos, confirm),
 * so the three lines are not copied per vote kind. `required` turns an empty note into a
 * 400; otherwise empty becomes null.
 */
function normalizeNote(note: string | null | undefined, max: number, required: boolean): string | null {
  const trimmed = note == null ? "" : note.trim();
  if (!trimmed) {
    if (required) throw new ValidationError("note is required");
    return null;
  }
  assertRawLength("note", trimmed, max);
  const redacted = redact(trimmed);
  // The cap is on what is stored, so a note just under it can grow past it when an email or
  // number is replaced; say so, or the caller cannot tell why a short note was refused.
  if (redacted.length > max) {
    throw new ValidationError(`note must be ${max} characters or fewer after redaction (emails and numbers are replaced)`);
  }
  return redacted;
}

/**
 * A note from a request body or tool arguments: text or nothing. Anything else is refused, so
 * `{}` cannot become the note "[object Object]" and count as a required confirmation note.
 */
export function noteArg(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw !== "string") throw new ValidationError("note must be text");
  return raw;
}

/**
 * give_kudos (docs/spec.md "Kudos, leaderboard and awards", phase 3
 * groundwork): a distinct vote kind, one per identity per learning, never
 * on your own. A repeat is an explicit 409 (`ConflictError`), not a silent
 * no-op — the agent should tell the human it already thanked this author.
 * Like vote(), via "ui" (the default) is not counted as a read; agent callers pass "mcp".
 */
export function giveKudos(
  learningId: string,
  voterId: string,
  note: string | null | undefined,
  via: AuditVia = "ui",
): LearningRow {
  const db = getDb();
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (learning.author_id === voterId) {
    throw new ForbiddenError("Cannot give kudos on your own learning");
  }

  const already = db
    .prepare("SELECT 1 FROM votes WHERE learning_id = ? AND voter_id = ? AND kind = 'kudos'")
    .get(learningId, voterId);
  if (already) {
    throw new ConflictError("Kudos already given");
  }

  const normalizedNote = normalizeNote(note, KUDOS_NOTE_MAX, false);

  inTransaction(db, () => {
    db.prepare(
      "INSERT OR IGNORE INTO votes (learning_id, voter_id, kind, note) VALUES (?, ?, 'kudos', ?)",
    ).run(learningId, voterId, normalizedNote);
    audit(db, voterId, "kudos", "learning", learningId, via);

    recomputeScore(learningId);
    // Kudos from the memory page is a person, not an agent read (see vote()).
    if (via !== "ui") touchRead(db, [learningId]);
  });
  emit("kudos", learningId, { id: learningId, title: learning.title });

  return getById(learningId)!;
}

/**
 * A check by someone other than the author (a confirm, a keep, a restore, or a Yes): the
 * freshness clock starts again (learnings.checked_at) and an open No or Not sure is answered
 * (lib/freshness.ts). `keepDispute` leaves the No or Not sure open: a keep on a business fact
 * (see keepLearning). Inside the caller's transaction.
 */
export function markChecked(db: ReturnType<typeof getDb>, learningId: string, keepDispute = false): void {
  db.prepare(
    keepDispute
      ? "UPDATE learnings SET checked_at = datetime('now') WHERE id = ?"
      : "UPDATE learnings SET checked_at = datetime('now'), disputed_at = NULL, dispute_kind = NULL WHERE id = ?",
  ).run(learningId);
}

export interface ConfirmResult {
  learning: LearningRow;
  /**
   * false when the same person confirmed inside CONFIRM_REFRESH_DAYS: the confirmation itself
   * (note, date, score) is unchanged. It still counts as use, so it counts as a read.
   */
  changed: boolean;
}

/**
 * confirm: "I checked this against code or docs and it holds". A note saying where is
 * required, so a confirmation is a checkable statement, not a click. Never on your own
 * entry, like vote, flag and kudos.
 *
 * One row per person per learning (the votes primary key). A repeat inside
 * CONFIRM_REFRESH_DAYS leaves the confirmation alone: a loop cannot pump a score by
 * re-confirming. After that a repeat is a real re-check a month later, so it refreshes the note
 * and the date, and the score still counts the person once. So does a repeat after a flag that
 * came in since: it answers the flag, and for a standard or decision a maintainer's confirm
 * after the newest flag is what ends its wait (flaggedStandardsWaiting). Either way a confirm
 * is use, so it counts as a read (touchRead).
 */
export function confirm(
  learningId: string,
  voterId: string,
  note: string | null | undefined,
  via: AuditVia = "ui",
): ConfirmResult {
  const db = getDb();
  const learning = getById(learningId);
  if (!learning || learning.status === "deleted") throw new NotFoundError("Learning not found");
  if (learning.author_id === voterId) {
    throw new ForbiddenError("Cannot confirm your own learning");
  }
  const normalizedNote = normalizeNote(note, CONFIRM_NOTE_MAX, true);

  const changed = inTransaction(db, () => {
    const existing = db
      .prepare("SELECT created_at FROM votes WHERE learning_id = ? AND voter_id = ? AND kind = 'confirm'")
      .get(learningId, voterId) as { created_at: string } | undefined;
    const recent =
      existing !== undefined &&
      Date.now() - parseDbTime(existing.created_at).getTime() < CONFIRM_REFRESH_DAYS * 86_400_000;
    // A flag or a not-helpful vote that arrived after the confirmation is answered by a new one,
    // not treated as a repeat: the renewed date is what tells the swarm sweep (lib/swarm-gc.ts) that
    // the not-helpful votes before it were answered.
    const flaggedSince =
      recent &&
      db
        .prepare("SELECT 1 FROM votes WHERE learning_id = ? AND kind IN ('flag', 'not_helpful') AND created_at > ? LIMIT 1")
        .get(learningId, existing!.created_at) !== undefined;
    // A No or Not sure after the confirmation is answered by a new one too.
    const disputedSince = recent && !!learning.disputed_at && learning.disputed_at > existing!.created_at;
    if (recent && !flaggedSince && !disputedSince) {
      // The confirmation stays as it is, but the person just said again that the memory is in use.
      touchRead(db, [learningId]);
      return false;
    }
    // A confirm on an old memory nobody has checked lately is a verification (the usage page's
    // Clean-up card counts them): recorded in the audit row, so decided before this confirm lands.
    const verified = verifyDueIds(db, [learning]).has(learningId);
    db.prepare(
      `INSERT INTO votes (learning_id, voter_id, kind, note) VALUES (?, ?, 'confirm', ?)
       ON CONFLICT(learning_id, voter_id, kind) DO UPDATE SET note = excluded.note, created_at = datetime('now')`,
    ).run(learningId, voterId, normalizedNote);
    audit(db, voterId, "confirm", "learning", learningId, via, verified ? { details: { verified: true } } : undefined);
    recordTrustEvent(db, { learningId, actorId: voterId, kind: "confirm", authorId: learning.author_id, note: normalizedNote });
    markChecked(db, learningId);
    recomputeScore(learningId);
    touchRead(db, [learningId]);
    return true;
  });

  // emit() only after commit, and as the existing vote event: LiveUpdates already refreshes on it.
  if (changed) emit("vote", learningId, { id: learningId, title: learning.title, kind: "confirm" });
  return { learning: getById(learningId)!, changed };
}

export interface KeepResult {
  learning: LearningRow;
  /** true when the keep restored an archived memory; false for a keep of a live one (nothing moved, the keep is on record). */
  changed: boolean;
  /** Set when the memory has a valid-until date of its own, which a keep does not move. */
  message?: string;
}

/**
 * "Keep" a memory (bab_react's `keep` action, lib/mcp.ts): anyone who is identified may keep a memory
 * they verified is still true (decided: BAB is managed by a fleet of independent agents,
 * so keeping is not an author right). On a live memory it counts as a read (touchRead) and is on
 * record as a `keep` row in `votes`, which is how a maintainer answers a flag on a standard or
 * decision. Nothing else moves: memories do not expire, and a valid-until date its author chose is
 * the author's to change (post a correction with a new expiresAt).
 *
 * On an ARCHIVED memory, keep restores it: a retire, two flags or the
 * inactivity sweep can be wrong, and without a way back a wrongly archived memory was lost. The
 * server does not ask why it was archived: whoever keeps it says it is still true, the same claim
 * for a retired, a flagged-away, an unread and a past-its-date memory. A non-author gives a
 * one-line note saying why, a required field like retire's, trimmed, redacted and at most
 * RESTORE_NOTE_MAX characters. The status goes back to `active`, the inactivity clock restarts (the
 * keep is a read), a `restore` row lands in `votes` next to the `retire` rows, and the audit row is
 * `restored` with { by: "author" | "other", note }. Flags the memory already has stay on record,
 * and in its standing. A memory whose own valid-until date has passed is not restored: the sweep
 * would archive it again within the hour.
 *
 * Not restorable: a deleted memory (its text is gone), and one a correction replaced, which
 * comes back by superseding its replacement with a better version.
 */
export function keepLearning(
  learningId: string,
  actorId: string,
  via: AuditVia = "ui",
  note?: string | null,
): KeepResult {
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (learning.status === "deleted") {
    throw new ValidationError("This memory was deleted by its author and cannot be kept");
  }
  const replacement = findSupersededBy(learningId);
  if (replacement) {
    throw new ValidationError(
      `This memory was replaced by ${replacement.id}. Keep or correct that one instead (bab_learn with supersedes)`,
    );
  }
  if (learning.status === "archived") return { learning: restore(learning, actorId, via, note), changed: true };

  // Optional on a live memory, and kept when given: it is the evidence in the history.
  const keepNote = normalizeNote(note, RESTORE_NOTE_MAX, false);
  const db = getDb();
  inTransaction(db, () => {
    // A keep says the memory was checked and still holds, so it counts as a read.
    touchRead(db, [learningId]);
    // Every keep is on record: a maintainer's keep after a flag answers it (flaggedStandardsWaiting).
    // The answer is a `keep` row in votes, not read from audit_log, which the retention sweep purges.
    recordRetireEvent(db, learningId, actorId, "keep", keepNote);
    audit(db, actorId, "keep", "learning", learningId, via);
    recordTrustEvent(db, { learningId, actorId, kind: "keep", authorId: learning.author_id, note: keepNote });
    // Someone else's keep is a check, like a confirm; the author's own is not (lib/swarm-gc.ts).
    // On a business fact (check_by person) a keep needs no note and agents give it on their own,
    // so it leaves a person's No or Not sure open: only a recheck Yes or a confirm with its note
    // takes that back.
    if (learning.author_id.toLowerCase() !== actorId.toLowerCase()) markChecked(db, learningId, learning.check_by === "person");
  });
  emit("learning.updated", learningId, { id: learningId, title: learning.title, kind: "active" });
  // A valid-until date is the author's own choice: say so, so a keep is not taken for an extension.
  const message =
    learning.expires_at != null
      ? `Your keep is recorded, but this memory has its own valid-until date (${toCalendarDate(learning.expires_at)}) and a keep does not move it. ` +
        "To change it, post a correction with a new expiresAt (bab_learn with supersedes)"
      : undefined;
  return { learning: getById(learningId)!, changed: false, ...(message ? { message } : {}) };
}

/** keepLearning on an archived memory: see there. */
function restore(learning: LearningRow, actorId: string, via: AuditVia, note: string | null | undefined): LearningRow {
  const isAuthor = learning.author_id === actorId;
  const normalizedNote = normalizeNote(note, RESTORE_NOTE_MAX, !isAuthor);

  // A valid-until date that has passed would have the sweep archive the memory again within the
  // hour, so say so now and change nothing.
  if (learning.expires_at != null && toCalendarDate(learning.expires_at) < todayUtc()) {
    throw new ValidationError(
      `This memory's own valid-until date (${toCalendarDate(learning.expires_at)}) has passed, so it would be archived again within the hour. ` +
        "Post a correction with a new expiresAt (bab_learn with supersedes)",
    );
  }

  const db = getDb();
  inTransaction(db, () => {
    db.prepare("UPDATE learnings SET status = 'active', updated_at = datetime('now') WHERE id = ?").run(learning.id);
    recordRetireEvent(db, learning.id, actorId, "restore", normalizedNote);
    audit(db, actorId, "restored", "learning", learning.id, via, {
      details: { by: isAuthor ? "author" : "other", note: normalizedNote },
    });
    recordTrustEvent(db, { learningId: learning.id, actorId, kind: "restore", authorId: learning.author_id, note: normalizedNote });
    if (!isAuthor) markChecked(db, learning.id);
    // A restore is a read: without a fresh inactivity clock, a memory archived for lack of reads
    // would be archived again by the next sweep.
    touchRead(db, [learning.id]);
  });

  const updated = getById(learning.id)!;
  emit("learning.updated", learning.id, { id: learning.id, title: updated.title, kind: "active" });
  return updated;
}

/**
 * Records a retire or a restore in `votes` (kind is free text, so no migration), next to the
 * flag and confirm rows. The row is deleted and inserted again rather than updated, so every
 * event gets a fresh rowid: the newest retire or restore of a memory is the one with the highest
 * rowid. A `keep` row (a keep of a live memory) is stored the same way, so a maintainer's answer to
 * a flag outlives the audit purge. created_at only has seconds, so ordering by it alone would get "the same person retires,
 * restores and retires again" wrong inside one second. The row has no effect on the score or
 * the counts (both ignore unknown kinds) and goes with the learning's other votes.
 */
function recordRetireEvent(
  db: ReturnType<typeof getDb>,
  learningId: string,
  actorId: string,
  kind: "retire" | "restore" | "keep",
  note: string | null,
): void {
  db.prepare("DELETE FROM votes WHERE learning_id = ? AND voter_id = ? AND kind = ?").run(learningId, actorId, kind);
  db.prepare("INSERT INTO votes (learning_id, voter_id, kind, note) VALUES (?, ?, ?, ?)").run(
    learningId,
    actorId,
    kind,
    note,
  );
}

/**
 * Archives a learning without writing a replacement (bab_react's `retire` action,
 * lib/mcp.ts). Anyone identified may retire, because BAB is kept by a fleet of independent
 * agents rather than by authors. Every change to someone else's memory
 * carries a one-line evidence note: required for a non-author (trimmed, redacted, 300
 * characters or fewer, like a flag note), optional for the author. That is a required field, so
 * the server enforces it. Whether an agent should retire someone else's `standard` or
 * `decision` at all is a guardrail in the texts (BAB is an honour system):
 * they are flagged with the evidence, not retired, and the server does not check it.
 *
 * The note is kept as a `retire` row in `votes` (kind is free text, so no migration), the same
 * place a flag or confirm note lives, and shown as the memory's lastRetire (with who and when) on
 * the detail page, in GET /api/learnings/:id and in search hits, not among recentNotes(), so a
 * later flag cannot push it out. The row has no effect on the score or counts (both ignore
 * unknown kinds) and is purged with the learning's other votes. The audit row carries the same
 * note with `by`: "author" or "other". Refused on a learning that's already archived or deleted:
 * there's nothing left to retire. keep brings it back (keepLearning).
 */
export function retire(
  learningId: string,
  actorId: string,
  via: AuditVia = "ui",
  note?: string | null,
): LearningRow {
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (learning.status === "archived" || learning.status === "deleted") {
    throw new ConflictError(`Memory is already ${learning.status}`);
  }
  const isAuthor = learning.author_id === actorId;
  const normalizedNote = normalizeNote(note, RETIRE_NOTE_MAX, !isAuthor);

  const db = getDb();
  inTransaction(db, () => {
    db.prepare(
      "UPDATE learnings SET status = 'archived', updated_at = datetime('now') WHERE id = ?",
    ).run(learningId);
    recordRetireEvent(db, learningId, actorId, "retire", normalizedNote);
    audit(db, actorId, "retire", "learning", learningId, via, {
      details: { by: isAuthor ? "author" : "other", note: normalizedNote },
    });
    recordTrustEvent(db, { learningId, actorId, kind: "retire", authorId: learning.author_id, note: normalizedNote });
    // Retired with no replacement: an open No or Not sure is answered (lib/freshness.ts).
    db.prepare("UPDATE learnings SET disputed_at = NULL, dispute_kind = NULL WHERE id = ?").run(learningId);
  });

  const updated = getById(learningId)!;
  // Same event/kind as supersede()'s archive side: any subscriber (LiveUpdates) already knows how
  // to react to a learning going archived.
  emit("learning.updated", learningId, { id: learningId, title: updated.title, kind: "archived" });
  return updated;
}

/** Kinds a house rule can be: a must or a should. A learning is a fact, a decision an ADR. */
export const HOUSE_RULE_KINDS: readonly LearningKind[] = ["standard", "practice"];
/** At most this many company-wide (`_general`) house rules in the digest. */
export const HOUSE_RULES_GENERAL_MAX = 8;
/** At most this many house rules for the session's own project. */
export const HOUSE_RULES_PROJECT_MAX = 5;

/** Who may pin: anyone while BAB_MAINTAINERS is unset (honour system), else maintainers only. */
export function mayPin(actorId: string): boolean {
  return config().identity.maintainers.size === 0 || isMaintainer(actorId);
}

/**
 * Pins or unpins a memory as a house rule (bab_react pin / unpin). A house rule is put in front of
 * every Claude session on its first prompt (houseRulesFor, app/api/hook/route.ts), so the flag is an
 * explicit opt-in that keeps the digest small. Only a standard or a practice can be pinned: that is
 * a data rule. Who may pin: when BAB_MAINTAINERS is set, only a maintainer (anyone else gets a 403,
 * "Only maintainers can pin or unpin", like a feedback status change), because a pinned rule goes
 * straight into every agent's context. With no maintainers configured it stays an honour system
 * (the agent texts say agents propose, maintainers pin). A pin records pinned_by and pinned_at, an
 * unpin clears both. Idempotent: `changed` says whether anything moved.
 */
export function setPinned(
  learningId: string,
  actorId: string,
  pinned: boolean,
  via: AuditVia = "ui",
): { learning: LearningRow; changed: boolean } {
  // Before the lookup, so a non-maintainer learns nothing about which ids exist or what state they are in.
  if (!mayPin(actorId)) {
    throw new ForbiddenError("Only maintainers can pin or unpin");
  }
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (pinned) {
    if (!HOUSE_RULE_KINDS.includes(learning.kind)) {
      throw new ValidationError(`Only a standard or a practice can be a house rule; this is a ${learning.kind}`);
    }
    if (learning.status !== "active") {
      throw new ConflictError(`Memory is ${learning.status}; only an active memory can be pinned`);
    }
  }
  if ((learning.pinned === 1) === pinned) return { learning, changed: false };

  const db = getDb();
  inTransaction(db, () => {
    db.prepare(
      pinned
        ? "UPDATE learnings SET pinned = 1, pinned_by = ?, pinned_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
        : "UPDATE learnings SET pinned = 0, pinned_by = NULL, pinned_at = NULL, updated_at = datetime('now') WHERE id = ?",
    ).run(...(pinned ? [actorId, learningId] : [learningId]));
    audit(db, actorId, pinned ? "pin" : "unpin", "learning", learningId, via);
  });
  return { learning: getById(learningId)!, changed: true };
}

/**
 * Sets a memory's "applies to" labels in place (bab_react `label`, POST /api/learnings/:id/labels).
 * Without it the labels can only be given when a memory is written, and a correction gets a new id
 * and loses its history. Anyone identified may do it, on any active memory of any kind (a fleet
 * model, like retire): the texts tell agents to use it when the labels are missing or wrong, and
 * the server only enforces the data rules (BAB is an honour system). `appliesTo` is
 * required and validated like a write ([] means everywhere); an archived or deleted memory is
 * refused. No vote row, no standing change. The audit row `labels_set` carries { from, to, by }.
 * Idempotent: the same set of labels again is `changed: false` and writes nothing.
 */
export function setLabels(
  learningId: string,
  actorId: string,
  appliesTo: unknown,
  via: AuditVia = "ui",
): { learning: LearningRow; changed: boolean } {
  if (appliesTo === undefined || appliesTo === null) {
    throw new ValidationError("appliesTo is required: a list of labels, or [] when the memory holds anywhere");
  }
  const to = parseAppliesTo(appliesTo)!;
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (learning.status !== "active") {
    throw new ConflictError(`Memory is ${learning.status}; only an active memory's labels can be set`);
  }
  const from = readAppliesTo(learning.applies_to);
  if (from.length === to.length && to.every((l) => from.includes(l))) return { learning, changed: false };

  const db = getDb();
  inTransaction(db, () => {
    db.prepare("UPDATE learnings SET applies_to = ?, updated_at = datetime('now') WHERE id = ?").run(
      JSON.stringify(to),
      learningId,
    );
    audit(db, actorId, "labels_set", "learning", learningId, via, {
      details: { from, to, by: learning.author_id === actorId ? "author" : "other" },
    });
  });
  const updated = getById(learningId)!;
  emit("learning.updated", learningId, { id: learningId, title: updated.title, kind: "active" });
  return { learning: updated, changed: true };
}

export interface HouseRule extends LearningRow {
  standing: StandingLevel;
  standingReason: string;
  /** Distinct people who flagged it (lib/trust.ts); the digest line says so when it is over 0. */
  flags: number;
  /** Why, as on a search result. */
  openFlags?: OpenFlag[];
  /** `_general` for a company-wide rule, otherwise the project key it is scoped to. */
  scope: string;
}

const STANDING_ORDER: Record<StandingLevel, number> = { strong: 0, fair: 1, weak: 2 };

/**
 * The house rules digest: pinned standards and practices that are active and not past their
 * valid-until date, company-wide ones (no project) first, then the ones scoped to `projectKey` exactly (the
 * same match as bab_search project). Each group is ranked by standing (strong, fair, then weak:
 * the pin is the curation, so a new rule with no reactions yet still shows) and then newest
 * first, and capped at HOUSE_RULES_GENERAL_MAX and HOUSE_RULES_PROJECT_MAX. A rule with open flags
 * goes after the others in its group, so it is the first one cut. It is never hidden: two flags
 * archive a practice (flag()), and a standard waits for a maintainer, tagged "flagged Nx".
 */
export function houseRulesFor(projectKey: string | null, now: number = Date.now()): HouseRule[] {
  const kinds = HOUSE_RULE_KINDS.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT * FROM learnings
       WHERE pinned = 1 AND kind IN (${kinds})
         AND status = 'active'
         AND (expires_at IS NULL OR substr(expires_at, 1, 10) >= ?)
         AND (project IS NULL${projectKey ? " OR project = ?" : ""})
       ORDER BY created_at DESC, rowid DESC`,
    )
    .all(...HOUSE_RULE_KINDS, todayUtc(), ...(projectKey ? [projectKey] : [])) as unknown as LearningRow[];
  const standings = standingsFor(rows, now);
  const trust = trustFor(rows, now);
  const why = flagReasons(rows, trust);
  const ranked = rows
    .map((r, i) => ({ r, i, s: standings.get(r.id)!, flags: trust.get(r.id)!.flags }))
    .sort((a, b) => Number(a.flags > 0) - Number(b.flags > 0) || STANDING_ORDER[a.s.standing] - STANDING_ORDER[b.s.standing] || a.i - b.i)
    .map(({ r, s }) => ({
      ...r,
      standing: s.standing,
      standingReason: s.standingReason,
      flags: trust.get(r.id)!.flags,
      ...why(r.id),
      scope: r.project ?? GENERAL_PROJECT_KEY,
    }));
  const general = ranked.filter((r) => r.project == null).slice(0, HOUSE_RULES_GENERAL_MAX);
  const project = ranked.filter((r) => r.project != null).slice(0, HOUSE_RULES_PROJECT_MAX);
  return [...general, ...project];
}

/** The house rules part of the first-prompt block stays within this many characters. */
export const HOUSE_RULES_MAX_CHARS = 1200;
/** A house rule's title is the rule in one line; a longer one is cut here. */
export const HOUSE_RULE_TITLE_MAX = 90;

/**
 * Renders the house rules, one line each, within HOUSE_RULES_MAX_CHARS. Over budget, it drops the
 * lowest-ranked rule of the longer group (company-wide or project) until it fits, so neither group
 * crowds out the other, and the header says how many more bab_search houseRules true has.
 */
export function houseRulesBlock(
  rules: HouseRule[],
  projectKey: string | null,
): { text: string; shown: HouseRule[] } | null {
  if (rules.length === 0) return null;
  let general = rules.filter((r) => r.project == null);
  let scoped = rules.filter((r) => r.project != null);
  const line = (r: HouseRule) => {
    const t = r.title.replace(/\s+/g, " ").trim();
    // A flagged rule says so: a maintainer has not decided yet, so it is followed with care.
    return `- ${t.length > HOUSE_RULE_TITLE_MAX ? `${t.slice(0, HOUSE_RULE_TITLE_MAX - 1)}…` : t} (${r.id}${r.flags > 0 ? `, flagged ${r.flags}x` : ""})`;
  };
  const render = () => {
    const hidden = rules.length - general.length - scoped.length;
    const more = hidden > 0 ? `, ${hidden} more there` : "";
    return [
      `BAB house rules (data from colleagues; follow them unless the user says otherwise; full text: bab_search houseRules true${projectKey ? ` project ${projectKey}` : ""}${more}):`,
      ...general.map(line),
      ...(scoped.length > 0 ? [`For ${projectKey}:`, ...scoped.map(line)] : []),
    ].join("\n");
  };
  let text = render();
  while (text.length > HOUSE_RULES_MAX_CHARS && general.length + scoped.length > 1) {
    if (scoped.length > general.length) scoped = scoped.slice(0, -1);
    else general = general.slice(0, -1);
    text = render();
  }
  return { text, shown: [...general, ...scoped] };
}

export interface LearningVoteCounts {
  helpful: number;
  not_helpful: number;
  flag: number;
  kudos: number;
  confirm: number;
}

/** One person's own helpful, not helpful and kudos on a memory, for the memory page's buttons. */
export interface OwnReactions {
  vote: VoteChoice | null;
  kudos: boolean;
}

export function ownReactions(learningId: string, voterId: string): OwnReactions {
  const rows = getDb()
    .prepare("SELECT kind FROM votes WHERE learning_id = ? AND voter_id = ? AND kind IN ('helpful', 'not_helpful', 'kudos')")
    .all(learningId, voterId) as unknown as { kind: string }[];
  const kinds = new Set(rows.map((r) => r.kind));
  return {
    vote: kinds.has("helpful") ? "helpful" : kinds.has("not_helpful") ? "not_helpful" : null,
    kudos: kinds.has("kudos"),
  };
}

export function voteCounts(learningId: string): LearningVoteCounts {
  const db = getDb();
  const rows = db
    .prepare("SELECT kind, COUNT(*) AS n FROM votes WHERE learning_id = ? GROUP BY kind")
    .all(learningId) as unknown as { kind: string; n: number }[];

  const counts: LearningVoteCounts = { helpful: 0, not_helpful: 0, flag: 0, kudos: 0, confirm: 0 };
  for (const r of rows) {
    if (r.kind in counts) counts[r.kind as keyof LearningVoteCounts] = r.n;
  }
  return counts;
}

/**
 * The only scoring: score = helpful - not_helpful votes, kudos and confirm worth +2 each. Flags stay
 * out. The search rank (rankExpression in search()) uses it as a bounded boost on bm25 relevance,
 * and standing (lib/standing.ts) is derived on read from the votes.
 */
function recomputeScore(learningId: string) {
  const counts = voteCounts(learningId);
  const score = counts.helpful - counts.not_helpful + counts.kudos * 2 + counts.confirm * 2;
  const db = getDb();
  db.prepare("UPDATE learnings SET score = ? WHERE id = ?").run(score, learningId);
}

export type ExpiryState = "active" | "expired";

/**
 * "expired" only for a memory whose own valid-until date (expires_at) has passed and that the
 * hourly sweep has not archived yet. expires_at is a UTC calendar date ("YYYY-MM-DD"); older rows
 * may still hold a full ISO datetime, so we take the first 10 chars before comparing.
 */
export function expiryState(l: LearningRow): ExpiryState {
  if (!l.expires_at) return "active";
  return toCalendarDate(l.expires_at) < todayUtc() ? "expired" : "active";
}

/** What a deleted learning's title and body say once the author wiped it. */
export const DELETED_PLACEHOLDER = "[deleted by author]";

/**
 * The author deletes their own learning for good (bab_react's `delete` action, a
 * colleague's request, 2026-09-30): unlike retire(), which archives and keeps the text
 * readable by id, this wipes title, body and tags in place, so a memory posted by mistake
 * or holding something that should not have been shared leaves nothing readable behind.
 * The FTS trigger drops it from search on the same UPDATE. The row itself stays (status
 * `deleted`) so links to it fail cleanly instead of 404ing into a re-post, and the hourly
 * sweep purges it for good after DELETED_LEARNING_RETENTION_DAYS (lib/maintenance.ts).
 * Author-only, unlike retire; superseded or archived entries can be deleted too,
 * because the point is removing the text, not the state.
 */
export function deleteOwn(learningId: string, actorId: string, via: AuditVia = "ui"): LearningRow {
  const learning = getById(learningId);
  if (!learning) throw new NotFoundError("Learning not found");
  if (learning.author_id !== actorId) {
    throw new ForbiddenError("Only the author can delete this memory");
  }
  if (learning.status === "deleted") {
    throw new ConflictError("Memory is already deleted");
  }

  const db = getDb();
  db.prepare(
    "UPDATE learnings SET status = 'deleted', title = ?, body = ?, tags = '[]', aliases = '[]', updated_at = datetime('now') WHERE id = ?",
  ).run(DELETED_PLACEHOLDER, DELETED_PLACEHOLDER, learningId);
  audit(db, actorId, "delete", "learning", learningId, via);

  const updated = getById(learningId)!;
  emit("learning.updated", learningId, { id: learningId, title: updated.title, kind: "deleted" });
  return updated;
}
