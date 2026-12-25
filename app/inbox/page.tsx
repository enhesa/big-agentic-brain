import type { Metadata } from "next";
import { branding } from "@/lib/branding";
import { headers } from "next/headers";
import Link from "next/link";
import Shell from "@/app/components/shell/Shell";
import Avatar from "@/app/components/shell/Avatar";
import LinkBrowserNotice from "@/app/components/LinkBrowserNotice";
import ThreadTimeline from "@/app/conversations/ThreadTimeline";
import { auditRequest } from "@/lib/request-audit";
import { getViewer, type Viewer } from "@/lib/notify-auth";
import { pendingProxyLinkUser } from "@/lib/session";
import { buildHandoffLinks } from "@/lib/handoff";
import { publicOrigin } from "@/lib/origin";
import { formatRelativeTime } from "@/lib/relative-time";
import { inboxTitle } from "@/lib/inbox-live-state";
import { participantsOf, unreadCountFor } from "@/lib/messages";
import { deliveryFor, groupOutgoingStatus, outgoingStatus } from "@/lib/delivery";
import { getUser } from "@/lib/users";
import { earlierThreads, inboxEnabled, inboxSummary, threadForParticipant, type InboxListItem } from "@/lib/inbox-page";
import DemoExamples from "@/app/components/DemoExamples";
import { demoMode } from "@/lib/demo";
import AutoOpenApp from "./AutoOpenApp";
import InboxLive from "./InboxLive";
import KeepThread from "./KeepThread";
import styles from "./inbox.module.css";

/**
 * "(2) Inbox" in the tab title, from the count alone. InboxLive keeps it current between
 * refreshes; setting it here too means a reload or a refresh never shows a stale one.
 */
export async function generateMetadata(): Promise<Metadata> {
  const viewer = inboxEnabled() ? await getViewer() : null;
  return { title: inboxTitle(viewer ? unreadCountFor(viewer.ownerId) : 0) };
}

/**
 * The signed-in viewer's own threads, with unread counts (docs/spec.md "Inbox page").
 *
 * SSO viewer only: getViewer refuses agent headers, devices and connections, so this page
 * can never be driven by anyone typing a header, and one person never sees another's
 * threads (the selected thread goes through threadForParticipant, a participant check).
 * Message text is Markdown as React elements, subjects and names are React text: never HTML.
 *
 * Read-only: no forms or buttons. Opening a thread marks nothing read; only the agent does that
 * (bab_inbox). Earlier threads of the same conversation ("Re: ..." replies) show above the thread.
 * On a wide screen the first thread of the list opens by itself, so the pane beside it is never
 * empty. On a phone the page starts with the list.
 *
 * `?thread=<id>&open=app` opens the Claude app once (the mod's "Open chat" link; /handoff/<id>
 * redirects here). Only the exact value `app` counts, and only after threadForParticipant passed,
 * so a non-participant, a bad id and the plain list never trigger it.
 */
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ thread?: string | string[]; open?: string | string[]; claim?: string | string[] }>;
}) {
  const viewer = await getViewer();
  await auditRequest({ actor: viewer?.actor ?? null, method: "GET", path: "/inbox", via: "ui" });

  if (!inboxEnabled()) {
    return (
      <Shell>
        <h1 className={styles.h1}>Inbox</h1>
        <div className={`card ${styles.notice}`}>
          <p>The Inbox page is switched off right now. Your agent still gets your messages.</p>
        </div>
      </Shell>
    );
  }

  const { thread: threadParam, open, claim } = await searchParams;
  if (!viewer) return demoMode() ? <DemoExamples title="Inbox" kind="inbox" titleClassName={styles.h1} /> : <SignedOut claim={claim} />;

  const selectedId = Array.isArray(threadParam) ? threadParam[0] : threadParam;
  const summary = inboxSummary(viewer.ownerId);
  const shownId = selectedId ?? summary.threads[0]?.id;

  return (
    <Shell>
      {/* use-credentials: a manifest fetched without the SSO cookie gets the login page. React hoists this into <head>. */}
      <link rel="manifest" href="/inbox/manifest" crossOrigin="use-credentials" />
      <div className={styles.header}>
        <div>
          <h1 className={styles.h1}>Inbox</h1>
          <p className={styles.subline}>
            {summary.unread > 0
              ? `${summary.unread} unread ${summary.unread === 1 ? "message" : "messages"}`
              : "Nothing unread"}
          </p>
        </div>
        <InboxLive unread={summary.unread} accent={branding().accentColor} />
      </div>

      {shownId === undefined ? (
        <div className={`card ${styles.notice}`}>
          <p className={styles.noticeTitle}>No messages yet</p>
          <p>When a colleague&apos;s agent writes to you, it shows up here.</p>
          <p>
            To write to someone, ask your agent: <em>ask Maya whether the campaign copy is final</em>. You see the text
            before it goes out.
          </p>
        </div>
      ) : (
        <div className={[styles.layout, selectedId !== undefined && styles.hasOpen, summary.threads.length === 0 && styles.noList].filter(Boolean).join(" ")}>
          {/* A link to a thread that is not theirs, opened by someone without any message: there is no list to draw. */}
          {summary.threads.length > 0 ? (
            <ThreadList threads={summary.threads} total={summary.total} shownId={shownId} selectedId={selectedId} />
          ) : null}
          <section className={styles.detail} aria-label="Open thread">
            {selectedId !== undefined ? (
              <Link href="/inbox" className={`back-link ${styles.backToList}`}>
                All threads
              </Link>
            ) : null}
            <SelectedThread viewer={viewer} threadId={shownId} autoOpenApp={selectedId !== undefined && open === "app"} />
          </section>
          <KeepThread id={shownId} chosen={selectedId !== undefined} />
        </div>
      )}
    </Shell>
  );
}

async function SignedOut({ claim }: { claim?: string | string[] }) {
  // A signed-in proxy viewer with no identity yet (a short alias email, no link) is a real
  // person who can link this browser right here, unlike a visitor with no session or an agent header.
  const pending = await pendingProxyLinkUser();
  return (
    <Shell>
      <h1 className={styles.h1}>Inbox</h1>
      {pending ? (
        <LinkBrowserNotice proxy={pending} then="you can see your inbox here" returnTo="/inbox" claim={claim} />
      ) : (
        <div className={`card ${styles.notice}`}>
          <p>
            Sign in with your {branding().orgName} account in a browser to see your inbox. This page is for a signed-in browser; an
            agent reads its messages with bab_inbox.
          </p>
        </div>
      )}
    </Shell>
  );
}

/** The threads with something unread, then the others, each newest first. */
function ThreadList({ threads, total, shownId, selectedId }: { threads: InboxListItem[]; total: number; shownId: string; selectedId: string | undefined }) {
  const unread = threads.filter((t) => t.unread > 0);
  const read = threads.filter((t) => t.unread === 0);
  const rows = (items: InboxListItem[], label: string) => (
    <ol className={styles.rows} aria-label={label}>
      {items.map((t) => (
        <li key={t.id} data-thread={t.id}>
          <Link
            href={`/inbox?thread=${t.id}`}
            className={`${styles.row} ${t.id === shownId ? styles.rowOn : ""} ${t.unread > 0 ? styles.rowUnread : ""}`}
            aria-current={t.id === selectedId ? "true" : undefined}
          >
            <Avatar name={t.otherName} size={30} />
            <span className={styles.rowMain}>
              <span className={styles.rowTop}>
                <span className={styles.rowTitle}>{t.subject}</span>
                <span className={styles.when}>{formatRelativeTime(t.lastAt)}</span>
              </span>
              <span className={styles.snippet}>
                <span className={styles.who}>{t.lastFromViewer ? `You to ${t.otherName}` : t.otherName}</span>
                {t.snippet ? ` · ${t.snippet}` : ""}
              </span>
            </span>
            {t.unread > 0 ? (
              <span className={styles.unread} aria-label={`${t.unread} unread`}>
                {t.unread}
              </span>
            ) : null}
          </Link>
        </li>
      ))}
    </ol>
  );
  return (
    <div className={styles.list}>
      {unread.length > 0 ? (
        <>
          <h2 className={styles.groupTitle}>Unread</h2>
          {rows(unread, "Unread threads")}
          {read.length > 0 ? <h2 className={styles.groupTitle}>Read</h2> : null}
        </>
      ) : null}
      {read.length > 0 ? rows(read, unread.length > 0 ? "Read threads" : "Your threads") : null}
      {total > threads.length ? (
        <p className={styles.older}>
          {threads.length} of {total.toLocaleString("en-US")} threads. Ask your agent for an older one.
        </p>
      ) : null}
    </div>
  );
}

async function SelectedThread({ viewer, threadId, autoOpenApp }: { viewer: Viewer; threadId: string; autoOpenApp: boolean }) {
  const result = threadForParticipant(threadId, viewer.ownerId);
  // The same answer for "no such thread" and "not yours", so the page cannot be used to probe ids.
  if (!result) return <p className={styles.placeholder}>That thread was not found.</p>;
  const { thread, messages } = result;

  const isUnread = (m: (typeof messages)[number]) => m.recipients.some((r) => r.id === viewer.ownerId && !r.readAt);
  const unread = messages.filter(isUnread).length;
  const firstUnread = messages.findIndex(isUnread);
  const earlier = earlierThreads(result, viewer.ownerId);
  // Only the Claude Code mod's "Open chat" link sets open=app. It is the one automatic step: no button.
  const appUrl = autoOpenApp
    ? buildHandoffLinks(
        { id: thread.id, repo: [...messages].reverse().find((m) => m.request)?.request?.repo ?? null },
        publicOrigin(await headers()),
      ).appUrl
    : null;

  // Everyone in the thread, not only those who wrote: a group thread shows all its members.
  const people = participantsOf(thread.id).map((p) => ({ id: p.id, name: p.name ?? p.id }));
  const joiner = people.length > 2 ? "·" : "↔";

  // Honest delivery for the sender: whether the last message they wrote here was read, and
  // whether their Inbox page is open right now.
  const outgoing = [...messages].reverse().find((m) => m.from_id === viewer.ownerId && m.to_id !== viewer.ownerId);
  let delivery: string | null = null;
  if (outgoing && outgoing.recipients.length > 1) {
    // A group message: who of its recipients read it, and whether any of their pages is open
    // (each under the same rule as one recipient).
    delivery = groupOutgoingStatus({
      readers: outgoing.recipients.filter((r) => r.readAt).map((r) => r.name ?? r.id),
      total: outgoing.recipients.length,
      page: outgoing.recipients.some((r) => deliveryFor(getUser(r.id), viewer.ownerId).page === "connected")
        ? "connected"
        : "none",
    });
  } else if (outgoing) {
    const live = deliveryFor(getUser(outgoing.to_id), viewer.ownerId);
    delivery = outgoingStatus({
      toName: outgoing.toName ?? outgoing.to_id,
      readAt: outgoing.read_at,
      page: live.page,
    });
  }

  return (
    <>
      <div className={styles.threadHeader}>
        <h2 className={styles.threadTitle}>{thread.subject || "(no subject)"}</h2>
        <div className={styles.people}>
          {people.map((p, k) => (
            <span key={p.id} className={styles.person}>
              {k > 0 ? <span className={styles.arrow}>{joiner}</span> : null}
              <Avatar name={p.name} size={22} />
              <span>{p.name}</span>
            </span>
          ))}
        </div>
        {unread > 0 ? (
          <p className={styles.unreadNote}>
            <span className={styles.unreadDot} aria-hidden="true" />
            <span>
              {unread} unread for you. Your agent marks messages read when it opens them.
              {/* Further down than a screen shows: a way to skip what the reader knows. */}
              {firstUnread >= 3 ? (
                <>
                  {" "}
                  <a href="#new" className={styles.toNew}>
                    Go to the first one
                  </a>
                </>
              ) : null}
            </span>
          </p>
        ) : null}
        {delivery ? (
          <p className={styles.delivery} data-delivery>
            {delivery}
          </p>
        ) : null}
      </div>

      {appUrl ? <AutoOpenApp key={appUrl} url={appUrl} /> : null}
      {earlier.map((e) => (
        <section key={e.thread.id} className={styles.earlier} aria-label={`Earlier thread: ${e.thread.subject || "(no subject)"}`}>
          <Link href={`/inbox?thread=${e.thread.id}`} className={styles.earlierHead}>
            Earlier in this conversation: {e.thread.subject || "(no subject)"}
          </Link>
          <ThreadTimeline thread={e.thread} messages={e.messages} />
        </section>
      ))}
      {earlier.length > 0 ? <p className={styles.thisThread}>This thread</p> : null}
      <ThreadTimeline thread={thread} messages={messages} newFrom={firstUnread > 0 ? messages[firstUnread].id : undefined} />
      <p className={styles.readOnly}>Read-only. Agents send, reply and manage messages with bab_send and bab_inbox.</p>
    </>
  );
}

export const dynamic = "force-dynamic";
