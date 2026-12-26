import Shell from "@/app/components/shell/Shell";
import LinkBrowserNotice from "@/app/components/LinkBrowserNotice";
import { getSessionUser, pendingProxyLinkUser } from "@/lib/session";
import ReminderBody from "./ReminderBody";
import LocalTime from "./LocalTime";
import { auditRequest } from "@/lib/request-audit";
import {
  ownerIdFor,
  remindersFor,
  formatDueDate,
  dueState,
  type DueState,
  type OpenGroup,
  type ReminderGroups,
} from "@/lib/reminders-view";
import { formatRelativeTime } from "@/lib/relative-time";
import { toCalendarDate } from "@/lib/dates";
import type { TodoRow } from "@/lib/types";
import styles from "./reminders.module.css";

/**
 * Read-only. Reminders are private to their owner (see lib/todos.ts), so unlike
 * /memory or /usage this page needs a real, resolved identity before it can show
 * anything — see lib/reminders-view.ts's ownerIdFor() for how a SessionUser maps
 * to a todos.owner_id. With no such identity, the page shows one line and nothing
 * else: never a guess, never someone else's list.
 *
 * A viewer with an identity sees the list and nothing about browsers or devices: devices
 * handle identity now, and linking, unlinking and the device list live on /me/devices.
 * A trusted proxy viewer who is signed in but not yet linked
 * (production's short alias email, no proxy_links row) is a real person with no reminders
 * identity yet, not an absent one: that viewer gets the link card (app/components/LinkBrowserNotice.tsx)
 * to confirm who they are right here, alongside the privacy line (see lib/session.ts's
 * pendingProxyLinkUser()).
 */
export default async function RemindersPage({ searchParams }: { searchParams?: Promise<{ claim?: string | string[] }> } = {}) {
  const { claim } = (await searchParams) ?? {};
  const actor = await getSessionUser();
  await auditRequest({ actor, method: "GET", path: "/reminders", via: "ui" });

  const ownerId = ownerIdFor(actor);
  const proxy = ownerId ? null : await pendingProxyLinkUser();

  return (
    <Shell>
      <h1 className={styles.h1}>Reminders</h1>
      {ownerId ? (
        <RemindersList groups={remindersFor(ownerId)} />
      ) : (
        <>
          {proxy ? <LinkBrowserNotice proxy={proxy} then="you can see your reminders here" returnTo="/reminders" claim={claim} /> : null}
          <div className={`card ${styles.privacy}`}>
            <p>
              Reminders are private to their owner. Ask your agent to list yours with bab_remind.
            </p>
          </div>
        </>
      )}
    </Shell>
  );
}

function RemindersList({ groups }: { groups: ReminderGroups }) {
  const { overdue, dueSoon, later, done } = groups;
  const open = overdue.length + dueSoon.length + later.length;

  return (
    <>
      <p className={styles.subline}>
        {open === 0 ? "Nothing open" : `${open} open${overdue.length > 0 ? `, ${overdue.length} overdue` : ""}`}
      </p>
      {open === 0 ? (
        <div className={`card ${styles.empty}`}>
          <p className={styles.emptyTitle}>{done.length === 0 ? "No reminders yet" : "You are up to date"}</p>
          <p>
            Ask your agent: <em>remind me on Friday to renew the VPN certificate</em>. It shows up here, and your
            agent brings it up when it is due.
          </p>
        </div>
      ) : null}
      <ReminderGroup label="Overdue" group="overdue" items={overdue} />
      <ReminderGroup label="Due soon" group="dueSoon" items={dueSoon} />
      <ReminderGroup label="Later" group="later" items={later} />
      {/* Folded while something is open. With nothing open its lines are all there is to see. */}
      <ReminderGroup label="Done" group="done" items={done} collapsed={open > 0} />
    </>
  );
}

function ReminderGroup({
  label,
  group,
  items,
  collapsed = false,
}: {
  label: string;
  group: keyof ReminderGroups;
  items: TodoRow[];
  collapsed?: boolean;
}) {
  if (items.length === 0) return null;

  // A template string keeps this one text node; JSX would split it with comment markers.
  const heading = `${label} · ${items.length}`;
  const list =
    group === "done" ? (
      <DoneList items={items} />
    ) : (
      <ul className={styles.list}>
        {items.map((t) => (
          <ReminderCard key={t.id} t={t} group={group} />
        ))}
      </ul>
    );

  if (collapsed) {
    // Native disclosure: no JS, and the heading stays a real h2 for screen readers.
    return (
      <details className={styles.group}>
        <summary className={styles.summary}>
          <h2 className={styles.groupTitle}>{heading}</h2>
        </summary>
        {list}
      </details>
    );
  }

  return (
    <section className={styles.group}>
      <h2 className={`${styles.groupTitle} ${group === "overdue" ? styles.groupTitleOverdue : ""}`}>{heading}</h2>
      {list}
    </section>
  );
}

/** Finished reminders, one line each. What one said opens under its line. */
function DoneList({ items }: { items: TodoRow[] }) {
  const line = (t: TodoRow) => (
    <>
      <span className={styles.doneTitle}>{t.title}</span>
      <span className={styles.doneWhen}>{`done ${formatRelativeTime(t.updated_at)}`}</span>
    </>
  );
  return (
    <ul className={`card ${styles.doneList}`}>
      {items.map((t) => (
        <li key={t.id} data-state="done">
          {t.body ? (
            <details>
              <summary className={styles.doneRow}>{line(t)}</summary>
              <ReminderBody text={t.body} />
            </details>
          ) : (
            <div className={styles.doneRow}>{line(t)}</div>
          )}
        </li>
      ))}
    </ul>
  );
}

const CHIP_CLASS: Record<DueState, string> = {
  overdue: styles.chipOverdue,
  today: styles.chipToday,
  soon: styles.chipSoon,
  later: styles.chipLater,
};

function ReminderCard({ t, group }: { t: TodoRow; group: OpenGroup }) {
  const state = dueState(group, t.due_at);
  const updated = t.updated_at !== t.created_at;

  return (
    <li className={`card ${styles.card}`}>
      <h3 className={styles.title}>{t.title}</h3>
      <div className={styles.meta}>
        <span className={`${styles.chip} ${CHIP_CLASS[state]}`} data-state={state}>
          {formatDueDate(t.due_at, undefined, t.due_has_time === 1) ?? "No due date"}
        </span>
        {t.due_at ? (
          t.due_has_time === 1 ? (
            <LocalTime iso={t.due_at} />
          ) : (
            <time dateTime={toCalendarDate(t.due_at)}>{toCalendarDate(t.due_at)}</time>
          )
        ) : null}
        <span>Created {formatRelativeTime(t.created_at)}</span>
        {updated ? <span>Updated {formatRelativeTime(t.updated_at)}</span> : null}
      </div>
      {t.body ? <ReminderBody text={t.body} /> : null}
    </li>
  );
}

export const dynamic = "force-dynamic";
