import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { branding } from "@/lib/branding";
import Shell from "@/app/components/shell/Shell";
import { getViewer } from "@/lib/notify-auth";
import { demoMode } from "@/lib/demo";
import { auditRequest } from "@/lib/request-audit";
import { isMaintainer } from "@/lib/feedback";
import { parseDbTime } from "@/lib/dates";
import { activityCountsForUsers, enrolledByWeek, getUsersByIds, learningCountsByAuthor, listUsersPage } from "@/lib/users";
import { areasByUser } from "@/lib/area-contacts";
import { GENERAL_PROJECT_KEY } from "@/lib/project-key";
import {
  IDENTIFY_LOOP_THRESHOLD,
  MONTH_DAYS,
  WINDOW_DAYS,
  QUIET_DAYS,
  HELPED_WINDOW_MINUTES,
  NUDGE_FOLLOW_MINUTES,
  STANDING_SAMPLE_MAX,
  USAGE_COLLECTING_SINCE,
  UNUSED_MIN_AGE_DAYS,
  SEARCH_WEAK_SINCE,
  cachedUsageReport,
  weekStart,
  type CleanupWeek,
  type UsageReport,
} from "@/lib/usage";
import { INACTIVITY_CLOCK_START } from "@/lib/learnings";
import {
  AreaLine,
  Bar,
  GroupedColumns,
  HBars,
  Legend,
  NumbersTable,
  SparkColumns,
  SparkLine,
  StackedBar,
  StackedColumns,
  TrendCells,
  formatCount,
  monthMarks,
  type BarRow,
  type Datum,
  type Series,
  type TrendCell,
} from "./charts";
import { teamLabel, teamTags } from "@/lib/teams";
import styles from "./usage.module.css";

/**
 * /usage: how the organization uses BAB, as charts and numbers (docs/spec.md "Usage page"). Read-only and open
 * to everyone who can open the site, like /memory (an anonymous viewer is treated as a
 * non-maintainer). Plain words for everyone; tool names only in the Health card. The Users
 * directory (name, email, last seen, per-person counts), the searches with no good match and the
 * Health card (identify loops, flag authors) are for maintainers only; everyone else sees totals and charts.
 *
 * Honest about missing data: weeks before the first activity collapse into one note, numbers that
 * only exist since USAGE_COLLECTING_SINCE say so, and an empty chart is a short note, not zeros.
 */

/** How a memory leaves BAB, for the hovers that compare saved with in BAB. */
const LEAVE_BAB =
  "Memories leave BAB when their own time limit passes, when agents mark them not helpful or flag them as wrong or outdated and BAB archives them, when an author or agent retires them, or when a corrected memory replaces them. Saved counts everything saved; in BAB counts what is live now.";

/** "6 Oct" for a Monday given as YYYY-MM-DD. */
function dayMonth(day: string | Date): string {
  const d = typeof day === "string" ? new Date(`${day}T00:00:00Z`) : day;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/**
 * The no-good-match card's subtitle: since when, who sees it, the share that found nothing and the
 * share with no good match (nothing or only weak matches; weak is recorded since SEARCH_WEAK_SINCE).
 */
function searchSub(o: UsageReport["searchOutcomes"]): string {
  const parts = [o.since ? `Since ${dayMonth(o.since)}, maintainers only` : "Maintainers only"];
  const nothing = pct(o.zero, o.recorded);
  if (nothing) parts.push(`${nothing} found nothing`);
  const noGood = pct(o.noGood, o.weakRecorded);
  parts.push(noGood ? `${noGood} no good match since ${dayMonth(o.weakSince ?? SEARCH_WEAK_SINCE)}` : `weak counted since ${dayMonth(SEARCH_WEAK_SINCE)}`);
  return parts.join(". ");
}

function pct(part: number, whole: number): string | null {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : null;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Large counts short: 9,500 as is, then 12K, 3.4M. */
function shortCount(n: number): string {
  return n < 10_000 ? formatCount(n) : compact.format(n);
}

/** Minutes under an hour, one decimal under ten hours, whole hours from there. */
function hoursText(ms: number): string {
  const h = ms / 3_600_000;
  if (h >= 10) return `${formatCount(Math.round(h))} h`;
  if (h >= 1 || ms === 0) return `${Math.round(h * 10) / 10} h`;
  return `${Math.max(1, Math.round(ms / 60_000))} min`;
}

/** Everything the Clean-up card counts in one week. */
function cleanedUp(w: CleanupWeek): number {
  return w.inactive + w.downvoted + w.flagged + w.retired + w.kept + w.restored + w.verified;
}

/** Up to this many weeks a cell of the Teams table is wide enough for its number. */
const HEAT_NUMBERS_WEEKS = 26;
/** More weeks than this are colour only on a phone. */
const HEAT_PHONE_WEEKS = 8;

const SERIES = {
  activity: [
    { name: "Saves", className: styles.bg1 },
    { name: "Searches", className: styles.bg2 },
    { name: "Found helpful", className: styles.bg3 },
  ],
  people: [
    { name: "Returning", className: styles.bg1 },
    { name: "New", className: styles.bg3 },
  ],
  messages: [
    { name: "Messages", className: styles.bg1 },
    { name: "Conversations", className: styles.bg2 },
  ],
} satisfies Record<string, Series[]>;

const KIND_LABELS: Record<string, string> = {
  learning: "Learnings",
  practice: "Practices",
  standard: "Standards",
  decision: "Decisions",
};

/** "claude-opus-5-5" to "Opus 5.5"; any other model id is shown as it is. */
function modelLabel(id: string): string | null {
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)*)$/.exec(id);
  return m ? `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, ".")}` : null;
}

/** How much a total grew this week. A total never goes down, so there is no down state. */
function Grew({ by, what = "this week" }: { by: string | null; what?: "this week" | "new this week" }) {
  return <span className={by ? styles.up : undefined}>{by ? `+${by} ${what}` : "none yet this week"}</span>;
}

interface TileProps {
  label: string;
  /** A count, or text such as a share or an amount of hours. */
  value: number | string;
  /** The value is a sentence ("Measuring since 27 Oct"), not a number: drawn smaller. */
  isWaiting?: boolean;
  /** This week in a few words. */
  pace?: ReactNode;
  /** One short line that puts the number in context. */
  note: { text: string; title: string; testId: string };
  /** The small trend at the foot of the tile: a line for a running total, columns for weeks on their own. */
  trend?: ReactNode;
  testId: string;
  /** How the number is counted: the tile's hover, and its entry under "How these are counted". */
  how: string;
}

/** Five rows, shared with the tiles beside it (subgrid), so numbers, notes and trends stand on one line. */
function Tile({ label, value, isWaiting = false, pace, note, trend, testId, how }: TileProps) {
  return (
    <div className={styles.tile} title={how}>
      <span className={styles.tileLabel}>{label}</span>
      <span className={isWaiting ? `${styles.tileValue} ${styles.tileValueText}` : styles.tileValue} data-testid={testId}>
        {typeof value === "number" ? formatCount(value) : value}
      </span>
      <span className={styles.pace}>{pace}</span>
      <span className={styles.tileNote} title={note.title} data-testid={note.testId}>
        {note.text}
      </span>
      <div className={styles.tileTrend}>{trend}</div>
    </div>
  );
}

/** What the hovers say, as text: a hover is out of reach on a phone and from the keyboard. */
function HowCounted({ items }: { items: Array<{ label: string; how: string }> }) {
  return (
    <details className={styles.how}>
      <summary>How these are counted</summary>
      <dl>
        {items.map((t) => (
          <div key={t.label}>
            <dt>{t.label}</dt>
            <dd>{t.how}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Card({
  title,
  sub,
  legend,
  span,
  id,
  children,
}: {
  title: string;
  sub?: ReactNode;
  /** The names of a chart's series, on a line of their own above it. */
  legend?: Series[];
  span: "s5" | "s6" | "s7" | "s12";
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={`${styles.card} ${styles[span]}`} aria-label={title}>
      <header className={styles.cardHead}>
        <h3 className={styles.cardTitle}>{title}</h3>
        {sub && <div className={styles.cardSub}>{sub}</div>}
      </header>
      {legend && <Legend series={legend} />}
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

function Since() {
  return <span className={styles.since}>since {dayMonth(USAGE_COLLECTING_SINCE)}</span>;
}

interface MiniTileProps {
  label: string;
  value: ReactNode;
  /** A few words under the label: of how many, or what comes next. */
  foot: string;
  /** How the number is counted: the hover, and the entry under "How these are counted". */
  how: string;
  href?: string;
  isWarning?: boolean;
  testId: string;
  footTestId?: string;
}

function MiniTile({ label, value, foot, how, href, isWarning = false, testId, footTestId }: MiniTileProps) {
  const cls = `${styles.mini} ${isWarning ? styles.miniWarn : ""}`;
  const body = (
    <>
      <span className={styles.miniValue} data-testid={testId}>
        {value}
      </span>
      <span className={styles.miniLabel}>
        {isWarning && (
          <span className={styles.warnIcon} aria-hidden="true">
            !
          </span>
        )}
        {label}
      </span>
      <span className={styles.miniFoot} data-testid={footTestId}>
        {foot}
      </span>
    </>
  );
  return href ? (
    <a href={href} className={cls} title={how}>
      {body}
    </a>
  ) : (
    <div className={cls} title={how}>
      {body}
    </div>
  );
}

export default async function UsagePage({
  searchParams,
}: {
  searchParams?: Promise<{ users?: string }>;
} = {}) {
  const viewer = await getViewer();
  await auditRequest({
    actor: viewer?.actor ?? null,
    method: "GET",
    path: "/usage",
    via: "ui",
    // One row per viewer per few minutes is enough; reloads would otherwise write one each.
    coalesce: { minutes: 5 },
  });
  const maintainer = viewer !== null && isMaintainer(viewer.ownerId);
  // The Users directory is for maintainers only, so nobody else pays for its queries.
  const usersPage = maintainer ? listUsersPage(Number((await searchParams)?.users)) : null;
  const memoryCounts = usersPage ? learningCountsByAuthor() : {};
  const userCounts = usersPage ? activityCountsForUsers(usersPage.users.map((u) => u.id)) : {};
  const areaCounts = usersPage ? areasByUser() : null;

  const report = cachedUsageReport();
  const generated = new Date(report.generatedAt);
  const { activity, capture, identify, quality, growth, contents, upkeep, messages, reminders } = report;
  const n = report.weeks.length;
  const current = activity[n - 1];
  const totals = report.totals;

  // Weeks before the first audit row, or before the first recorded activity, have no data at
  // all: they collapse into one note instead of a run of zeros. A page view alone (people) does
  // not count as activity, so a fresh install still shows only its current week.
  const auditWeek = report.dataSince ? weekStart(parseDbTime(report.dataSince)) : null;
  const activeWeek =
    report.weeks.find(
      (_, i) =>
        activity[i].saves +
          activity[i].searches +
          activity[i].reactions +
          capture[i].learnCalls +
          identify[i].identifies +
          identify[i].refused +
          quality[i].duplicateRejected +
          messages[i].messages +
          reminders[i].created +
          cleanedUp(report.cleanup[i]) >
        0,
    ) ?? report.weeks[n - 1];
  const firstWeek = auditWeek === null ? report.weeks[n - 1] : auditWeek > activeWeek ? auditWeek : activeWeek;
  const shown = activity.filter((w) => w.week >= firstWeek);
  const hiddenWeeks = n - shown.length;
  const weekOf = (week: string) => `Week of ${dayMonth(week)}`;
  // The trend of a total is a running total: weeks left out above are folded into its starting value.
  const totalTrend = (key: "saves" | "searches" | "reactions", what: string) => {
    let run = activity.filter((w) => w.week < firstWeek).reduce((s, w) => s + w[key], 0);
    const values = shown.map((w) => (run += w[key]));
    return <SparkLine values={values} label={`${what}, running total: ${shown.map((w, i) => `${dayMonth(w.week)} ${values[i]}`).join(", ")}`} />;
  };
  // Any other number shows its weeks on their own; null is a week with nothing to measure.
  const weekTrend = (what: string, weeks: Array<{ week: string; value: number | null; text: string }>) => (
    <SparkColumns
      className2={styles.bg1Strong}
      label={`${what} per week: ${weeks.map((w) => `${dayMonth(w.week)} ${w.text}`).join(", ")}`}
      weeks={weeks.map((w) => ({ value: w.value, title: `${weekOf(w.week)}: ${w.text}` }))}
    />
  );
  // People enrolled: all time, from the users table (the Users directory), not from the audit log.
  const enrolled = enrolledByWeek(shown.map((w) => w.week));

  // Health: Stop nudges and refusals only exist from USAGE_COLLECTING_SINCE.
  const collectWeek = weekStart(new Date(`${USAGE_COLLECTING_SINCE}T00:00:00Z`));
  const nudgeWeeks = capture.filter((w) => w.week >= firstWeek && w.week >= collectWeek);
  const nudges = nudgeWeeks.reduce((s, w) => s + w.nudges, 0);
  const followed = nudgeWeeks.reduce((s, w) => s + w.followed, 0);
  const refused = report.refusalsByReason.reduce((s, r) => s + r.n, 0);
  const loops = report.identifyLoops.length;
  const identifies = identify.reduce((s, w) => s + w.identifies, 0);
  const rememberedNone = identify.reduce((s, w) => s + w.none, 0);
  const stored = quality.reduce((s, w) => s + w.created, 0);
  const duplicates = quality.reduce((s, w) => s + w.duplicateRejected, 0);
  const flags = report.flagged.length;

  const activityTotal = shown.reduce((s, w) => s + w.saves + w.searches + w.reactions, 0);
  const peopleTotal = shown.reduce((s, w) => s + w.people, 0);

  // Measured agent savings (docs/savings.md, "Measured savings"): only reuses measured on both sides count.
  const measured = report.measured;
  const measuredSince = dayMonth(measured.since);
  const isMeasuring = measured.measured === 0;
  const measuredNote = `${plural(measured.measured, "measured reuse")} since ${measuredSince}`;
  const excludedText =
    `Counted: ${formatCount(measured.measured)} of ${plural(measured.reuses, "reuse")} since ${measuredSince} (one per person and memory, a helpful or kudos reaction). ` +
    `Left out, because one side was not measured: ${plural(measured.noDiscovery, "reuse")} of memories saved without a measured cost (older memories, other clients), ` +
    `and ${plural(measured.noReuse, "reaction")} with no measured reuse (the memory was not surfaced by a search in that session, another client, or a click on the memory page).`;
  const measuredWeeks = shown.filter((w) => w.week >= weekStart(new Date(`${measured.since}T00:00:00Z`)));
  const savedIn = (week: string) => measured.perWeek[week] ?? { ms: 0, tokens: 0 };
  const savedNow = savedIn(current.week);
  const outcomes = report.searchOutcomes;
  const unused = report.unused;

  const outcomeTiles: TileProps[] = [
    {
      label: "Agent time saved",
      value: isMeasuring ? `Measuring since ${measuredSince}` : hoursText(measured.savedMs),
      isWaiting: isMeasuring,
      pace: isMeasuring ? null : <Grew by={savedNow.ms > 0 ? hoursText(savedNow.ms) : null} />,
      trend: isMeasuring
        ? null
        : weekTrend(
            "Agent time saved",
            measuredWeeks.map((w) => ({ week: w.week, value: savedIn(w.week).ms, text: hoursText(savedIn(w.week).ms) })),
          ),
      testId: "tile-time-saved",
      how:
        "Measured, not estimated. For each reuse: the agent time spent to find the answer before the memory was saved, minus the agent time from the search that surfaced it to the helpful reaction, never below 0, added up. " +
        "Agent time is active time, the sum of turn durations, not idle time. The save side counts the turns since the session started, the last save or the last helpful reaction, up to 4 hours. People's own time is not counted. " +
        excludedText +
        " Details in docs/savings.md.",
      note: {
        text: isMeasuring ? "No reuse measured on both sides yet" : measuredNote,
        title: excludedText,
        testId: "tile-time-saved-note",
      },
    },
    {
      label: "Tokens saved",
      value: isMeasuring ? `Measuring since ${measuredSince}` : shortCount(measured.savedTokens),
      isWaiting: isMeasuring,
      pace: isMeasuring ? null : <Grew by={savedNow.tokens > 0 ? shortCount(savedNow.tokens) : null} />,
      trend: isMeasuring
        ? null
        : weekTrend(
            "Tokens saved",
            measuredWeeks.map((w) => ({ week: w.week, value: savedIn(w.week).tokens, text: shortCount(savedIn(w.week).tokens) })),
          ),
      testId: "tile-tokens-saved",
      how:
        "Measured, not estimated. For each reuse: the tokens spent to find the answer before the memory was saved, minus the tokens from the search that surfaced it to the helpful reaction, never below 0, added up. " +
        "Tokens are the ones new to the conversation: output, plus the fresh input and cache writes that made it longer, subagents included. Cache reads are left out. Older plugin versions counted every cache write, so their numbers can be too high. " +
        excludedText +
        " Details in docs/savings.md.",
      note: {
        text: isMeasuring ? "No reuse measured on both sides yet" : `${formatCount(measured.savedTokens)} tokens since ${measuredSince}`,
        title: excludedText,
        testId: "tile-tokens-saved-note",
      },
    },
    {
      label: "Searches with a helpful reaction",
      value: pct(totals.helpedSearches, totals.identifiedSearches) ?? "-",
      pace: current.identifiedSearches > 0 ? `${pct(current.helpedSearches, current.identifiedSearches)} this week` : "no searches yet this week",
      trend: weekTrend(
        "Searches with a helpful reaction",
        shown.map((w) => ({
          week: w.week,
          value: w.identifiedSearches > 0 ? w.helpedSearches / w.identifiedSearches : null,
          text: w.identifiedSearches > 0 ? `${pct(w.helpedSearches, w.identifiedSearches)} of ${formatCount(w.identifiedSearches)}` : "no searches",
        })),
      ),
      testId: "tile-search-helped",
      how: `The share of searches the same person followed with a helpful or kudos reaction within ${HELPED_WINDOW_MINUTES} minutes. Each reaction credits only the last search before it, so several searches before one reaction count once. A search with no reaction counts as not helped, so help an agent did not react to is missed, and the reaction need not be for a memory from that search: a sign, not proof. Searches BAB refused because it did not know the caller yet, and clicks on the memory page, do not count.`,
      note: {
        text: `${formatCount(totals.helpedSearches)} of ${formatCount(totals.identifiedSearches)}, last 12 months`,
        title: "Searches by identified people, with the search tool or the REST search, over the last 12 months. The Searches tile also counts search calls BAB refused because it did not know the caller yet.",
        testId: "tile-helped-note",
      },
    },
    {
      label: "People enrolled",
      value: enrolled.total,
      pace: <Grew by={enrolled.lastWeek > 0 ? formatCount(enrolled.lastWeek) : null} what="new this week" />,
      trend: (
        <SparkLine
          values={enrolled.running}
          label={`People enrolled, running total: ${shown.map((w, i) => `${dayMonth(w.week)} ${enrolled.running[i]}`).join(", ")}`}
        />
      ),
      testId: "tile-enrolled",
      how: "Everyone in the Users directory: people BAB got to know through a linked device, the sign-in or their agent, each counted once. Weekly active people can count more, because the activity log also has people who are no longer in the directory.",
      note: { text: "All time", title: "Counted from the Users directory, not from the last 12 months of activity.", testId: "tile-enrolled-note" },
    },
  ];
  const lastWeek = shown[shown.length - 2];
  const activityTiles: TileProps[] = [
    {
      label: "Memories saved (12 months)",
      value: totals.saves,
      pace: <Grew by={current.saves > 0 ? formatCount(current.saves) : null} />,
      trend: totalTrend("saves", "Memories saved"),
      testId: "tile-saved",
      how: `Every memory saved over the last 12 months, added up, including ones no longer in BAB. ${LEAVE_BAB}`,
      note: {
        text: `${formatCount(report.savedStillLive)} in BAB now${report.savedNoLongerLive > 0 ? `, ${formatCount(report.savedNoLongerLive)} no longer` : ""}`,
        title: `In BAB now: saved in these 12 months and still live. No longer: the rest of the saved total, so the two add up. ${LEAVE_BAB}`,
        testId: "tile-saved-note",
      },
    },
    {
      label: "Searches",
      value: totals.searches,
      pace: <Grew by={current.searches > 0 ? formatCount(current.searches) : null} />,
      trend: totalTrend("searches", "Searches"),
      testId: "tile-searches",
      how: "Searches agents ran in BAB over the last 12 months, added up: the search tool and the REST search.",
      note: { text: "Last 12 months", title: "Weeks run Monday to Sunday, UTC.", testId: "tile-searches-note" },
    },
    {
      label: "Found it helpful",
      value: totals.reactions,
      pace: <Grew by={current.reactions > 0 ? formatCount(current.reactions) : null} />,
      trend: totalTrend("reactions", "Helpful reactions"),
      testId: "tile-helpful",
      how: "Helpful, kudos and confirm reactions on memories over the last 12 months, added up. Not helpful and flags are left out.",
      note: { text: "Last 12 months", title: "Helpful, kudos and confirm reactions.", testId: "tile-helpful-note" },
    },
    {
      label: "Active this week",
      value: current.people,
      pace: lastWeek ? `${formatCount(lastWeek.people)} last week` : null,
      trend: weekTrend(
        "Active people",
        shown.map((w) => ({ week: w.week, value: w.people, text: plural(w.people, "person", "people") })),
      ),
      testId: "tile-active-week",
      how: `Different people whose agent or browser used BAB this week. Over the last 12 months: ${plural(totals.people, "person", "people")}, each counted once.`,
      note: {
        text: `${formatCount(current.people - current.newPeople)} returning, ${formatCount(current.newPeople)} new`,
        title: "Returning: also active in an earlier week of the last 12 months. New: first active this week.",
        testId: "tile-active-week-note",
      },
    },
  ];

  // The charts per week: what stands in each, and what its box says.
  const growthData: Datum[] = growth.points.map((p) => ({
    label: dayMonth(p.week),
    values: [p.total],
    tip: {
      title: weekOf(p.week),
      lines: [
        { name: "In BAB", value: formatCount(p.total) },
        { name: "From that week", value: formatCount(p.ofWeek) },
      ],
    },
  }));
  const perWeek = (week: string, series: Series[], values: number[], more: Array<{ name: string; value: string }> = []): Datum => ({
    label: dayMonth(week),
    values,
    tip: { title: weekOf(week), lines: [...series.map((x, j) => ({ name: x.name, value: formatCount(values[j]), className: x.className })), ...more] },
  });
  const activityData = shown.map((w) => perWeek(w.week, SERIES.activity, [w.saves, w.searches, w.reactions]));
  const peopleData = shown.map((w) => perWeek(w.week, SERIES.people, [w.people - w.newPeople, w.newPeople], [{ name: "All", value: formatCount(w.people) }]));

  const kindRows: BarRow[] = contents.byKind.map((k) => ({
    key: k.key,
    label: <Link href={`/memory?kind=${encodeURIComponent(k.key)}`}>{KIND_LABELS[k.key] ?? k.key}</Link>,
    n: k.n,
    title: `${KIND_LABELS[k.key] ?? k.key}: ${plural(k.n, "live memory", "live memories")}`,
  }));
  const kindTotal = contents.byKind.reduce((s, k) => s + k.n, 0);
  const standingTotal = contents.standing.strong + contents.standing.fair + contents.standing.weak;

  // General is no project: it is named beside the title, so it does not set the scale of the bars.
  const projectRows: BarRow[] = report.topProjects.map((p) => ({
    key: p.project,
    label: <Link href={`/memory?project=${encodeURIComponent(p.project)}`}>{p.project}</Link>,
    n: p.n,
    title: `${p.project}: ${plural(p.n, "live memory", "live memories")}`,
  }));

  const modelRows: BarRow[] = report.models.map((m) => ({
    key: m.key || "_none",
    label: m.key === "" ? "Not stated" : m.key === "other" ? "Other models" : (modelLabel(m.key) ?? <code className={styles.code}>{m.key}</code>),
    n: m.n,
    title: `${m.key === "" ? "No model stated" : m.key}: ${plural(m.n, "memory", "memories")} saved since ${dayMonth(USAGE_COLLECTING_SINCE)}`,
    muted: m.key === "",
  }));

  const modelsTotal = report.models.reduce((sum, m) => sum + m.n, 0);
  const modelsStated = report.models.reduce((sum, m) => sum + (m.key === "" ? 0 : m.n), 0);

  // Teams: the live memories of each team tag, and its authors per week over the weeks with data.
  const teams = report.teams.filter((w) => w.week >= firstWeek);
  const liveByTeam = new Map(contents.byTeam.map((t) => [t.key, t.n]));
  const teamRows = [
    ...[...liveByTeam.keys(), ...teamTags().filter((t) => !liveByTeam.has(t) && teams.some((w) => (w.byTeam[t] ?? 0) > 0))].map((t) => ({
      tag: t,
      name: teamLabel(t),
      title: `Tagged ${t}: ${plural(liveByTeam.get(t) ?? 0, "live memory", "live memories")}`,
      live: liveByTeam.get(t) ?? 0,
      counts: teams.map((w) => w.byTeam[t] ?? 0),
    })),
    {
      tag: "",
      name: "No team tag",
      title: `No team tag: ${plural(contents.noTeamTag, "live memory", "live memories")} with none of the team tags. Authors can add one to their memories.`,
      live: contents.noTeamTag,
      counts: teams.map((w) => w.noTeamTag),
    },
  ].filter((r) => r.live > 0 || r.counts.some((c) => c > 0));
  const liveMax = Math.max(1, ...teamRows.map((r) => r.live));
  const heatMax = Math.max(1, ...teamRows.flatMap((r) => r.counts));
  const hasHeatNumbers = teams.length <= HEAT_NUMBERS_WEEKS;
  const months = monthMarks(teams.map((w) => w.week));

  const helpfulMax = Math.max(1, ...report.topHelpful.map((h) => h.total));

  // Clean-up (swarm garbage collection): what the votes cleaned, per week, last 12 months. Coral is
  // for what colleagues found bad, teal for what someone checked, muted for the rest.
  const cleanup = report.cleanup.filter((w) => w.week >= firstWeek);
  const cleanupSum = (key: "kept" | "restored") => formatCount(cleanup.reduce((s, w) => s + w[key], 0));
  const cleanupCells: TrendCell[] = [
    { key: "inactive", label: "Archived unread", values: cleanup.map((w) => w.inactive), className: styles.bgMuted, title: "Learnings and practices archived because no agent read them for a year. Any agent can restore one with keep." },
    { key: "downvoted", label: "Archived, not helpful", values: cleanup.map((w) => w.downvoted), className: styles.bgBad, title: "Learnings and practices that three or more colleagues marked not helpful, archived after 90 days without an agent read." },
    { key: "flagged", label: "Archived by flags", values: cleanup.map((w) => w.flagged), className: styles.bgBad, title: "Memories archived because two people flagged them." },
    { key: "retired", label: "Retired", values: cleanup.map((w) => w.retired), className: styles.bgMuted, title: "Memories someone retired as out of date." },
    { key: "kept", label: "Restored or kept", values: cleanup.map((w) => w.kept + w.restored), className: styles.bg1, title: `Memories someone checked and kept (${cleanupSum("kept")}), or brought back (${cleanupSum("restored")}).` },
    { key: "verified", label: "Old memories verified", values: cleanup.map((w) => w.verified), className: styles.bg1, title: "Confirmations on memories over 90 days old that nobody had checked lately." },
  ];
  const cleanupTotal = cleanup.reduce((s, w) => s + cleanedUp(w), 0);

  const { freshness } = report;
  const quietMonths = Math.round(QUIET_DAYS / 30);
  const upkeepTiles: MiniTileProps[] = [
    {
      label: `Quiet ${quietMonths}+ months`,
      value: formatCount(upkeep.quiet),
      foot: "archived at 12 months",
      how: `Live memories no agent has read for ${quietMonths} months or more. They are archived at 12 months unless an agent reads or keeps them.`,
      testId: "upkeep-quiet",
    },
    {
      label: "Never used",
      value: pct(unused.unused, unused.eligible) ?? "-",
      foot: `${formatCount(unused.unused)} of ${plural(unused.eligible, "memory", "memories")}`,
      how: `Live learnings and practices older than ${UNUSED_MIN_AGE_DAYS} days that no agent has read and no one but the author has reacted to. A read is any search result or listing an agent got, and it does not record who read it, so the author's own reads count as use. Reads are recorded since ${dayMonth(INACTIVITY_CLOCK_START)}, so only memories saved since then are judged. Pinned house rules are left out.`,
      testId: "tile-never-used",
      footTestId: "tile-never-used-note",
    },
    {
      label: "Unchecked advice",
      value: freshness.rate === null ? "-" : `${Math.round(freshness.rate * 100)}%`,
      foot: `${formatCount(freshness.unchecked)} of ${formatCount(freshness.served)} served`,
      how: "Of the top 3 search results agents got in the last 30 days, the share that were due a check, disputed or stale. It measures how often agents get unchecked advice, not how often they get wrong advice: a memory that went wrong last week but is inside its check window counts as fresh.",
      isWarning: freshness.rate !== null && freshness.rate > 0.2,
      testId: "tile-unchecked-serve",
    },
    {
      label: "Checks answered",
      value: freshness.answerRate === null ? "-" : `${Math.round(freshness.answerRate * 100)}%`,
      foot: freshness.asked === 0 ? "none asked yet" : `${formatCount(freshness.answered)} of ${formatCount(freshness.asked)} asked`,
      how: "Of the Is this still true? questions BAB asked people in the last 30 days (older than 7 days), the share answered within 7 days. Ask me later is not an answer.",
      testId: "tile-check-answers",
    },
    {
      label: "Comments",
      value: formatCount(upkeep.comments),
      foot: "last 12 months",
      how: "Comments people and agents posted on memories, to add context.",
      testId: "upkeep-comments",
    },
    {
      label: "Flags waiting",
      value: formatCount(flags),
      foot: flags > 0 ? "for a maintainer" : "nothing to decide",
      how: "Flagged standards and decisions, and protected memories marked not helpful, waiting for a maintainer.",
      href: maintainer ? "#health" : undefined,
      isWarning: flags > 0,
      testId: "tile-flags",
    },
  ];

  // Messages and reminders: totals per week for everyone. Reminders are private, so never per person.
  const shownMessages = messages.filter((w) => w.week >= firstWeek);
  const messagesTotal = shownMessages.reduce((s, w) => s + w.messages, 0);
  const messagesData = shownMessages.map((w) => perWeek(w.week, SERIES.messages, [w.messages, w.conversations], [{ name: "Senders", value: formatCount(w.senders) }]));
  const shownReminders = reminders.filter((w) => w.week >= firstWeek);
  const reminderCells: TrendCell[] = [
    { key: "created", label: "Set", values: shownReminders.map((w) => w.created), className: styles.bg1, title: "Reminders people asked their agent to set." },
    { key: "done", label: "Done", values: shownReminders.map((w) => w.done), className: styles.bg1, title: "Reminders marked done." },
    { key: "snoozed", label: "Snoozed", values: shownReminders.map((w) => w.snoozed), className: styles.bgMuted, title: "Reminders pushed to a later date." },
    { key: "dropped", label: "Dropped", values: shownReminders.map((w) => w.dropped), className: styles.bgMuted, title: "Reminders dropped without being done." },
  ];
  const remindersTotal = reminderCells.reduce((s, r) => s + r.values.reduce((a, b) => a + b, 0), 0);

  const people = maintainer ? getUsersByIds(report.flagged.map((f) => f.authorId)) : new Map();
  const nameOf = (id: string) => people.get(id)?.name ?? id;

  return (
    <Shell>
      <div className={styles.page}>
        <header className={styles.header}>
          <div>
            {maintainer && (
              <Link href="/admin" className="back-link">
                Admin
              </Link>
            )}
            <h1 className={styles.h1}>Usage</h1>
            <p className={styles.subline}>How {branding().orgName} uses BAB, over the last 12 months.</p>
          </div>
          <div className={styles.headerMeta}>
            <time className={styles.updated} dateTime={report.generatedAt} title="Weeks run Monday to Sunday, UTC. Numbers refresh every 5 minutes.">
              Updated {dayMonth(generated)}, {generated.toISOString().slice(11, 16)} UTC
            </time>
            {hiddenWeeks > 0 && (
              <span className={styles.gapNote} title="Earlier weeks have no recorded activity, so they are left out.">
                No data before {dayMonth(firstWeek)}
              </span>
            )}
          </div>
        </header>

        {/* 1. Outcomes (measured savings, how well search works), then activity over the last 12 months */}
        <div className={styles.tileRows}>
          <section aria-label="Outcomes" className={styles.tiles} data-testid="usage-tiles">
            {outcomeTiles.map((t) => (
              <Tile key={t.testId} {...t} />
            ))}
          </section>
          <section aria-label="Activity" className={styles.tiles} data-testid="usage-tiles-2">
            {activityTiles.map((t) => (
              <Tile key={t.testId} {...t} />
            ))}
          </section>
          <HowCounted items={[...outcomeTiles, ...activityTiles]} />
        </div>

        {/* 2. Week by week. Messages and reminders are totals only, never who or what. */}
        <section className={styles.group} aria-labelledby="weeks-h">
          <h2 id="weeks-h" className={styles.h2}>
            Week by week
          </h2>
          <div className={styles.grid}>
            <Card
              title="Memories in BAB"
              span="s6"
              sub={
                <>
                  <strong className={styles.bigInline} data-testid="growth-live" title={`Memories live in BAB now, whenever they were saved. ${LEAVE_BAB}`}>
                    {formatCount(growth.live)}
                  </strong>{" "}
                  {growth.lastMonth > 0 && (
                    <span className={styles.chip} title={`Memories saved in the last ${MONTH_DAYS} days that are still in BAB now.`} data-testid="growth-month">
                      +{formatCount(growth.lastMonth)} saved this month, still in BAB
                    </span>
                  )}
                </>
              }
            >
              {growth.points.length < 2 ? (
                <Empty>{growth.live === 0 ? "No memories yet." : "A trend shows from the second week."}</Empty>
              ) : (
                <>
                  <AreaLine
                    testId="chart-growth"
                    label={`Live memories by the week they were saved, ${dayMonth(growth.points[0].week)} to now: ${formatCount(growth.live)}`}
                    data={growthData}
                  />
                  <NumbersTable
                    label="Memories in BAB, numbers per week"
                    head={["Week of", "In BAB", "From that week"]}
                    rows={growthData.map((d) => [d.label, ...d.tip.lines.map((l) => l.value)])}
                  />
                </>
              )}
            </Card>

            <Card title="Activity per week" span="s6" legend={activityTotal === 0 ? undefined : SERIES.activity}>
              {activityTotal === 0 ? (
                <Empty>No saves, searches or reactions yet.</Empty>
              ) : (
                <>
                  <GroupedColumns
                    testId="chart-activity"
                    label={`Saves, searches and helpful reactions per week, last ${plural(shown.length, "week")}`}
                    series={SERIES.activity}
                    data={activityData}
                  />
                  <NumbersTable
                    label="Activity, numbers per week"
                    head={["Week of", "Saves", "Searches", "Found helpful"]}
                    rows={shown.map((w) => [dayMonth(w.week), formatCount(w.saves), formatCount(w.searches), formatCount(w.reactions)])}
                  />
                </>
              )}
            </Card>

            <Card
              title="Weekly active people"
              span="s6"
              legend={peopleTotal === 0 ? undefined : SERIES.people}
              sub={
                <span className={styles.chip} title="Different people whose agent or browser used BAB in the last 12 months, each counted once." data-testid="people-total">
                  {plural(totals.people, "person", "people")} in 12 months
                </span>
              }
            >
              {peopleTotal === 0 ? (
                <Empty>No activity yet.</Empty>
              ) : (
                <>
                  <StackedColumns
                    testId="chart-people"
                    label={`Distinct active people per week, returning and new, last ${plural(shown.length, "week")}`}
                    series={SERIES.people}
                    data={peopleData}
                  />
                  <NumbersTable
                    label="Active people, numbers per week"
                    head={["Week of", "Returning", "New", "All"]}
                    rows={shown.map((w) => [dayMonth(w.week), formatCount(w.people - w.newPeople), formatCount(w.newPeople), formatCount(w.people)])}
                  />
                </>
              )}
            </Card>

            <Card
              id="messages"
              title="Messages per week"
              span="s6"
              legend={messagesTotal === 0 ? undefined : SERIES.messages}
              sub={
                <span className={styles.chip} title="Messages sent through BAB in the last 12 months, by agents or in the browser." data-testid="messages-total">
                  {plural(messagesTotal, "message")} in 12 months
                </span>
              }
            >
              {messagesTotal === 0 ? (
                <Empty>No messages yet.</Empty>
              ) : (
                <>
                  <GroupedColumns
                    testId="chart-messages"
                    label={`Messages and conversations per week, last ${plural(shownMessages.length, "week")}`}
                    series={SERIES.messages}
                    data={messagesData}
                  />
                  <NumbersTable
                    label="Messages, numbers per week"
                    testId="messages-table"
                    head={["Week of", "Messages", "Conversations", "Senders"]}
                    rows={shownMessages.map((w) => [dayMonth(w.week), formatCount(w.messages), formatCount(w.conversations), formatCount(w.senders)])}
                  />
                </>
              )}
            </Card>

            <Card title="Reminders" span="s12" sub="Last 12 months, totals only" id="reminders">
              {remindersTotal === 0 ? (
                <Empty>No reminders yet.</Empty>
              ) : (
                <TrendCells label="Reminders set, done, snoozed and dropped per week, last 12 months" cells={reminderCells} weeks={shownReminders.map((w) => weekOf(w.week))} />
              )}
            </Card>
          </div>
        </section>

        {/* 3. What's in BAB, what helps and what is missing */}
        <section className={styles.group} aria-labelledby="contents-h">
          <h2 id="contents-h" className={styles.h2}>
            What&apos;s in BAB
          </h2>
          <div className={styles.grid}>
            <div className={styles.cardColumn}>
              <Card title="By kind" span="s12">
                {kindTotal === 0 ? <Empty>No memories yet.</Empty> : <HBars label="Live memories by kind" rows={kindRows} />}
              </Card>
              <Card
                title="Standing"
                span="s12"
                sub={
                  <span title="Strong and fair memories have enough helpful reactions and confirmations. Low so far: few or no reactions yet, not-helpful votes or flags that outweigh them, or a level lost after 180 days without a check.">
                    {contents.standingRead >= STANDING_SAMPLE_MAX ? `Newest ${formatCount(STANDING_SAMPLE_MAX)}` : "From colleagues' reactions"}
                  </span>
                }
              >
                {standingTotal === 0 ? (
                  <Empty>No memories yet.</Empty>
                ) : (
                  <>
                    <StackedBar
                      label={`Standing of live memories: ${contents.standing.strong} strong, ${contents.standing.fair} fair, ${contents.standing.weak} low so far`}
                      segments={[
                        { key: "strong", name: "Strong", n: contents.standing.strong, className: styles.bg1Strong },
                        { key: "fair", name: "Fair", n: contents.standing.fair, className: styles.bg1 },
                        { key: "weak", name: "Low so far", n: contents.standing.weak, className: styles.bgMuted },
                      ]}
                    />
                    <p className={styles.explain}>A new memory starts low. Helpful reactions and checks by colleagues&apos; agents raise it.</p>
                  </>
                )}
              </Card>
            </div>
            <Card
              title="Top projects"
              span="s6"
              sub={
                report.generalCount > 0 && (
                  <Link href={`/memory?project=${GENERAL_PROJECT_KEY}`} title={`Company-wide, no project: ${plural(report.generalCount, "live memory", "live memories")}`}>
                    {formatCount(report.generalCount)} more without a project
                  </Link>
                )
              }
            >
              {projectRows.length === 0 ? <Empty>No memories with a project yet.</Empty> : <HBars label="Live memories by project" rows={projectRows} />}
            </Card>

            <Card title="Most helpful" span={maintainer ? "s7" : "s12"} sub="Last 12 months">
              {report.topHelpful.length === 0 ? (
                <Empty>No helpful reactions in the last 12 months.</Empty>
              ) : (
                <ol className={`${styles.top} ${maintainer ? "" : styles.top2}`} data-testid="top-helpful">
                  {report.topHelpful.map((h, i) => (
                    <li
                      key={h.id}
                      className={styles.topItem}
                      title={`${plural(h.helpful, "helpful")}, ${plural(h.kudos, "kudos", "kudos")}, ${plural(h.confirm, "confirm")}`}
                    >
                      <span className={styles.rank}>{i + 1}</span>
                      <div className={styles.topBody}>
                        <Link href={`/memory/${h.id}`} className={styles.topTitle}>
                          {h.title}
                        </Link>
                        <i className={`${styles.topBar} ${styles.bg1}`} style={{ width: `${Math.max(1.5, Math.round((h.total / helpfulMax) * 100))}%` }} />
                      </div>
                      <span className={styles.topCount}>{formatCount(h.total)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
            {maintainer && (
              <Card title="Searches with no good match" span="s5" sub={searchSub(outcomes)}>
                {outcomes.noGoodQueries.length === 0 ? (
                  <Empty>No search with text has come back empty or weak yet.</Empty>
                ) : (
                  <>
                    <ol className={styles.zeroList} data-testid="zero-queries">
                      {outcomes.noGoodQueries.map((q) => (
                        <li
                          key={q.query}
                          className={styles.zeroItem}
                          title={`${plural(q.n, "time")} by ${plural(q.people, "person", "people")}, last ${dayMonth(parseDbTime(q.last))}: ${q.kind === "weak" ? "only weak matches" : "nothing found"}`}
                        >
                          <span className={styles.zeroQuery}>{q.query}</span>
                          <span className={styles.zeroCount}>{plural(q.people, "person", "people")}</span>
                          <span className={styles.zeroMeta} data-kind={q.kind}>
                            {q.kind}, {plural(q.n, "time")}, last {dayMonth(parseDbTime(q.last))}
                          </span>
                        </li>
                      ))}
                    </ol>
                    <p className={styles.explain}>What several people look for is worth a memory.</p>
                  </>
                )}
              </Card>
            )}
          </div>
        </section>

        {/* 4. Who writes */}
        <section className={styles.group} aria-labelledby="writers-h">
          <h2 id="writers-h" className={styles.h2}>
            Who writes
          </h2>
          <div className={styles.grid}>
            <Card title="Teams" span="s12" sub="By team tag">
              {teamRows.length === 0 ? (
                <Empty>No memories saved in these weeks.</Empty>
              ) : (
                <table
                  className={`${styles.heat} ${hasHeatNumbers ? "" : styles.heatDense} ${teams.length > HEAT_PHONE_WEEKS ? styles.heatMany : ""}`}
                  style={{ "--weeks": teams.length } as CSSProperties}
                  aria-label="Live memories and distinct authors per week, by team tag"
                >
                  <thead>
                    <tr>
                      <th className={styles.heatTeam}>
                        <span className={styles.srOnly}>Team</span>
                      </th>
                      <th scope="col" className={styles.heatLive}>
                        In BAB
                      </th>
                      <th scope="colgroup" colSpan={teams.length}>
                        People who saved, per week
                      </th>
                    </tr>
                    <tr>
                      <td />
                      <td />
                      {teams.map((w, i) => (
                        <th key={w.week} scope="col" title={weekOf(w.week)}>
                          <span className={months[i] === null ? styles.srOnly : months[i] === "wide" ? styles.monthWide : undefined}>
                            {months[i] === null ? dayMonth(w.week) : dayMonth(w.week).split(" ")[1]}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {teamRows.map((r) => (
                      <tr key={r.tag || "_none"}>
                        <th scope="row" className={styles.heatTeam} title={r.title}>
                          {r.tag ? <Link href={`/memory?tag=${encodeURIComponent(r.tag)}`}>{r.name}</Link> : r.name}
                        </th>
                        <td className={styles.heatLive} title={r.title}>
                          <Bar n={r.live} max={liveMax} muted={r.tag === ""} />
                        </td>
                        {r.counts.map((c, i) => {
                          // The fill stops at half strength, so the navy number on it is always 5 to 1 or better.
                          const share = c === 0 ? 0 : 0.12 + 0.38 * (c / heatMax);
                          return (
                            <td
                              key={teams[i].week}
                              className={c === 0 ? styles.heatZero : styles.heatCell}
                              style={c === 0 ? undefined : { background: `color-mix(in srgb, var(--u-s1-strong) ${Math.round(share * 100)}%, var(--u-surface))` }}
                              title={`${r.name}, ${weekOf(teams[i].week).toLowerCase()}: ${plural(c, "author")}`}
                            >
                              {hasHeatNumbers ? (c === 0 ? "·" : c) : null}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card
              title="Models"
              span="s12"
              sub={
                modelsTotal === 0 ? (
                  <Since />
                ) : (
                  <>
                    <strong className={styles.bigInline} data-testid="models-stated">
                      {pct(modelsStated, modelsTotal)}
                    </strong>
                    <span className={styles.since} title={`${formatCount(modelsStated)} of ${plural(modelsTotal, "memory", "memories")} saved since ${dayMonth(USAGE_COLLECTING_SINCE)} name the model that wrote them`}>
                      name their model, <Since />
                    </span>
                  </>
                )
              }
            >
              {modelRows.length === 0 ? (
                <Empty>No memories saved since {dayMonth(USAGE_COLLECTING_SINCE)}.</Empty>
              ) : (
                <HBars label={`Memories saved since ${dayMonth(USAGE_COLLECTING_SINCE)}, by model`} rows={modelRows} columns={2} />
              )}
            </Card>
          </div>
        </section>

        {/* 5. Upkeep: what needs care now, then what was cleaned */}
        <section className={styles.group} aria-labelledby="upkeep-h">
          <h2 id="upkeep-h" className={styles.h2}>
            Upkeep
          </h2>
          <div className={styles.minis}>
            {upkeepTiles.map((t) => (
              <MiniTile key={t.testId} {...t} />
            ))}
          </div>
          <div className={styles.grid}>
            <Card title="Clean-up" span="s12" sub="Last 12 months" id="cleanup">
              {cleanupTotal === 0 ? (
                <Empty>No clean-up in these weeks.</Empty>
              ) : (
                <TrendCells label="Memory clean-up per week, last 12 months" cells={cleanupCells} weeks={cleanup.map((w) => weekOf(w.week))} />
              )}
            </Card>
          </div>
          <HowCounted items={[...upkeepTiles, ...cleanupCells.map((c) => ({ label: c.label, how: c.title }))]} />
        </section>

        {/* 6. Users, maintainers only. A demo has no sign-in, so it shows a note instead of the directory. */}
        {demoMode() && !usersPage && (
          <section id="users" className={styles.group} aria-labelledby="users-h">
            <h2 id="users-h" className={styles.h2}>People</h2>
            <div className="empty-state">
              <p>The people list and the health detail stay private. This demo shows the shared totals only.</p>
            </div>
          </section>
        )}
        {usersPage && (
        <section id="users" className={`${styles.group} ${styles.users}`} aria-labelledby="users-h">
          <h2 id="users-h" className={styles.h2}>
            Users <span className={styles.h2Note}>{plural(usersPage.total, "person", "people")}</span>
          </h2>
          <div className={styles.tableWrap}>
            <table className={styles.table} aria-label="Users">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Team</th>
                  <th>Contact for</th>
                  <th>Last seen</th>
                  <th className={`${styles.num} ${styles.numWrap}`} title="Memories this person saved that are not deleted.">
                    Memories saved
                  </th>
                  <th className={`${styles.num} ${styles.numWrap}`} title="Memories by someone else this person marked helpful or gave kudos. Searches do not record who read what, so a memory used without a reaction is not counted.">
                    Memories used
                  </th>
                  <th className={`${styles.num} ${styles.numWrap}`} title="Messages this person sent or received through BAB, all time. Counts only, never the text.">
                    Messages exchanged
                  </th>
                  <th className={`${styles.num} ${styles.numWrap}`} title="Threads with a message from or to this person, all time.">
                    Conversations
                  </th>
                </tr>
              </thead>
              <tbody>
                {usersPage.users.length === 0 && (
                  <tr>
                    <td colSpan={9}>No users yet.</td>
                  </tr>
                )}
                {usersPage.users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.name ?? u.id}</td>
                    <td className={styles.wide}>{u.email ?? "-"}</td>
                    <td>{u.home_team ? teamLabel(u.home_team) : "-"}</td>
                    <td>{(areaCounts?.get(u.id) ?? []).map((a) => a.area).join(", ") || "-"}</td>
                    <td className={styles.nowrap}>{parseDbTime(u.last_seen_at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC</td>
                    <td className={styles.num}>{memoryCounts[u.id] ?? 0}</td>
                    <td className={styles.num}>{userCounts[u.id]?.used ?? 0}</td>
                    <td className={styles.num} title={`${formatCount(userCounts[u.id]?.sent ?? 0)} sent, ${formatCount(userCounts[u.id]?.received ?? 0)} received`}>
                      {formatCount((userCounts[u.id]?.sent ?? 0) + (userCounts[u.id]?.received ?? 0))}
                    </td>
                    <td className={styles.num}>{formatCount(userCounts[u.id]?.conversations ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {usersPage.pages > 1 && (
            <nav className={styles.pager} aria-label="Users pages" data-testid="users-pager">
              {usersPage.page > 1 ? (
                <Link href={`/usage?users=${usersPage.page - 1}#users`} rel="prev">
                  Previous
                </Link>
              ) : (
                <span aria-disabled="true">Previous</span>
              )}
              <span>
                Page {usersPage.page} of {usersPage.pages}
              </span>
              {usersPage.page < usersPage.pages ? (
                <Link href={`/usage?users=${usersPage.page + 1}#users`} rel="next">
                  Next
                </Link>
              ) : (
                <span aria-disabled="true">Next</span>
              )}
            </nav>
          )}
        </section>
        )}

        {/* 7. Health, maintainers only */}
        {maintainer && (
        <section id="health" className={styles.card} aria-labelledby="health-h">
          <header className={styles.cardHead}>
            <h2 id="health-h" className={styles.cardTitle}>
              Health
            </h2>
          </header>
          <div className={styles.healthStats}>
            <div
              className={styles.stat}
              title={`A Stop nudge counts as followed when the same person calls bab_learn within ${NUDGE_FOLLOW_MINUTES} minutes.`}
            >
              <span className={styles.statLabel}>
                Stop-nudge conversion <Since />
              </span>
              {nudges === 0 ? (
                <span className={styles.statEmpty}>No nudges yet</span>
              ) : (
                <>
                  <span className={styles.statValue} data-testid="tile-conversion">
                    {pct(followed, nudges)}
                  </span>
                  <span className={styles.statFoot}>
                    {formatCount(followed)} of {plural(nudges, "nudge")}
                  </span>
                </>
              )}
            </div>
            <div
              className={styles.stat}
              title={`A loop is more than ${IDENTIFY_LOOP_THRESHOLD} bab_identify calls from one device or connection in a day. ${formatCount(identifies)} identify calls, ${formatCount(rememberedNone)} remembered none.${report.refusalsByReason.length ? ` Refused: ${report.refusalsByReason.map((r) => `${r.reason} ${r.n}`).join(", ")}.` : ""}`}
            >
              <span className={styles.statLabel}>
                Identify problems <Since />
              </span>
              <span className={styles.statValue} data-testid="tile-identify">
                {formatCount(loops + refused)}
              </span>
              <span className={styles.statFoot}>
                {plural(loops, "loop")}, {formatCount(refused)} refused
              </span>
            </div>
            <div className={styles.stat} title="bab_learn saves the duplicate guard refused (409), in these weeks.">
              <span className={styles.statLabel}>Duplicates caught</span>
              <span className={styles.statValue} data-testid="tile-duplicates">
                {formatCount(duplicates)}
              </span>
              <span className={styles.statFoot}>
                {pct(duplicates, stored + duplicates) ? `${pct(duplicates, stored + duplicates)} of save attempts` : "No saves yet"}
              </span>
            </div>
            <div className={styles.stat} title="Flagged standards and decisions, and protected memories marked not helpful, that only a maintainer can keep, change or retire.">
              <span className={styles.statLabel}>Flags waiting</span>
              <span className={styles.statValue}>{formatCount(flags)}</span>
              <span className={styles.statFoot}>{flags === 0 ? "Nothing to decide" : "For a maintainer"}</span>
            </div>
          </div>

          {flags > 0 && (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Flagged</th>
                      <th>Kind</th>
                      <th>Author</th>
                      <th>Last flagged</th>
                      <th className={styles.num}>Flaggers</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.flagged.map((f) => (
                      <tr key={f.id}>
                        <td className={styles.wide}>
                          <Link href={`/memory/${f.id}`}>{f.title}</Link>
                        </td>
                        <td>{f.kind}</td>
                        <td>
                          <Link href={`/memory?author=${encodeURIComponent(f.authorId)}`}>{nameOf(f.authorId)}</Link>
                        </td>
                        <td className={styles.nowrap}>{dayMonth(parseDbTime(f.flaggedAt))}</td>
                        <td className={styles.num}>{f.flaggers}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
          )}

          {loops > 0 && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className={styles.caption}>bab_identify loops, newest first</caption>
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Identified as</th>
                    <th>Grouped by</th>
                    <th className={styles.num}>Calls</th>
                  </tr>
                </thead>
                <tbody>
                  {report.identifyLoops.map((l) => (
                    <tr key={`${l.day}-${l.by}-${l.who}`}>
                      <td className={styles.nowrap}>{l.day}</td>
                      <td className={styles.wide}>
                        {l.who.includes("@") ? <Link href={`/memory?author=${encodeURIComponent(l.who)}`}>{l.who}</Link> : l.who}
                      </td>
                      <td>{l.by}</td>
                      <td className={styles.num}>{l.calls}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        )}
      </div>
    </Shell>
  );
}

export const dynamic = "force-dynamic";
