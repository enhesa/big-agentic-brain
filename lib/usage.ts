import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { parseDbTime } from "./dates";
import { flaggedStandardsWaitingIds, INACTIVITY_CLOCK_START, LEARNING_KINDS, standingsFor } from "./learnings";
import { serveStats, type ServeStats } from "./checks";
import { generalProjectCount, topProjects } from "./stats";
import { teamTags } from "./teams";
import { startsWithToolTag } from "./prompt-text";
import type { StandingLevel } from "./standing";

/**
 * The numbers behind /usage (docs/spec.md "Usage page"). Weekly numbers cover the last 12 months,
 * USAGE_WEEKS ISO weeks (Monday to Sunday, UTC), from audit_log; "what's in BAB" counts the live memories
 * (status active) in learnings. Every audit query is bounded by `at >=` the first
 * Monday (or the last 30 days) and runs on idx_audit_action_at, idx_audit_path_at or idx_audit_at;
 * every learnings query is bounded by status, created_at or last_accessed_at.
 * The standing mix reads at most STANDING_SAMPLE_MAX memories.
 *
 * Everyone can open the page, so the page reads cachedUsageReport(): one computed report shared
 * for USAGE_CACHE_MS. The report holds the maintainer-only rows too; the page decides what to show.
 * Closed weeks of audit_log do not change, so their numbers are read once a week and kept
 * (usageReportIncremental); a report reads only the current week from the audit log. Every audit
 * query takes a range [from, to) that starts on a Monday, and the parts of adjacent ranges add up.
 *
 * Some numbers start when they started being recorded (USAGE_COLLECTING_SINCE): Stop nudges,
 * identify refusals, the `cx` session detail and the model behind a memory.
 */

/** The window of every windowed number on the page: 52 ISO weeks, about 12 months (audit rows are kept 365 days by default). */
export const USAGE_WEEKS = 52;
/** A Stop nudge counts as followed when the same person calls bab_learn within this many minutes. */
export const NUDGE_FOLLOW_MINUTES = 10;
/** More bab_identify calls than this from one device or connection on one day is a loop. */
export const IDENTIFY_LOOP_THRESHOLD = 3;
/**
 * The day the Stop-nudge and identify-refused audit rows, the `cx` detail and learnings.model
 * started. Before it those numbers read 0 because nothing recorded them.
 */
export const USAGE_COLLECTING_SINCE = "2026-10-06";
/** The day search audit rows started to carry their result count (details.results) and redacted query (details.q). */
export const SEARCH_RESULTS_SINCE = "2026-10-27";
/**
 * The day search audit rows started to say whether the answer was weak (details.weak 0 or 1): results,
 * but none held half the query's terms. Older rows lack it, so the "no good match" share starts here.
 */
export const SEARCH_WEAK_SINCE = "2026-11-27";
/** How many queries with no good match (nothing, or only weak matches) the maintainer list shows. */
export const ZERO_QUERIES_SHOWN = 8;
/** A memory younger than this has not had a fair chance to be used yet. */
export const UNUSED_MIN_AGE_DAYS = 14;
/**
 * The day the plugin started to measure agent effort (lib/effort-cost.ts): the discovery cost on a
 * save and the reuse cost on a helpful or kudos reaction. "Agent time saved" counts reuses from it.
 */
export const MEASURED_SAVINGS_SINCE = "2026-10-27";
/** "This month" on the page: the last 30 days. */
export const MONTH_DAYS = 30;

/** The page's window for everything that is not a weekly series: the same 12 months (52 weeks). */
export const WINDOW_DAYS = USAGE_WEEKS * 7;
/** A live memory no agent has read for this long is "quiet": three months from being archived (INACTIVITY_ARCHIVE_DAYS in lib/learnings.ts). */
export const QUIET_DAYS = 270;
/** How long one computed report is served to everyone. */
export const USAGE_CACHE_MS = 5 * 60_000;
/** The standing mix reads the newest this many live memories, so its vote queries stay bounded. */
export const STANDING_SAMPLE_MAX = 5000;
/** The growth line keeps at most this many weeks; older ones fold into its starting value. */
export const GROWTH_WEEKS_MAX = 156;
/** Model names beyond this many fold into "other". */
export const MODELS_SHOWN = 6;
/** Projects on the Top projects card. */
export const PROJECTS_SHOWN = 10;

const LEARN_PATH = "/mcp#tools/call:bab_learn";
/** A search is a bab_search call or a GET on the REST search (the documented curl fallback). */
const SEARCH_TOOL_PATH = "/mcp#tools/call:bab_search";
const SEARCH_API_PATH = "/api/learnings";
/** Reactions that say a memory helped: helpful, kudos and confirm (not not_helpful or flag). */
const HELPFUL_ACTIONS = "('helpful', 'kudos', 'confirm')";
/** Reactions that say a memory helped the agent that used it (a confirm only says it is still true). */
const USED_ACTIONS = "('helpful', 'kudos')";
/** A search "helped" when the same person marks a memory helpful within this many minutes after it. */
export const HELPED_WINDOW_MINUTES = 30;
/** Audit actor ids that are not a person. */
const NOT_PEOPLE = "('anonymous', 'system')";
const LIVE = "('active')";
const DAY_MS = 86_400_000;
/** The open upper bound of a range that runs up to now. */
const OPEN_END = "9999-12-31 23:59:59";

/** Monday of the week containing a UTC date, as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const back = (day.getUTCDay() + 6) % 7; // Monday = 0
  day.setUTCDate(day.getUTCDate() - back);
  return day.toISOString().slice(0, 10);
}

/** ISO 8601 week label ("2026-W41") for a Monday given as YYYY-MM-DD. */
export function isoWeekLabel(monday: string): string {
  const d = new Date(`${monday}T00:00:00Z`);
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() + 3); // the Thursday decides which ISO year the week is in
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const week = Math.round((d.getTime() - week1Monday.getTime()) / (7 * DAY_MS)) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** The last `count` Mondays, oldest first, ending with the current week. */
export function lastWeeks(now: Date, count = USAGE_WEEKS): string[] {
  const current = new Date(`${weekStart(now)}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(current);
    d.setUTCDate(current.getUTCDate() - 7 * (count - 1 - i));
    return d.toISOString().slice(0, 10);
  });
}

/** SQL for the Monday of the week a timestamp column falls in (matches weekStart). */
function weekSql(column: string): string {
  return `date(${column}, '-6 days', 'weekday 1')`;
}

/** A Date as SQLite's datetime text ("YYYY-MM-DD HH:MM:SS", UTC), the format audit_log.at uses. */
function sqlTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

function sqlDate(monday: string): string {
  return `${monday} 00:00:00`;
}

function num(v: number | bigint | null | undefined): number {
  return Number(v ?? 0);
}

export interface CaptureWeek {
  week: string;
  label: string;
  learnCalls: number;
  /** Distinct devices or connections that called bab_learn (rows written before `cx` existed do not count). */
  sessions: number;
  /** Distinct people (audit actors) that called bab_learn. */
  people: number;
  nudges: number;
  followed: number;
}

export interface IdentifyWeek {
  week: string;
  label: string;
  identifies: number;
  none: number;
  refused: number;
}

export interface IdentifyLoop {
  day: string;
  /** What the calls were grouped by: device, connection, or address (older rows). */
  by: "device" | "connection" | "address";
  who: string;
  calls: number;
}

export interface FlaggedItem {
  id: string;
  title: string;
  kind: string;
  authorId: string;
  flaggedAt: string;
  flaggers: number;
}

export interface QualityWeek {
  week: string;
  label: string;
  created: number;
  duplicateRejected: number;
}

export interface TeamWeek {
  week: string;
  label: string;
  /** Distinct authors per team tag among learnings created that week. */
  byTeam: Record<string, number>;
  /** Distinct authors with a learning that week that has no team tag. */
  noTeamTag: number;
}

/** The four headline counts, for one week or the whole window. */
export interface ActivityCounts {
  /** Memories stored (audit `create` on a learning). */
  saves: number;
  /** bab_search calls and GETs on /api/learnings. */
  searches: number;
  /** helpful, kudos and confirm reactions. */
  reactions: number;
  /**
   * Searches followed, within HELPED_WINDOW_MINUTES, by a helpful or kudos reaction from the same
   * person. Each reaction credits only the last search before it, so rephrasing the same question
   * does not count twice. A lower bound: agents do not always react.
   */
  helpedSearches: number;
  /**
   * The searches a reaction could credit: those by an identified person (not anonymous or system).
   * The base of "Searches with a helpful reaction". An anonymous bab_search row is a call BAB refused
   * (app/mcp/route.ts asks the caller to identify first), so it found nothing a reaction could credit.
   */
  identifiedSearches: number;
  /** Distinct people (audit actors, not anonymous or system) who used any BAB tool or page. */
  people: number;
}

export interface ActivityWeek extends ActivityCounts {
  week: string;
  label: string;
  /** People whose first activity in the window is this week (they sum to the window's distinct people). */
  newPeople: number;
}

export interface GrowthPoint {
  week: string;
  /** Live memories saved up to the end of this week. */
  total: number;
}

export interface Growth {
  /** One point per week from the week of the oldest live memory (at most GROWTH_WEEKS_MAX). */
  points: GrowthPoint[];
  /** Live memories now (status active). */
  live: number;
  /** Live memories saved in the last MONTH_DAYS days. */
  lastMonth: number;
}

export interface Count {
  key: string;
  n: number;
}

export interface Contents {
  byKind: Count[];
  /** Live memories per team tag; a memory with two team tags counts for both. */
  byTeam: Count[];
  noTeamTag: number;
  standing: Record<StandingLevel, number>;
  /** How many memories the standing mix read (at most STANDING_SAMPLE_MAX). */
  standingRead: number;
}

export interface HelpfulItem {
  id: string;
  title: string;
  kind: string;
  helpful: number;
  kudos: number;
  confirm: number;
  total: number;
}

export interface Upkeep {
  /** Live learnings and practices no agent has read for QUIET_DAYS or more: archived at INACTIVITY_ARCHIVE_DAYS unless read or kept. */
  quiet: number;
  /** In the last WINDOW_DAYS days: memories the sweep archived because no agent read them for a year. */
  archivedUnread: number;
  /** In the last WINDOW_DAYS days. */
  kept: number;
  restored: number;
  retired: number;
  /** Comments posted on memories in the last WINDOW_DAYS days, removed ones too (from the table: the audit log is kept 180 days). */
  comments: number;
}

/** One week of the Clean-up card (swarm garbage collection, docs/spec.md), from audit_log. */
/** Searches recorded with a result count (since SEARCH_RESULTS_SINCE) in the window, for the maintainers' "Searches with no good match" card. */
export interface SearchOutcomes {
  /** The first day with a recorded count in the window (YYYY-MM-DD), or null when there is none yet. */
  since: string | null;
  /** Searches with a recorded result count. */
  recorded: number;
  /** Of those, the ones that found nothing. */
  zero: number;
  /** The first day with a recorded weak flag in the window (YYYY-MM-DD, never before SEARCH_WEAK_SINCE), or null. */
  weakSince: string | null;
  /** Searches with a recorded weak flag. */
  weakRecorded: number;
  /** Of those, the ones whose answer was weak. */
  weak: number;
  /** Of those, the ones with no good match: nothing found, or only weak matches. */
  noGood: number;
  /**
   * The queries most people searched for that found nothing or only weak matches (lowercased,
   * redacted when stored): by people, then by times, then the latest first, at most
   * ZERO_QUERIES_SHOWN. People come first because one agent on a schedule can ask the same thing
   * hundreds of times. `kind` is what the latest search with that query got. Text a tool put in
   * front of a prompt is left out. Maintainers only: the page never shows these to anyone else.
   */
  noGoodQueries: Array<{ query: string; n: number; people: number; last: string; kind: NoGoodKind }>;
}

/** What a search with no good match got: no result at all, or only weak ones. */
export type NoGoodKind = "nothing" | "weak";

/** Live learnings and practices older than UNUSED_MIN_AGE_DAYS that nobody else has used. */
export interface Unused {
  /** No agent read (reads start at INACTIVITY_CLOCK_START) and no reaction from anyone but the author. */
  unused: number;
  /** Live, unpinned learnings and practices older than UNUSED_MIN_AGE_DAYS. */
  eligible: number;
}

export interface CleanupWeek {
  week: string;
  label: string;
  /** Archived by the sweep because no agent read them for a year (`auto-archive`, reason `inactive`). */
  inactive: number;
  /** Learnings and practices archived because colleagues marked them not helpful and no agent read them for 90 days (`downvote_archived`). */
  downvoted: number;
  /** Archived by two flags (`auto_archive`). */
  flagged: number;
  /** Retired by someone (`retire`). */
  retired: number;
  /** Brought back or kept (`restored`, `keep`). */
  kept: number;
  /** Confirms on old memories nobody had checked in 90 days (`confirm` with details.verified). */
  verified: number;
}

export interface MessageWeek {
  week: string;
  label: string;
  /** Messages agents sent for their people (`send` on a message). */
  messages: number;
  /** Distinct threads with a message that week. */
  conversations: number;
  /** Distinct people who sent one. */
  senders: number;
}

export interface ReminderWeek {
  week: string;
  label: string;
  /** `create` on a todo. */
  created: number;
  /** `complete`. */
  done: number;
  /** `snooze`. */
  snoozed: number;
  /** `abandon`. */
  dropped: number;
}

export interface UsageReport {
  weeks: string[];
  activity: ActivityWeek[];
  /** The hero tiles: saves, searches and reactions summed over the window; people are distinct, not a sum of weekly counts. */
  totals: ActivityCounts;
  growth: Growth;
  /** Memories saved in the window (by created_at) that are still live: the saved tile's "in BAB now". */
  savedStillLive: number;
  /**
   * Memories saved in the window that are no longer live: saves minus savedStillLive, both over the
   * same window, so the saved tile's two numbers always add up to its total. Never below 0.
   */
  savedNoLongerLive: number;
  contents: Contents;
  topHelpful: HelpfulItem[];
  topProjects: Array<{ project: string; n: number }>;
  /** Live memories with no project (the "General" bucket on /memory). */
  generalCount: number;
  /** Memories saved since USAGE_COLLECTING_SINCE by the model their author named; "" is not stated. */
  models: Count[];
  upkeep: Upkeep;
  /** Self-healing memory: how often agents got unchecked advice in the last 30 days, and how often people answer a check (lib/checks.ts). */
  freshness: ServeStats;
  unused: Unused;
  searchOutcomes: SearchOutcomes;
  measured: MeasuredSavings;
  capture: CaptureWeek[];
  identify: IdentifyWeek[];
  identifyLoops: IdentifyLoop[];
  refusalsByReason: Array<{ reason: string; n: number }>;
  quality: QualityWeek[];
  teams: TeamWeek[];
  cleanup: CleanupWeek[];
  messages: MessageWeek[];
  reminders: ReminderWeek[];
  flagged: FlaggedItem[];
  /** When the oldest audit row was written (SQL datetime), or null for an empty audit log. */
  dataSince: string | null;
  /** When this report was computed (ISO 8601, UTC). */
  generatedAt: string;
}

/* ------------------------------------------------------------------ activity */

/**
 * The audit-log side of the activity chart for `from` (inclusive) to `to` (exclusive), both on a
 * Monday so no week is split between two ranges. Four queries, each on an (action|path, at) or
 * (at) index range. `+entity` keeps the planner off idx_audit_entity, which is not bounded by time.
 * The parts of several ranges add up (activityFromParts): weekly counts per week, and the two
 * numbers that are not a sum (searches a reaction credited, a person's first week) as keyed rows.
 */
export interface ActivityPart {
  weeks: Map<string, { saves: number; searches: number; reactions: number; identifiedSearches: number; people: number }>;
  /** Search audit id to the week of that search, for every search a helpful or kudos reaction in the range credited. */
  helped: Map<number, string>;
  /** Each person's first activity in the range (SQL datetime). */
  firsts: Map<string, string>;
}

export function activityPart(from: string, to: string): ActivityPart {
  const db = getDb();
  const weeks: ActivityPart["weeks"] = new Map();
  const slot = (week: string) => {
    let c = weeks.get(week);
    if (!c) {
      c = { saves: 0, searches: 0, reactions: 0, identifiedSearches: 0, people: 0 };
      weeks.set(week, c);
    }
    return c;
  };
  const writes = db
    .prepare(
      `SELECT ${weekSql("at")} AS week,
              SUM(action = 'create') AS saves, SUM(action IN ${HELPFUL_ACTIONS}) AS reactions
       FROM audit_log
       WHERE action IN ('create', 'helpful', 'kudos', 'confirm') AND at >= ? AND at < ? AND +entity = 'learning'
       GROUP BY week`,
    )
    .all(from, to) as Array<{ week: string; saves: number; reactions: number }>;
  for (const r of writes) Object.assign(slot(r.week), { saves: num(r.saves), reactions: num(r.reactions) });
  const searches = db
    .prepare(
      `SELECT ${weekSql("at")} AS week, COUNT(*) AS n,
              SUM(CASE WHEN actor_id NOT IN ${NOT_PEOPLE} THEN 1 ELSE 0 END) AS identified
       FROM audit_log
       WHERE path IN (?, ?) AND at >= ? AND at < ? AND (path = ? OR action = 'GET')
       GROUP BY week`,
    )
    .all(SEARCH_TOOL_PATH, SEARCH_API_PATH, from, to, SEARCH_TOOL_PATH) as Array<{ week: string; n: number; identified: number }>;
  for (const r of searches) Object.assign(slot(r.week), { searches: num(r.n), identifiedSearches: num(r.identified) });
  // For each helpful or kudos reaction, the same person's last search before it (idx_audit_actor_at),
  // in the week of the search. Not a click on the memory page (via 'ui'): it follows no search in an
  // agent session, so it says nothing about whether a search helped. The search may lie before
  // `from` (a reaction just after Monday); the merge counts each search once.
  const helped = db
    .prepare(
      `SELECT DISTINCT s.id AS id, ${weekSql("s.at")} AS week
       FROM (SELECT (SELECT s.id FROM audit_log s
                     WHERE s.actor_id = h.actor_id AND s.at <= h.at AND s.at >= datetime(h.at, '-${HELPED_WINDOW_MINUTES} minutes')
                       AND s.path IN (?, ?) AND (s.path = ? OR s.action = 'GET')
                     ORDER BY s.at DESC, s.id DESC LIMIT 1) AS sid
             FROM audit_log h
             WHERE h.action IN ${USED_ACTIONS} AND h.at >= ? AND h.at < ? AND +h.entity = 'learning' AND h.via != 'ui' AND h.actor_id NOT IN ${NOT_PEOPLE}
            ) hits
       JOIN audit_log s ON s.id = hits.sid`,
    )
    .all(SEARCH_TOOL_PATH, SEARCH_API_PATH, SEARCH_TOOL_PATH, from, to) as Array<{ id: number; week: string }>;
  const helpedMap = new Map(helped.map((r) => [num(r.id), r.week]));
  const people = db
    .prepare(
      `SELECT ${weekSql("at")} AS week, COUNT(DISTINCT actor_id) AS n
       FROM audit_log WHERE at >= ? AND at < ? AND actor_id NOT IN ${NOT_PEOPLE}
       GROUP BY week`,
    )
    .all(from, to) as Array<{ week: string; n: number }>;
  for (const r of people) slot(r.week).people = num(r.n);
  const firsts = db
    .prepare(
      `SELECT actor_id AS actor, MIN(at) AS first_at FROM audit_log
       WHERE at >= ? AND at < ? AND actor_id NOT IN ${NOT_PEOPLE} GROUP BY actor_id`,
    )
    .all(from, to) as Array<{ actor: string; first_at: string }>;
  return { weeks, helped: helpedMap, firsts: new Map(firsts.map((r) => [r.actor, r.first_at])) };
}

/** The activity chart from the parts of adjacent ranges, oldest range first. */
export function activityFromParts(weeks: string[], parts: ActivityPart[]): ActivityWeek[] {
  const helped = new Map<number, string>();
  const firsts = new Map<string, string>();
  for (const p of parts) {
    for (const [id, week] of p.helped) helped.set(id, week);
    for (const [actor, at] of p.firsts) if (!firsts.has(actor) || at < firsts.get(actor)!) firsts.set(actor, at);
  }
  const helpedByWeek = new Map<string, number>();
  for (const week of helped.values()) helpedByWeek.set(week, (helpedByWeek.get(week) ?? 0) + 1);
  // Each person counts once, in the week of their first activity in the window: the weekly values
  // add up to the window's distinct people.
  const newByWeek = new Map<string, number>();
  for (const at of firsts.values()) {
    const week = weekStart(parseDbTime(at));
    newByWeek.set(week, (newByWeek.get(week) ?? 0) + 1);
  }
  return weeks.map((week) => {
    const w = parts.find((p) => p.weeks.has(week))?.weeks.get(week);
    return {
      week,
      label: isoWeekLabel(week),
      saves: w?.saves ?? 0,
      searches: w?.searches ?? 0,
      reactions: w?.reactions ?? 0,
      identifiedSearches: w?.identifiedSearches ?? 0,
      people: w?.people ?? 0,
      helpedSearches: helpedByWeek.get(week) ?? 0,
      newPeople: newByWeek.get(week) ?? 0,
    };
  });
}

export function activityByWeek(weeks: string[]): ActivityWeek[] {
  return activityFromParts(weeks, [activityPart(sqlDate(weeks[0]), OPEN_END)]);
}

/** The window's totals for the hero tiles: the weekly counts added up, and the distinct people (each counted once). */
export function activityTotals(activity: ActivityWeek[]): ActivityCounts {
  const sum = (key: "saves" | "searches" | "reactions" | "helpedSearches" | "identifiedSearches" | "newPeople") => activity.reduce((n, w) => n + w[key], 0);
  return {
    saves: sum("saves"),
    searches: sum("searches"),
    reactions: sum("reactions"),
    helpedSearches: sum("helpedSearches"),
    identifiedSearches: sum("identifiedSearches"),
    people: sum("newPeople"),
  };
}

/* ------------------------------------------------------------- what's in BAB */

/**
 * Live memories by the week they were saved, added up. There is no archive date to subtract, so
 * this is "memories still live, by the week they were saved": the last point is today's count.
 */
export function growth(now: Date): Growth {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT ${weekSql("created_at")} AS week, COUNT(*) AS n
       FROM learnings WHERE status IN ${LIVE} GROUP BY week ORDER BY week`,
    )
    .all() as Array<{ week: string | null; n: number }>;
  const byWeek = new Map<string, number>();
  for (const r of rows) if (r.week) byWeek.set(r.week, num(r.n));
  const live = [...byWeek.values()].reduce((a, b) => a + b, 0);
  const monthAgo = sqlTime(new Date(now.getTime() - MONTH_DAYS * DAY_MS));
  const lastMonth = num(
    (db.prepare(`SELECT COUNT(*) AS n FROM learnings WHERE status IN ${LIVE} AND created_at >= ?`).get(monthAgo) as {
      n: number;
    }).n,
  );
  if (byWeek.size === 0) return { points: [], live, lastMonth };

  const current = weekStart(now);
  const first = [...byWeek.keys()].sort()[0];
  const all: string[] = [];
  for (let d = new Date(`${first}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 7)) {
    const w = d.toISOString().slice(0, 10);
    if (w > current && all.length > 0) break;
    all.push(w);
    if (w >= current) break;
  }
  const shown = all.slice(-GROWTH_WEEKS_MAX);
  // Older weeks fold into the starting value; memories dated after this week (clock skew) into the last.
  let total = 0;
  for (const [w, n] of byWeek) if (w < shown[0]) total += n;
  const points = shown.map((week, i) => {
    total += byWeek.get(week) ?? 0;
    if (i === shown.length - 1) for (const [w, n] of byWeek) if (w > week) total += n;
    return { week, total };
  });
  return { points, live, lastMonth };
}

export function contents(): Contents {
  const db = getDb();
  const kindRows = db
    .prepare(`SELECT kind, COUNT(*) AS n FROM learnings WHERE status IN ${LIVE} GROUP BY kind`)
    .all() as Array<{ kind: string; n: number }>;
  const kinds = new Map(kindRows.map((r) => [r.kind, num(r.n)]));
  const byKind = [
    ...LEARNING_KINDS.map((k) => ({ key: k as string, n: kinds.get(k) ?? 0 })),
    ...kindRows.filter((r) => !(LEARNING_KINDS as readonly string[]).includes(r.kind)).map((r) => ({ key: r.kind, n: num(r.n) })),
  ];

  // tags is a JSON array of strings; an unreadable value counts as untagged instead of failing the page.
  const teams = teamTags();
  const teamList = teams.map(() => "?").join(", ");
  const safeTags = "json_each(CASE WHEN json_valid(l.tags) THEN l.tags ELSE '[]' END)";
  const teamRows = db
    .prepare(
      `SELECT lower(j.value) AS tag, COUNT(DISTINCT l.id) AS n
       FROM learnings l, ${safeTags} j
       WHERE l.status IN ${LIVE} AND j.type = 'text' AND lower(j.value) IN (${teamList})
       GROUP BY tag ORDER BY n DESC, tag`,
    )
    .all(...teams) as Array<{ tag: string; n: number }>;
  const noTeam = db
    .prepare(
      `SELECT COUNT(*) AS n FROM learnings l
       WHERE l.status IN ${LIVE}
         AND NOT EXISTS (SELECT 1 FROM ${safeTags} j WHERE j.type = 'text' AND lower(j.value) IN (${teamList}))`,
    )
    .get(...teams) as { n: number };

  const rows = db
    .prepare(
      `SELECT id, source, created_at, author_id FROM learnings
       WHERE status IN ${LIVE} ORDER BY created_at DESC LIMIT ?`,
    )
    .all(STANDING_SAMPLE_MAX) as Array<{ id: string; source: "native" | "confluence"; created_at: string; author_id: string }>;
  const standing: Record<StandingLevel, number> = { strong: 0, fair: 0, weak: 0 };
  // standingsFor puts every id in one IN (...): keep each call small.
  for (let i = 0; i < rows.length; i += 500) {
    for (const s of standingsFor(rows.slice(i, i + 500)).values()) standing[s.standing]++;
  }

  return {
    byKind,
    byTeam: teamRows.map((r) => ({ key: r.tag, n: num(r.n) })),
    noTeamTag: num(noTeam.n),
    standing,
    standingRead: rows.length,
  };
}

/** Helpful, kudos and confirm reactions per memory in one range, for topHelpful. */
export type HelpfulPart = Map<string, { helpful: number; kudos: number; confirm: number; total: number; last: string }>;

export function helpfulPart(from: string, to: string): HelpfulPart {
  const rows = getDb()
    .prepare(
      `SELECT entity_id AS id, SUM(action = 'helpful') AS helpful, SUM(action = 'kudos') AS kudos,
              SUM(action = 'confirm') AS confirm, COUNT(*) AS total, MAX(at) AS last
       FROM audit_log
       WHERE action IN ${HELPFUL_ACTIONS} AND at >= ? AND at < ? AND +entity = 'learning'
       GROUP BY entity_id`,
    )
    .all(from, to) as Array<{ id: string; helpful: number; kudos: number; confirm: number; total: number; last: string }>;
  return new Map(
    rows.map((r) => [String(r.id), { helpful: num(r.helpful), kudos: num(r.kudos), confirm: num(r.confirm), total: num(r.total), last: r.last }]),
  );
}

/** The top memories from the parts of adjacent ranges: counts added up, deleted memories left out. */
export function topHelpfulFromParts(parts: HelpfulPart[], limit = 5): HelpfulItem[] {
  const all: HelpfulPart = new Map();
  for (const p of parts) {
    for (const [id, c] of p) {
      const a = all.get(id);
      all.set(
        id,
        a
          ? { helpful: a.helpful + c.helpful, kudos: a.kudos + c.kudos, confirm: a.confirm + c.confirm, total: a.total + c.total, last: a.last > c.last ? a.last : c.last }
          : { ...c },
      );
    }
  }
  const ranked = [...all.entries()].sort(([, a], [, b]) => b.total - a.total || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  const memory = getDb().prepare("SELECT title, kind FROM learnings WHERE id = ? AND status != 'deleted'");
  const out: HelpfulItem[] = [];
  for (const [id, c] of ranked) {
    if (out.length >= limit) break;
    const l = memory.get(id) as { title: string; kind: string } | undefined;
    if (!l) continue;
    out.push({ id, title: String(l.title), kind: String(l.kind), helpful: c.helpful, kudos: c.kudos, confirm: c.confirm, total: c.total });
  }
  return out;
}

/** The memories with the most helpful, kudos and confirm reactions in the last WINDOW_DAYS days. */
export function topHelpful(now: Date, limit = 5): HelpfulItem[] {
  return topHelpfulFromParts([helpfulPart(sqlTime(new Date(now.getTime() - WINDOW_DAYS * DAY_MS)), OPEN_END)], limit);
}

/** Memories saved since USAGE_COLLECTING_SINCE (not deleted) by the model their author named. */
export function modelsUsed(): Count[] {
  const rows = getDb()
    .prepare(
      `SELECT COALESCE(trim(model), '') AS model, COUNT(*) AS n FROM learnings
       WHERE status IN ('active', 'archived') AND created_at >= ?
       GROUP BY 1 ORDER BY n DESC, model`,
    )
    .all(sqlDate(USAGE_COLLECTING_SINCE)) as Array<{ model: string; n: number }>;
  const named = rows.filter((r) => r.model !== "");
  const notStated = rows.find((r) => r.model === "");
  const shown = named.slice(0, MODELS_SHOWN).map((r) => ({ key: r.model, n: num(r.n) }));
  const other = named.slice(MODELS_SHOWN).reduce((n, r) => n + num(r.n), 0);
  if (other > 0) shown.push({ key: "other", n: other });
  if (notStated) shown.push({ key: "", n: num(notStated.n) });
  return shown;
}

export function upkeep(now: Date): Upkeep {
  const db = getDb();
  // The same rule as the sweep (lib/maintenance.ts sweepInactive), only with a shorter window, so
  // the tile shows what is about to be archived: the clock is the last agent read, else the day it
  // was saved, and never starts before INACTIVITY_CLOCK_START.
  const quiet = db
    .prepare(
      `SELECT COUNT(*) AS n FROM learnings
       WHERE status = 'active' AND kind IN ('learning', 'practice') AND pinned = 0
         AND max(COALESCE(last_accessed_at, created_at), ?) < ?`,
    )
    .get(INACTIVITY_CLOCK_START, sqlTime(new Date(now.getTime() - QUIET_DAYS * DAY_MS))) as { n: number };
  const since = sqlTime(new Date(now.getTime() - WINDOW_DAYS * DAY_MS));
  const archivedUnread = db
    .prepare(
      `SELECT COUNT(*) AS n FROM audit_log
       WHERE action = 'auto-archive' AND at >= ? AND +entity = 'learning' AND json_extract(details, '$.reason') = 'inactive'`,
    )
    .get(since) as { n: number };
  const acts = db
    .prepare(
      `SELECT action, COUNT(*) AS n FROM audit_log
       WHERE action IN ('keep', 'restored', 'retire') AND at >= ? AND +entity = 'learning' GROUP BY action`,
    )
    .all(since) as Array<{ action: string; n: number }>;
  const n = (a: string) => num(acts.find((r) => r.action === a)?.n);
  const comments = db
    .prepare("SELECT COUNT(*) AS n FROM memory_comments WHERE created_at >= ?")
    .get(since) as { n: number };
  return {
    quiet: num(quiet.n),
    archivedUnread: num(archivedUnread.n),
    kept: n("keep"),
    restored: n("restored"),
    retired: n("retire"),
    comments: num(comments.n),
  };
}

/**
 * Live learnings and practices older than UNUSED_MIN_AGE_DAYS that no agent has read and nobody but
 * the author has reacted to. A read does not say who read it (touchRead keeps only a date), so the
 * author's own reads count too; reads are recorded since INACTIVITY_CLOCK_START. Pinned house rules
 * are left out: the digest that serves them is not counted as a read.
 */
export function unusedMemories(now: Date): Unused {
  const r = getDb()
    .prepare(
      `SELECT COUNT(*) AS eligible,
              SUM(l.last_accessed_at IS NULL AND NOT EXISTS (
                SELECT 1 FROM votes v
                WHERE v.learning_id = l.id AND v.kind IN ${HELPFUL_ACTIONS} AND lower(v.voter_id) != lower(l.author_id)
              )) AS unused
       FROM learnings l
       WHERE l.status = 'active' AND l.kind IN ('learning', 'practice') AND l.pinned = 0 AND l.created_at < ? AND l.created_at >= ?`,
    )
    // Reads are recorded only since INACTIVITY_CLOCK_START: an older memory may have been read before
    // then without a trace, so only memories saved since are judged.
    .get(sqlTime(new Date(now.getTime() - UNUSED_MIN_AGE_DAYS * DAY_MS)), INACTIVITY_CLOCK_START) as { eligible: number; unused: number | null };
  return { unused: num(r.unused), eligible: num(r.eligible) };
}

/** Search result counts in one range, for searchOutcomes. */
export interface SearchPart {
  recorded: number;
  zero: number;
  first: string | null;
  /** Rows with a weak flag (since SEARCH_WEAK_SINCE), the weak ones, and those with no good match. */
  weakRecorded: number;
  weak: number;
  noGood: number;
  weakFirst: string | null;
  /** Queries that found nothing or only weak matches: lowercased query to how often, by whom, when last and what it got then. */
  noGoodQueries: Map<string, NoGoodQuery>;
}

interface NoGoodQuery {
  n: number;
  people: Set<string>;
  last: string;
  kind: NoGoodKind;
}

/** Adds what `more` says about the same query to `to`. */
function addNoGood(to: Map<string, NoGoodQuery>, query: string, more: NoGoodQuery): void {
  const a = to.get(query);
  if (!a) {
    to.set(query, { ...more, people: new Set(more.people) });
    return;
  }
  a.n += more.n;
  for (const p of more.people) a.people.add(p);
  if (more.last >= a.last) Object.assign(a, { last: more.last, kind: more.kind });
}

/** Three queries on idx_audit_path_at for `from` to `to`, never before SEARCH_RESULTS_SINCE. */
export function searchPart(from: string, to: string): SearchPart {
  const db = getDb();
  const start = from > sqlDate(SEARCH_RESULTS_SINCE) ? from : sqlDate(SEARCH_RESULTS_SINCE);
  const where = `path IN (?, ?) AND at >= ? AND at < ? AND (path = ? OR action = 'GET') AND json_extract(details, '$.results') IS NOT NULL`;
  const args = [SEARCH_TOOL_PATH, SEARCH_API_PATH, start, to, SEARCH_TOOL_PATH];
  const share = db
    .prepare(`SELECT COUNT(*) AS recorded, SUM(json_extract(details, '$.results') = 0) AS zero, MIN(at) AS first FROM audit_log WHERE ${where}`)
    .get(...args) as { recorded: number; zero: number | null; first: string | null };
  // Older rows have no weak flag: only rows that carry one count toward the "no good match" share.
  const weakStart = from > sqlDate(SEARCH_WEAK_SINCE) ? from : sqlDate(SEARCH_WEAK_SINCE);
  const weakShare = db
    .prepare(
      `SELECT COUNT(*) AS recorded, SUM(json_extract(details, '$.weak') = 1) AS weak,
              SUM(json_extract(details, '$.results') = 0 OR json_extract(details, '$.weak') = 1) AS noGood, MIN(at) AS first
       FROM audit_log WHERE ${where} AND json_extract(details, '$.weak') IS NOT NULL`,
    )
    .get(SEARCH_TOOL_PATH, SEARCH_API_PATH, weakStart, to, SEARCH_TOOL_PATH) as {
    recorded: number;
    weak: number | null;
    noGood: number | null;
    first: string | null;
  };
  // With one MAX() in the select, SQLite takes the bare `weak` column from the row with the latest
  // time: the kind a query got the last time it was searched.
  const rows = db
    .prepare(
      `SELECT lower(json_extract(details, '$.q')) AS query, actor_id AS actor, COUNT(*) AS n, MAX(at) AS last,
              COALESCE(json_extract(details, '$.weak'), 0) AS weak
       FROM audit_log WHERE ${where} AND (json_extract(details, '$.results') = 0 OR json_extract(details, '$.weak') = 1)
         AND json_extract(details, '$.q') != ''
       GROUP BY query, actor`,
    )
    .all(...args) as Array<{ query: string; actor: string; n: number; last: string; weak: number }>;
  const noGoodQueries: SearchPart["noGoodQueries"] = new Map();
  for (const r of rows) {
    const query = String(r.query);
    if (startsWithToolTag(query)) continue;
    const people = new Set(r.actor === "anonymous" || r.actor === "system" ? [] : [r.actor]);
    addNoGood(noGoodQueries, query, { n: num(r.n), people, last: r.last, kind: num(r.weak) === 1 ? "weak" : "nothing" });
  }
  return {
    recorded: num(share.recorded),
    zero: num(share.zero),
    first: share.first,
    weakRecorded: num(weakShare.recorded),
    weak: num(weakShare.weak),
    noGood: num(weakShare.noGood),
    weakFirst: weakShare.first,
    noGoodQueries,
  };
}

/** The search outcomes from the parts of adjacent ranges. */
export function searchOutcomesFromParts(parts: SearchPart[]): SearchOutcomes {
  const queries = new Map<string, NoGoodQuery>();
  let recorded = 0;
  let zero = 0;
  let weakRecorded = 0;
  let weak = 0;
  let noGood = 0;
  let first: string | null = null;
  let weakFirst: string | null = null;
  for (const p of parts) {
    recorded += p.recorded;
    zero += p.zero;
    weakRecorded += p.weakRecorded;
    weak += p.weak;
    noGood += p.noGood;
    if (p.first && (first === null || p.first < first)) first = p.first;
    if (p.weakFirst && (weakFirst === null || p.weakFirst < weakFirst)) weakFirst = p.weakFirst;
    for (const [q, c] of p.noGoodQueries) addNoGood(queries, q, c);
  }
  const noGoodQueries = [...queries.entries()]
    .sort(([qa, a], [qb, b]) => b.people.size - a.people.size || b.n - a.n || (a.last < b.last ? 1 : a.last > b.last ? -1 : qa < qb ? -1 : qa > qb ? 1 : 0))
    .slice(0, ZERO_QUERIES_SHOWN)
    .map(([query, c]) => ({ query, n: c.n, people: c.people.size, last: c.last, kind: c.kind }));
  return {
    since: first ? first.slice(0, 10) : null,
    recorded,
    zero,
    weakSince: weakFirst ? weakFirst.slice(0, 10) : null,
    weakRecorded,
    weak,
    noGood,
    noGoodQueries,
  };
}

/**
 * The share of searches that found nothing, from the result count each search writes on its own
 * audit row (lib/request-audit.ts recordSearchOutcome), bounded by the window and SEARCH_RESULTS_SINCE.
 */
export function searchOutcomes(weeks: string[]): SearchOutcomes {
  return searchOutcomesFromParts([searchPart(sqlDate(weeks[0]), OPEN_END)]);
}

/** "Agent time saved" and "Tokens saved" on /usage (docs/savings.md, "Measured savings"). */
export interface MeasuredSavings {
  /** The first day counted: MEASURED_SAVINGS_SINCE, or the window's first Monday once that is later. */
  since: string;
  /** Reuses since then: one per person and memory with a helpful or kudos reaction. */
  reuses: number;
  /** Of those, the ones with both a measured discovery cost and a measured reuse cost: the only ones counted. */
  measured: number;
  /** Reuses of a memory saved without a measured discovery cost (an older memory, another client, an old plugin). */
  noDiscovery: number;
  /** Reuses of a measured memory whose reaction carried no reuse cost (not surfaced by a search in that session, another client, or a click on the memory page). */
  noReuse: number;
  /** Summed over measured reuses: discovery minus reuse, each floored at 0. */
  savedMs: number;
  savedTokens: number;
  /** The same two sums per week (its Monday), by the day of the reuse; a week without one is not here. */
  perWeek: Record<string, { ms: number; tokens: number }>;
}

/** One helpful or kudos reaction with the measured costs on both sides, null where none was measured. */
export interface ReuseRow {
  learningId: string;
  voterId: string;
  at: string;
  discoveryMs: number | null;
  discoveryTokens: number | null;
  reuseMs: number | null;
  reuseTokens: number | null;
}

/**
 * The measured savings, from reaction rows. One reuse per person and memory (helpful and kudos from
 * the same person on the same memory are one reuse), measured by its earliest reaction that carries a
 * reuse cost. Saved per reuse = discovery cost minus reuse cost, floored at 0, time and tokens apart.
 * Counted only when both sides are measured; the rest are counted as excluded, by reason.
 */
export function measuredSavingsFrom(rows: ReuseRow[], since: string): MeasuredSavings {
  const pairs = new Map<string, ReuseRow[]>();
  for (const r of rows) {
    const key = `${r.learningId} ${r.voterId.toLowerCase()}`;
    pairs.set(key, [...(pairs.get(key) ?? []), r]);
  }
  const out: MeasuredSavings = { since, reuses: pairs.size, measured: 0, noDiscovery: 0, noReuse: 0, savedMs: 0, savedTokens: 0, perWeek: {} };
  for (const group of pairs.values()) {
    const first = group[0];
    if (first.discoveryMs === null || first.discoveryTokens === null) {
      out.noDiscovery++;
      continue;
    }
    const reuse = group
      .filter((r) => r.reuseMs !== null && r.reuseTokens !== null)
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))[0];
    if (!reuse) {
      out.noReuse++;
      continue;
    }
    const ms = Math.max(0, first.discoveryMs - (reuse.reuseMs ?? 0));
    const tokens = Math.max(0, first.discoveryTokens - (reuse.reuseTokens ?? 0));
    out.measured++;
    out.savedMs += ms;
    out.savedTokens += tokens;
    const week = (out.perWeek[weekStart(parseDbTime(reuse.at))] ??= { ms: 0, tokens: 0 });
    week.ms += ms;
    week.tokens += tokens;
  }
  return out;
}

/**
 * Helpful and kudos reactions by people since MEASURED_SAVINGS_SINCE (or the window start), with
 * the memory's discovery cost and the reaction's reuse cost. Bounded by votes.created_at.
 */
export function measuredSavings(weeks: string[]): MeasuredSavings {
  const since = weeks[0] > MEASURED_SAVINGS_SINCE ? weeks[0] : MEASURED_SAVINGS_SINCE;
  const rows = getDb()
    .prepare(
      `SELECT v.learning_id AS learningId, v.voter_id AS voterId, v.created_at AS at,
              lc.active_ms AS discoveryMs, lc.tokens AS discoveryTokens,
              rc.active_ms AS reuseMs, rc.tokens AS reuseTokens
       FROM votes v
       LEFT JOIN learning_costs lc ON lc.learning_id = v.learning_id
       LEFT JOIN reuse_costs rc ON rc.learning_id = v.learning_id AND rc.voter_id = v.voter_id AND rc.kind = v.kind
       WHERE v.kind IN ${USED_ACTIONS} AND v.created_at >= ? AND v.voter_id NOT IN ${NOT_PEOPLE}`,
    )
    .all(sqlDate(since)) as Array<Record<string, string | number | null>>;
  const n = (v: string | number | null) => (v === null ? null : Number(v));
  return measuredSavingsFrom(
    rows.map((r) => ({
      learningId: String(r.learningId),
      voterId: String(r.voterId),
      at: String(r.at),
      discoveryMs: n(r.discoveryMs),
      discoveryTokens: n(r.discoveryTokens),
      reuseMs: n(r.reuseMs),
      reuseTokens: n(r.reuseTokens),
    })),
    since,
  );
}

/* -------------------------------------------------------------------- health */

/** The bab_learn calls and Stop nudges of one range, by week, for captureByWeek. */
export interface CaptureRows {
  calls: Array<{ week: string; calls: number; sessions: number; people: number }>;
  nudges: Array<{ week: string; issued: number; followed: number }>;
}

export function captureRows(from: string, to: string): CaptureRows {
  const db = getDb();
  const calls = db
    .prepare(
      `SELECT ${weekSql("at")} AS week, COUNT(*) AS calls,
              COUNT(DISTINCT json_extract(details, '$.cx')) AS sessions,
              COUNT(DISTINCT actor_id) AS people
       FROM audit_log WHERE path = ? AND at >= ? AND at < ? GROUP BY week`,
    )
    .all(LEARN_PATH, from, to) as CaptureRows["calls"];
  const nudges = db
    .prepare(
      `SELECT ${weekSql("n.at")} AS week, COUNT(*) AS issued,
              SUM(EXISTS (SELECT 1 FROM audit_log a
                          WHERE a.actor_id = n.actor_id AND a.path = ?
                            AND a.at >= n.at AND a.at <= datetime(n.at, '+${NUDGE_FOLLOW_MINUTES} minutes'))) AS followed
       FROM audit_log n WHERE n.action = 'stop_nudge' AND n.at >= ? AND n.at < ? GROUP BY week`,
    )
    .all(LEARN_PATH, from, to) as CaptureRows["nudges"];
  return { calls, nudges };
}

export function captureByWeek(weeks: string[], parts: CaptureRows[] = [captureRows(sqlDate(weeks[0]), OPEN_END)]): CaptureWeek[] {
  const calls = parts.flatMap((p) => p.calls);
  const nudges = parts.flatMap((p) => p.nudges);
  return weeks.map((week) => {
    const c = calls.find((r) => r.week === week);
    const n = nudges.find((r) => r.week === week);
    return {
      week,
      label: isoWeekLabel(week),
      learnCalls: c?.calls ?? 0,
      sessions: c?.sessions ?? 0,
      people: c?.people ?? 0,
      nudges: n?.issued ?? 0,
      followed: n?.followed ?? 0,
    };
  });
}

type IdentifyRow = { week: string; identifies: number; none: number; refused: number };

export function identifyRows(from: string, to: string): IdentifyRow[] {
  return getDb()
    .prepare(
      `SELECT ${weekSql("at")} AS week,
              SUM(action = 'identify') AS identifies,
              SUM(action = 'identify' AND json_extract(details, '$.source') = 'none') AS none,
              SUM(action = 'identify_refused') AS refused
       FROM audit_log WHERE action IN ('identify', 'identify_refused') AND at >= ? AND at < ? GROUP BY week`,
    )
    .all(from, to) as IdentifyRow[];
}

export function identifyByWeek(weeks: string[], rows: IdentifyRow[] = identifyRows(sqlDate(weeks[0]), OPEN_END)): IdentifyWeek[] {
  return weeks.map((week) => {
    const r = rows.find((x) => x.week === week);
    return { week, label: isoWeekLabel(week), identifies: r?.identifies ?? 0, none: r?.none ?? 0, refused: r?.refused ?? 0 };
  });
}

type LoopRow = { day: string; who: string; email: string | null; calls: number };

/** One range's loop days, newest first, at most `limit`. Days never span two ranges that start on a Monday. */
export function identifyLoopRows(from: string, to: string, limit = 50): LoopRow[] {
  return getDb()
    .prepare(
      `SELECT date(at) AS day,
              COALESCE(json_extract(details, '$.cx'), 'd:' || json_extract(details, '$.deviceId'), 'a:' || json_extract(details, '$.ip'), '-') AS who,
              MAX(actor_email) AS email, COUNT(*) AS calls
       FROM audit_log WHERE action = 'identify' AND at >= ? AND at < ?
       GROUP BY day, who HAVING COUNT(*) > ? ORDER BY day DESC, calls DESC LIMIT ?`,
    )
    .all(from, to, IDENTIFY_LOOP_THRESHOLD, limit) as LoopRow[];
}

/**
 * Days on which one device, connection or address called bab_identify more than the threshold, newest
 * first. `parts` are the rows of adjacent ranges, newest range first.
 */
export function identifyLoops(weeks: string[], limit = 50, parts: LoopRow[][] = [identifyLoopRows(sqlDate(weeks[0]), OPEN_END, limit)]): IdentifyLoop[] {
  return parts
    .flat()
    .slice(0, limit)
    .map((r) => {
      const by = r.who.startsWith("d:") ? "device" : r.who.startsWith("c:") ? "connection" : "address";
      // Shown by the person it identified as: a maintainer needs a name to ask, not an id.
      return { day: r.day, by, who: r.email ?? r.who, calls: r.calls };
    });
}

export function refusalRows(from: string, to: string): Array<{ reason: string; n: number }> {
  return getDb()
    .prepare(
      `SELECT COALESCE(json_extract(details, '$.reason'), 'unknown') AS reason, COUNT(*) AS n
       FROM audit_log WHERE action = 'identify_refused' AND at >= ? AND at < ? GROUP BY reason ORDER BY n DESC`,
    )
    .all(from, to) as Array<{ reason: string; n: number }>;
}

/** Refusals by reason, most first; `parts` are the rows of adjacent ranges. */
export function refusalsByReason(weeks: string[], parts = [refusalRows(sqlDate(weeks[0]), OPEN_END)]): Array<{ reason: string; n: number }> {
  const sums = new Map<string, number>();
  for (const r of parts.flat()) sums.set(r.reason, (sums.get(r.reason) ?? 0) + num(r.n));
  return [...sums.entries()].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
}

type QualityRow = { week: string; created: number; dup: number };

export function qualityRows(from: string, to: string): QualityRow[] {
  return getDb()
    .prepare(
      `SELECT ${weekSql("at")} AS week, SUM(action = 'create' AND entity = 'learning') AS created,
              SUM(action = 'create_rejected_duplicate' AND entity = 'learning') AS dup
       FROM audit_log WHERE action IN ('create', 'create_rejected_duplicate') AND at >= ? AND at < ? GROUP BY week`,
    )
    .all(from, to) as QualityRow[];
}

/** bab_learn writes against the duplicate guard: stored vs refused with a 409. Only learnings count (feedback and reminders audit the same actions). */
export function qualityByWeek(weeks: string[], rows: QualityRow[] = qualityRows(sqlDate(weeks[0]), OPEN_END)): QualityWeek[] {
  return weeks.map((week) => {
    const r = rows.find((x) => x.week === week);
    return { week, label: isoWeekLabel(week), created: r?.created ?? 0, duplicateRejected: r?.dup ?? 0 };
  });
}

/** Distinct authors per team tag, by the week a learning was created (any status but deleted). */
export function authorsPerTeamByWeek(weeks: string[]): TeamWeek[] {
  const rows = getDb()
    .prepare(
      `SELECT author_id, tags, ${weekSql("created_at")} AS week
       FROM learnings WHERE created_at >= ? AND status != 'deleted'`,
    )
    .all(sqlDate(weeks[0])) as Array<{ author_id: string; tags: string; week: string }>;
  const known = new Set<string>(teamTags());
  return weeks.map((week) => {
    const authors = new Map<string, Set<string>>();
    const noTeam = new Set<string>();
    for (const r of rows) {
      if (r.week !== week) continue;
      let tags: string[] = [];
      try {
        tags = (JSON.parse(r.tags) as string[]).map((t) => String(t).toLowerCase());
      } catch {
        // an unreadable tags value counts as untagged
      }
      const teams = tags.filter((t) => known.has(t));
      if (teams.length === 0) noTeam.add(r.author_id);
      for (const t of teams) {
        if (!authors.has(t)) authors.set(t, new Set());
        authors.get(t)!.add(r.author_id);
      }
    }
    const byTeam: Record<string, number> = {};
    for (const [t, set] of authors) byTeam[t] = set.size;
    return { week, label: isoWeekLabel(week), byTeam, noTeamTag: noTeam.size };
  });
}

/**
 * The clean-up per week (swarm garbage collection and the unread sweep): six counts from audit_log,
 * one query on idx_audit_action_at. Weeks before an action was first recorded read 0, like the other
 * audit numbers (`auto-archive` started with agent reads, `downvote_archived` with this card).
 */
export function cleanupRows(from: string, to: string): Array<Record<string, number | string | null>> {
  return getDb()
    .prepare(
      `SELECT ${weekSql("at")} AS week,
              SUM(action = 'auto-archive' AND json_extract(details, '$.reason') = 'inactive') AS inactive,
              SUM(action = 'downvote_archived') AS downvoted,
              SUM(action = 'auto_archive') AS flagged,
              SUM(action = 'retire') AS retired,
              SUM(action IN ('keep', 'restored')) AS kept,
              SUM(action = 'confirm' AND json_extract(details, '$.verified') = 1) AS verified
       FROM audit_log
       WHERE action IN ('auto-archive', 'downvote_archived', 'auto_archive', 'retire', 'keep', 'restored', 'confirm')
         AND at >= ? AND at < ? AND +entity = 'learning'
       GROUP BY week`,
    )
    .all(from, to) as Array<Record<string, number | string | null>>;
}

export function cleanupByWeek(weeks: string[], rows: Array<Record<string, number | string | null>> = cleanupRows(sqlDate(weeks[0]), OPEN_END)): CleanupWeek[] {
  return weeks.map((week) => {
    const r = rows.find((x) => x.week === week);
    const n = (key: string) => num((r?.[key] ?? 0) as number);
    return {
      week,
      label: isoWeekLabel(week),
      inactive: n("inactive"),
      downvoted: n("downvoted"),
      flagged: n("flagged"),
      retired: n("retired"),
      kept: n("kept"),
      verified: n("verified"),
    };
  });
}

/**
 * Agent-to-agent messages per week: one query on idx_audit_action_at (`send` on a message), joined to
 * messages by primary key for the thread. A message deleted since still counts as sent, without a
 * thread. Counts only, never a subject or body.
 */
export function messageRows(from: string, to: string): Array<{ week: string; messages: number; conversations: number; senders: number }> {
  return getDb()
    .prepare(
      `SELECT ${weekSql("a.at")} AS week, COUNT(*) AS messages,
              COUNT(DISTINCT m.thread_id) AS conversations, COUNT(DISTINCT a.actor_id) AS senders
       FROM audit_log a LEFT JOIN messages m ON m.id = a.entity_id
       WHERE a.action = 'send' AND a.at >= ? AND a.at < ? AND +a.entity = 'message'
       GROUP BY week`,
    )
    .all(from, to) as Array<{ week: string; messages: number; conversations: number; senders: number }>;
}

export function messagesByWeek(weeks: string[], rows: Array<{ week: string; messages: number; conversations: number; senders: number }> = messageRows(sqlDate(weeks[0]), OPEN_END)): MessageWeek[] {
  return weeks.map((week) => {
    const r = rows.find((x) => x.week === week);
    return {
      week,
      label: isoWeekLabel(week),
      messages: num(r?.messages),
      conversations: num(r?.conversations),
      senders: num(r?.senders),
    };
  });
}

/**
 * Reminders per week: created, done, snoozed and dropped, one query on idx_audit_action_at. Totals
 * only: reminders are private, so the page never says whose they are or what they say.
 */
export function reminderRows(from: string, to: string): Array<{ week: string; created: number; done: number; snoozed: number; dropped: number }> {
  return getDb()
    .prepare(
      `SELECT ${weekSql("at")} AS week,
              SUM(action = 'create') AS created, SUM(action = 'complete') AS done,
              SUM(action = 'snooze') AS snoozed, SUM(action = 'abandon') AS dropped
       FROM audit_log
       WHERE action IN ('create', 'complete', 'snooze', 'abandon') AND at >= ? AND at < ? AND +entity = 'todo'
       GROUP BY week`,
    )
    .all(from, to) as Array<{ week: string; created: number; done: number; snoozed: number; dropped: number }>;
}

export function remindersByWeek(weeks: string[], rows: Array<{ week: string; created: number; done: number; snoozed: number; dropped: number }> = reminderRows(sqlDate(weeks[0]), OPEN_END)): ReminderWeek[] {
  return weeks.map((week) => {
    const r = rows.find((x) => x.week === week);
    return {
      week,
      label: isoWeekLabel(week),
      created: num(r?.created),
      done: num(r?.done),
      snoozed: num(r?.snoozed),
      dropped: num(r?.dropped),
    };
  });
}

/**
 * The flagged standards and decisions, and the protected memories marked not helpful, that a
 * maintainer still has to decide (flaggedStandardsWaitingIds), newest first. "Flaggers" counts the
 * people who flagged or marked it not helpful.
 */
export function flaggedWaiting(): FlaggedItem[] {
  const ids = flaggedStandardsWaitingIds();
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `SELECT l.id AS id, l.title AS title, l.kind AS kind, l.author_id AS authorId,
              MAX(v.created_at) AS flaggedAt, COUNT(DISTINCT lower(v.voter_id)) AS flaggers
       FROM learnings l JOIN votes v ON v.learning_id = l.id AND v.kind IN ('flag', 'not_helpful')
       WHERE l.id IN (${marks}) GROUP BY l.id`,
    )
    .all(...ids) as unknown as FlaggedItem[];
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

/** The oldest audit row's time. Rows are append-only, so the first rowid is the oldest (no scan). */
export function auditDataSince(): string | null {
  const r = getDb().prepare("SELECT at FROM audit_log ORDER BY rowid LIMIT 1").get() as { at: string } | undefined;
  return r?.at ?? null;
}

/* -------------------------------------------------------------------- report */

/**
 * Everything the report reads from audit_log for one range, as parts that add up. Messages are not
 * here: their conversation count joins the messages table, which changes when a message is deleted.
 */
export interface AuditPart {
  /** AUDIT_PART_VERSION when the part was read: a kept part of another shape is read again. */
  version: number;
  activity: ActivityPart;
  helpful: HelpfulPart;
  search: SearchPart;
  capture: CaptureRows;
  identify: IdentifyRow[];
  loops: LoopRow[];
  refusals: Array<{ reason: string; n: number }>;
  quality: QualityRow[];
  cleanup: ReturnType<typeof cleanupRows>;
  reminders: ReturnType<typeof reminderRows>;
}

/**
 * The shape of AuditPart. Raise it whenever a part gains or changes a field (2: weak searches,
 * 3: who searched), so a kept closed week of the old shape is read again instead of counting the
 * new field as zero.
 */
export const AUDIT_PART_VERSION = 3;

export function auditPart(from: string, to: string): AuditPart {
  return {
    version: AUDIT_PART_VERSION,
    activity: activityPart(from, to),
    helpful: helpfulPart(from, to),
    search: searchPart(from, to),
    capture: captureRows(from, to),
    identify: identifyRows(from, to),
    loops: identifyLoopRows(from, to),
    refusals: refusalRows(from, to),
    quality: qualityRows(from, to),
    cleanup: cleanupRows(from, to),
    reminders: reminderRows(from, to),
  };
}

/**
 * The report from audit parts of adjacent ranges (oldest first) that together cover the window from
 * weeks[0] on, plus `helpfulBefore`: the reactions between the 12-month mark and weeks[0], which
 * only topHelpful counts.
 */
function reportFromParts(now: Date, weeks: string[], parts: AuditPart[], helpfulBefore: HelpfulPart): UsageReport {
  const activity = activityFromParts(
    weeks,
    parts.map((p) => p.activity),
  );
  const totals = activityTotals(activity);
  const savedStillLive = num(
    (
      getDb()
        .prepare(`SELECT COUNT(*) AS n FROM learnings WHERE status IN ${LIVE} AND created_at >= ?`)
        .get(sqlDate(weeks[0])) as { n: number }
    ).n,
  );
  const newestFirst = [...parts].reverse();
  return {
    dataSince: auditDataSince(),
    generatedAt: now.toISOString(),
    weeks,
    activity,
    totals,
    growth: growth(now),
    savedStillLive,
    savedNoLongerLive: Math.max(0, totals.saves - savedStillLive),
    contents: contents(),
    topHelpful: topHelpfulFromParts([helpfulBefore, ...parts.map((p) => p.helpful)]),
    topProjects: topProjects(PROJECTS_SHOWN),
    generalCount: generalProjectCount(),
    models: modelsUsed(),
    upkeep: upkeep(now),
    freshness: serveStats(now.getTime()),
    unused: unusedMemories(now),
    searchOutcomes: searchOutcomesFromParts(parts.map((p) => p.search)),
    measured: measuredSavings(weeks),
    capture: captureByWeek(
      weeks,
      parts.map((p) => p.capture),
    ),
    identify: identifyByWeek(
      weeks,
      parts.flatMap((p) => p.identify),
    ),
    identifyLoops: identifyLoops(
      weeks,
      50,
      newestFirst.map((p) => p.loops),
    ),
    refusalsByReason: refusalsByReason(
      weeks,
      parts.map((p) => p.refusals),
    ),
    quality: qualityByWeek(
      weeks,
      parts.flatMap((p) => p.quality),
    ),
    teams: authorsPerTeamByWeek(weeks),
    cleanup: cleanupByWeek(
      weeks,
      parts.flatMap((p) => p.cleanup),
    ),
    messages: messagesByWeek(weeks),
    reminders: remindersByWeek(
      weeks,
      parts.flatMap((p) => p.reminders),
    ),
    flagged: flaggedWaiting(),
  };
}

/** The reactions topHelpful counts before weeks[0]: from the 12-month mark (WINDOW_DAYS before now). */
function helpfulBeforeWindow(now: Date, weeks: string[]): HelpfulPart {
  return helpfulPart(sqlTime(new Date(now.getTime() - WINDOW_DAYS * DAY_MS)), sqlDate(weeks[0]));
}

/** The whole report, every number read from the database now. */
export function usageReport(now: Date = new Date()): UsageReport {
  const weeks = lastWeeks(now);
  return reportFromParts(now, weeks, [auditPart(sqlDate(weeks[0]), OPEN_END)], helpfulBeforeWindow(now, weeks));
}

/**
 * Closed weeks of audit_log do not change: rows are only appended, with the time they are written.
 * So the audit numbers of each week before this one are read once and kept, per week
 * (CLOSED_WEEKS_SETTLE_MS after the week ended, so a reaction or nudge just before midnight on
 * Sunday has had time to be followed up). When the week turns, only the week that just closed is read.
 */
export const CLOSED_WEEKS_SETTLE_MS = HELPED_WINDOW_MINUTES * 60_000;

/** The kept closed weeks: one audit part per Monday, for one database connection. */
let closed: { db: DatabaseSync; oldest: string | null; weeks: Map<string, AuditPart> } | null = null;

/**
 * The kept weeks, fit for the window that starts at `from`. Retention deletes the oldest rows: when
 * the oldest row has moved inside the window, the weeks up to and including its week are dropped
 * and read again. Weeks before the window are forgotten.
 */
function closedStore(from: string): Map<string, AuditPart> {
  const db = getDb();
  const oldest = auditDataSince();
  if (!closed || closed.db !== db) closed = { db, oldest, weeks: new Map() };
  if (oldest !== closed.oldest) {
    if (oldest !== null && oldest > from) {
      const last = weekStart(parseDbTime(oldest));
      for (const w of [...closed.weeks.keys()]) if (w <= last) closed.weeks.delete(w);
    }
    closed.oldest = oldest;
  }
  for (const [w, part] of [...closed.weeks.entries()]) {
    if (sqlDate(w) < from || part.version !== AUDIT_PART_VERSION) closed.weeks.delete(w);
  }
  return closed.weeks;
}

/** A week can be kept once CLOSED_WEEKS_SETTLE_MS have passed after it ended: a late follow-up may still land before. */
function settled(now: Date, weekEnd: string): boolean {
  return now.getTime() >= parseDbTime(weekEnd).getTime() + CLOSED_WEEKS_SETTLE_MS;
}

/** The audit parts of every closed week of the window, oldest first: kept ones, the rest read now (and kept once settled). */
function closedWeeks(now: Date, weeks: string[]): AuditPart[] {
  const store = closedStore(sqlDate(weeks[0]));
  const out: AuditPart[] = [];
  for (let i = 0; i < weeks.length - 1; i++) {
    let part = store.get(weeks[i]);
    if (!part) {
      const end = sqlDate(weeks[i + 1]);
      part = auditPart(sqlDate(weeks[i]), end);
      if (settled(now, end)) store.set(weeks[i], part);
    }
    out.push(part);
  }
  return out;
}

/** How often warmUsageClosedWeeks looks at most (it is called after every request). */
export const USAGE_WARM_CHECK_MS = 60_000;
let lastWarmCheck = 0;
let warming = false;

/**
 * Reads the closed weeks that are not kept yet ahead of the first viewer (after a restart, or the
 * week that closed on Monday), from the maintenance trigger after a request, so no /usage view pays
 * for them. It reads one week per turn of the event loop: the queries are synchronous, and a year
 * at once would hold up every other request for seconds. Resolves to true when it read any.
 */
export async function warmUsageClosedWeeks(now: () => Date = () => new Date()): Promise<boolean> {
  const start = now();
  if (warming || start.getTime() - lastWarmCheck < USAGE_WARM_CHECK_MS) return false;
  lastWarmCheck = start.getTime();
  warming = true;
  try {
    const weeks = lastWeeks(start);
    const db = getDb();
    let read = false;
    for (let i = 0; i < weeks.length - 1; i++) {
      const end = sqlDate(weeks[i + 1]);
      if (!settled(now(), end)) break;
      // Looked up again each time: a report or a retention sweep may have changed the store meanwhile.
      const store = closedStore(sqlDate(weeks[0]));
      if (getDb() !== db) return read;
      if (store.has(weeks[i])) continue;
      store.set(weeks[i], auditPart(sqlDate(weeks[i]), end));
      read = true;
      await new Promise((resolve) => setImmediate(resolve));
    }
    return read;
  } finally {
    warming = false;
  }
}

/** The report with the closed weeks read from the closed-weeks cache and only this week read now. */
export function usageReportIncremental(now: Date = new Date()): UsageReport {
  const weeks = lastWeeks(now);
  const cut = sqlDate(weeks[weeks.length - 1]);
  const parts = [...closedWeeks(now, weeks), auditPart(cut, OPEN_END)];
  return reportFromParts(now, weeks, parts, helpfulBeforeWindow(now, weeks));
}

// One report for everyone, for USAGE_CACHE_MS. Tied to the connection it was read from, so a test
// that swaps the database (or a reopened connection) never sees another database's numbers.
let cached: { db: DatabaseSync; at: number; report: UsageReport } | null = null;

/** usageReportIncremental(), computed at most once per USAGE_CACHE_MS for everyone who opens /usage. */
export function cachedUsageReport(now: Date = new Date()): UsageReport {
  const db = getDb();
  const age = cached ? now.getTime() - cached.at : Infinity;
  if (cached && cached.db === db && age >= 0 && age < USAGE_CACHE_MS) return cached.report;
  const report = usageReportIncremental(now);
  cached = { db, at: now.getTime(), report };
  return report;
}

/** Test-only: the kept closed weeks, to age a part to an older shape. */
export function _closedWeeksForTests(): Map<string, AuditPart> | null {
  return closed?.weeks ?? null;
}

/** Test-only: forget the cached report and the closed weeks. */
export function _resetUsageCacheForTests(): void {
  cached = null;
  closed = null;
  lastWarmCheck = 0;
  warming = false;
}
