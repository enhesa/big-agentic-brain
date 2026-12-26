import Link from "next/link";
import { notFound } from "next/navigation";
import Markdown from "@/app/components/Markdown";
import Shell from "@/app/components/shell/Shell";
import { getViewer } from "@/lib/notify-auth";
import { auditRequest } from "@/lib/request-audit";
import { REVIEW_LISTS, reviewQueue, type OpenFlag, type ReviewItem, type ReviewList } from "@/lib/trust";
import { mayReview, reviewListOf, reviewMessage, REVIEW_NOTE_MAX, REVIEW_OK_CODES, rightAction } from "@/lib/review-web";
import { evidenceLine } from "@/lib/evidence";
import { RECHECK_NOTE_MAX, waitingFor, type CheckItem } from "@/lib/checks";
import { recheckMessage, RECHECK_OK_CODES } from "@/lib/recheck-web";
import { ageInfo } from "@/lib/learnings";
import { formatAge, formatRelativeTime } from "@/lib/relative-time";
import styles from "../memory.module.css";

type Query = { review?: string | string[]; check?: string | string[]; list?: string | string[] };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const count = (n: number) => n.toLocaleString("en-US");
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const reads = (n: number) => (n === 0 ? "No agent read it yet." : `Agents read it on ${days(n)}.`);

/** About how many lines a text takes on a wide screen. A line of code scrolls instead of wrapping, and a link does not show its address. */
function linesOf(body: string): number {
  let code = false;
  let lines = 0;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) code = !code;
    else lines += code ? 1 : Math.max(1, Math.ceil(line.replace(/\]\([^)]*\)/g, "]").length / 80));
  }
  return lines;
}
/** Such a text shows its start, with the rest one click away. */
const isLong = (body: string) => linesOf(body) > 20;

/** Each maintainer list: its tab, what is in it, and what an empty one means. */
const LISTS: Record<ReviewList, { tab: string; hint: string; empty: string }> = {
  flagged: {
    tab: "Flagged",
    hint: "A colleague or their agent says these are wrong or stale. The reason is under each title. Newest flag first.",
    empty: "No open flags. A memory shows here, with the reason, when someone flags it.",
  },
  due: {
    tab: "Due a check",
    hint: "Older than their check window, and nobody but the author checked them in that time. What agents read most comes first.",
    empty: "Nothing is due a check.",
  },
  unchecked: {
    tab: "Never checked",
    hint: "Nobody but the author has checked these. What agents read most comes first: a mistake there does the most harm. Your own are not here: a colleague checks those.",
    empty: "Nothing here waits for your check. Your own memories are not here: a colleague checks those.",
  },
};

/**
 * The review page. For anyone signed in: "Waiting for you", the business facts BAB asks this person
 * to check (Is this still true?), with Yes, No, Not sure, Let agents check this and Ask me later
 * (lib/recheck-web.ts, lib/checks.ts). For maintainers also three lists of memories a person may want
 * to look at (lib/trust.ts reviewQueue), one list at a time (?list=). The first memory is open: why it
 * is there, its text, and two buttons that need a note (lib/review-web.ts). Optional: flags, the sweeps
 * and the trust labels work without it. A 404 for anyone not signed in.
 */
export default async function ReviewPage({ searchParams }: { searchParams?: Promise<Query> }) {
  const viewer = await getViewer();
  await auditRequest({ actor: viewer?.actor ?? null, method: "GET", path: "/memory/review", via: "ui" });
  if (!viewer) notFound();
  const maintainer = mayReview(viewer.ownerId);
  const query = (await searchParams) ?? {};
  const message = maintainer ? reviewMessage(one(query.review)) : null;
  const checkNote = recheckMessage(one(query.check));
  const queue = maintainer ? reviewQueue(viewer.ownerId) : null;
  const waiting = waitingFor(viewer.ownerId);
  const list = queue ? (reviewListOf(one(query.list)) ?? REVIEW_LISTS.find((l) => queue[l].total > 0) ?? "flagged") : null;

  const waitingItem = (i: CheckItem) => (
    <li key={i.id} className={styles.reviewItem}>
      <p className={styles.reviewTitle}>
        <Link href={`/memory/${i.id}`} className={styles.link}>
          {i.title}
        </Link>
        {i.kind !== "learning" ? <span className={styles.kindBadge}>{i.kind}</span> : null}
      </p>
      {/* JSX text only: memory text is written by any agent. */}
      <p className={styles.checkText}>{i.text}</p>
      {i.truncated ? (
        <p className={styles.commentMeta}>
          <Link href={`/memory/${i.id}`} className={styles.link}>
            Read the whole memory
          </Link>
        </p>
      ) : null}
      <p className={styles.commentMeta}>
        {i.reason === "followUp"
          ? `You answered ${i.lastAnswer === "no" ? "No" : "Not sure"}. It waits for a fix: your agent can find the new version, or retire it from its page.`
          : `${i.own ? "You wrote this. " : ""}Last checked ${i.checkedDaysAgo} days ago. ${reads(i.readDays)}`}
      </p>
      {i.reason === "due" ? (
        <form method="post" action={`/memory/${encodeURIComponent(i.id)}/recheck`} className={styles.reviewForm}>
          <label htmlFor={`check-note-${i.id}`} className={styles.reactLabel}>
            {i.own ? "Note (optional)" : "Note (where you checked; needed for Yes)"}
          </label>
          <input id={`check-note-${i.id}`} name="note" maxLength={RECHECK_NOTE_MAX} className={styles.commentInput} />
          <div className={styles.reactRow}>
            <button type="submit" name="answer" value="yes" className={`${styles.reactBtn} ${styles.reactBtnMain}`}>
              Yes, still true
            </button>
            <button type="submit" name="answer" value="no" className={styles.reactBtn}>
              No
            </button>
            <button type="submit" name="answer" value="unsure" className={styles.reactBtn}>
              Not sure
            </button>
            <button type="submit" name="answer" value="agent" className={styles.reactBtn}>
              Let agents check this
            </button>
            <button type="submit" name="answer" value="later" className={styles.reactBtn}>
              Ask me later
            </button>
          </div>
        </form>
      ) : null}
    </li>
  );

  /** What a colleague said against it. JSX text only: any agent writes a note. */
  const reason = (f: OpenFlag, key: number) => (
    <li key={key}>
      <p className={styles.flagNote}>{f.note ?? "No reason was given."}</p>
      {f.evidence ? <p className={styles.commentMeta}>{`Evidence: ${evidenceLine(f.evidence)}`}</p> : null}
      <p className={styles.commentMeta}>{`${f.by}, ${formatRelativeTime(f.at)}`}</p>
    </li>
  );

  const reviewItem = (i: ReviewItem, n: number) => (
    <li key={i.id}>
      <details open={n === 0} className={styles.reviewItem}>
        <summary className={styles.reviewSummary}>
          <span className={styles.reviewTitle}>
            {i.title}
            {i.kind !== "learning" ? <span className={styles.kindBadge}>{i.kind}</span> : null}
          </span>
          {i.flags[0]?.note ? <span className={styles.reviewReason}>{i.flags[0].note}</span> : null}
          <span className={styles.reviewMeta}>
            {`By ${i.authorName}, saved ${formatAge(ageInfo({ created_at: i.createdAt, expires_at: null }).ageDays)}. ${reads(i.readDays)}`}
          </span>
        </summary>
        <div className={styles.reviewOpen}>
          {i.flags.length > 0 ? (
            <>
              <h3>{i.flags.length === 1 ? "Why it is flagged" : `Why it is flagged (${i.flags.length})`}</h3>
              <ul className={styles.flagList}>{i.flags.map(reason)}</ul>
            </>
          ) : null}
          <h3>What the memory says</h3>
          <div className={styles.longText}>
            <Markdown source={i.body} className={styles.reviewBody} />
            {/* Holds only its summary: the stylesheet shows the whole text while it is open. */}
            {isLong(i.body) ? (
              <details className={styles.showAll}>
                <summary>
                  <span className={styles.whenShut}>Show the whole text</span>
                  <span className={styles.whenOpen}>Show less</span>
                </summary>
              </details>
            ) : null}
          </div>
          <p className={styles.commentMeta}>
            {`Trust: ${i.trust.label}. `}
            <Link href={`/memory/${i.id}`} className={styles.link}>
              Open its page
            </Link>
          </p>
          <form method="post" action={`/memory/${encodeURIComponent(i.id)}/review`} className={styles.reviewForm}>
            <input type="hidden" name="list" value={list!} />
            <label htmlFor={`note-${i.id}`} className={styles.reactLabel}>
              Note (where you checked, or why)
            </label>
            <input id={`note-${i.id}`} name="note" maxLength={REVIEW_NOTE_MAX} required className={styles.commentInput} />
            <div className={styles.reactRow}>
              <button type="submit" name="action" value={rightAction(i, viewer.ownerId)} className={`${styles.reactBtn} ${styles.reactBtnMain}`}>
                It is right
              </button>
              <button type="submit" name="action" value="retire" className={styles.reactBtn}>
                Retire it
              </button>
            </div>
          </form>
        </div>
      </details>
    </li>
  );

  const waitingSection = (
    <section className={styles.reviewSection} aria-labelledby="waiting">
      <h2 id="waiting">{`Waiting for you (${waiting.length})`}</h2>
      {waiting.length === 0 ? (
        <p className={styles.reactHint}>Nothing waits for you. BAB asks you here about business facts that agents still use.</p>
      ) : (
        <>
          <p className={styles.reactHint}>Is this still true? Read the text and answer. Nothing changes a business fact without a person&apos;s OK.</p>
          <ol className={styles.reviewList}>{waiting.map(waitingItem)}</ol>
        </>
      )}
    </section>
  );
  // An empty list does not stand above a full one.
  const waitingLast = waiting.length === 0 && queue !== null;

  return (
    <Shell>
      <div className={styles.detail}>
        <Link href="/memory" className={styles.back}>
          ← Memory
        </Link>
        <h1 className="page-title">Review memories</h1>
        <p className="page-lede">Agents fix what breaks. People check what can&apos;t break, so old answers do not spread.</p>
        {checkNote ? (
          <p role="status" className={RECHECK_OK_CODES.includes(checkNote.code) ? styles.reactOk : styles.reactNote}>
            {checkNote.text}
          </p>
        ) : null}
        {waitingLast ? null : waitingSection}
        {queue && list ? (
          <section className={styles.reviewSection} aria-labelledby="queue">
            <h2 id="queue">For maintainers</h2>
            <nav className={styles.reviewTabs} aria-label="Lists for maintainers">
              {REVIEW_LISTS.map((l) => (
                <Link key={l} href={`/memory/review?list=${l}#queue`} aria-current={l === list ? "page" : undefined} className={styles.reviewTab}>
                  {LISTS[l].tab} <span className={styles.reviewCount}>{count(queue[l].total)}</span>
                </Link>
              ))}
            </nav>
            {message ? (
              <p role="status" className={REVIEW_OK_CODES.includes(message.code) ? styles.reactOk : styles.reactNote}>
                {message.text}
              </p>
            ) : null}
            {queue[list].total === 0 ? (
              <p className={styles.reviewNone}>{LISTS[list].empty}</p>
            ) : (
              <>
                <p className={styles.reactHint}>{LISTS[list].hint}</p>
                <ol className={styles.reviewList}>{queue[list].items.map(reviewItem)}</ol>
                <p className={styles.reviewMore}>
                  {queue[list].total > queue[list].items.length
                    ? `The first ${queue[list].items.length} of ${count(queue[list].total)}. The next ones move up as you decide. `
                    : ""}
                  Right but badly worded, or partly wrong? Ask your agent to correct it: the new version replaces the old one.
                </p>
              </>
            )}
          </section>
        ) : null}
        {waitingLast ? waitingSection : null}
      </div>
    </Shell>
  );
}

export const dynamic = "force-dynamic";
