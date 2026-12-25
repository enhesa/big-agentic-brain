import type { Metadata } from "next";
import Shell from "@/app/components/shell/Shell";
import { getSessionUser } from "@/lib/session";
import { auditRequest } from "@/lib/request-audit";
import { CHANGELOG, type ChangelogEntry } from "@/lib/changelog";
import OpenDay from "./OpenDay";
import styles from "./changelog.module.css";

export const metadata: Metadata = {
  title: "News — Big Agentic Brain",
  description: "What changed in BAB, by date.",
};

/** The newest days stand in full. Older ones are folded by month: the whole list is some hundred lines long. */
const DAYS_IN_FULL = 7;
/** A day with many changes shows this many, and the others behind a fold. */
const LINES_IN_FULL = 8;

function parts(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  const fmt = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  return {
    day: fmt({ day: "numeric" }),
    month: fmt({ month: "long" }),
    weekday: fmt({ weekday: "long" }),
    year: fmt({ year: "numeric" }),
  };
}

/** "Today" / "Yesterday" for the two most recent days, in UTC like the dates themselves. */
function relative(iso: string, now: Date): string | null {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const days = Math.round((today - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : null;
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The older days, one group per month, newest first. */
function byMonth(entries: ChangelogEntry[]): { month: string; entries: ChangelogEntry[] }[] {
  const months: { month: string; entries: ChangelogEntry[] }[] = [];
  for (const entry of entries) {
    const month = entry.date.slice(0, 7);
    if (months[months.length - 1]?.month !== month) months.push({ month, entries: [] });
    months[months.length - 1].entries.push(entry);
  }
  return months;
}

function Lines({ changes }: { changes: string[] }) {
  return (
    <ul className={styles.changes}>
      {changes.map((change) => (
        <li key={change}>{change}</li>
      ))}
    </ul>
  );
}

/** One day: its date, its title and what changed. `inMonth`: under a month's heading, so the title is one level down. */
function Day({ entry, now, latest = false, inMonth = false }: { entry: ChangelogEntry; now: Date; latest?: boolean; inMonth?: boolean }) {
  const p = parts(entry.date);
  const rel = relative(entry.date, now);
  const Title = inMonth ? "h3" : "h2";
  // Never a fold for one or two lines: the fold itself takes a line.
  const shown = entry.changes.length > LINES_IN_FULL + 2 ? LINES_IN_FULL : entry.changes.length;
  const rest = entry.changes.slice(shown);
  return (
    <li id={entry.date} className={`${styles.entry} ${latest ? styles.latest : ""}`}>
      <div className={styles.dateRow}>
        <a href={`#${entry.date}`} className={styles.dateLink} title="Link to this day">
          <time className={styles.date} dateTime={entry.date}>
            <span className={styles.day}>{p.day}</span>
            <span className={styles.monthYear}>
              <span className={styles.month}>{p.month}</span>
              <span className={styles.weekday}>
                {p.weekday} · {p.year}
              </span>
            </span>
          </time>
        </a>
        {rel && <span className={styles.rel}>{rel}</span>}
      </div>
      <div className={styles.body}>
        <Title className={styles.title}>{entry.title}</Title>
        <Lines changes={entry.changes.slice(0, shown)} />
        {rest.length > 0 && (
          <details className={styles.restOfDay}>
            <summary className={styles.fold}>{count(rest.length, "more change")}</summary>
            <Lines changes={rest} />
          </details>
        )}
      </div>
    </li>
  );
}

export default async function ChangelogPage() {
  // Read-only page: no identity required, see app/memory/page.tsx.
  const actor = await getSessionUser();
  await auditRequest({ actor, method: "GET", path: "/changelog", via: "ui" });

  const now = new Date();
  const newest = CHANGELOG.slice(0, DAYS_IN_FULL);
  const months = byMonth(CHANGELOG.slice(DAYS_IN_FULL));

  return (
    <Shell>
      <header className={styles.header}>
        <h1 className="page-title">News</h1>
        <p className="page-lede">What changed in BAB, newest first.</p>
      </header>
      <ol className={styles.list}>
        {newest.map((entry, i) => (
          <Day key={entry.date} entry={entry} now={now} latest={i === 0} />
        ))}
      </ol>
      {months.length > 0 && (
        <section className={styles.months} aria-label="Older news">
          {months.map(({ month, entries }) => {
            const p = parts(`${month}-01`);
            const begun = newest[newest.length - 1]?.date.startsWith(month);
            return (
              <details key={month} className={styles.monthFold}>
                <summary className={styles.fold}>
                  <h2 className={styles.monthTitle}>
                    {begun ? "Earlier in " : ""}
                    {p.month} {p.year}
                  </h2>
                  <span className={styles.monthCount}>
                    {count(entries.length, "day")}, {count(entries.reduce((n, e) => n + e.changes.length, 0), "change")}
                  </span>
                </summary>
                <ol className={styles.list}>
                  {entries.map((entry) => (
                    <Day key={entry.date} entry={entry} now={now} inMonth />
                  ))}
                </ol>
              </details>
            );
          })}
        </section>
      )}
      <OpenDay />
    </Shell>
  );
}

export const dynamic = "force-dynamic";
