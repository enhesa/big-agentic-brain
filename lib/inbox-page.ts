import { config } from "./config";
import { getDb } from "./db";
import { markdownToPlainText } from "./markdown";
import { inboxFor, participantsForThreads, thread, threadForViewer, type ViewerMessage } from "./messages";
import { getUsersByIds } from "./users";
import { THREAD_ID_RE } from "./handoff";
import type { BabEvent } from "./events";
import type { ThreadRow } from "./types";

/**
 * Data for the /inbox page and its routes. Everything here is scoped to one viewer id (the
 * long-form email of the signed-in SSO viewer, see getViewer in lib/notify-auth.ts): a thread
 * is only ever returned to one of its participants.
 */

/** "Bob, Carol" for two others, "Bob, Carol +2" for more: a group thread's name in a list. */
export function groupLabel(names: string[]): string {
  const shown = names.slice(0, 2).join(", ");
  return names.length > 2 ? `${shown} +${names.length - 2}` : shown;
}

/** Kill switch: BAB_INBOX_PAGE=0/false/no/off hides the nav item and switches the page and its routes off. Unset means on. */
export function inboxEnabled(): boolean {
  return config().inboxPage;
}

/** The list is a glance at recent threads, not an archive; the unread total is not capped. */
export const INBOX_LIST_MAX = 50;
const SNIPPET_MAX = 120;
/** A preview is made from the start of a message only: enough for two lines, also after long links are cut. */
const PREVIEW_SOURCE_MAX = 1000;

export interface InboxListItem {
  id: string;
  subject: string;
  unread: number;
  lastAt: string;
  /**
   * The other person in the thread, from the viewer's side: who they last wrote to or heard from.
   * In a group thread, everyone else (groupLabel).
   */
  otherName: string;
  lastFromViewer: boolean;
  snippet: string;
}

export interface InboxSummary {
  unread: number;
  /** Threads with something unread first, then the others, each newest first. At most INBOX_LIST_MAX. */
  threads: InboxListItem[];
  /** All threads of the viewer, also the ones the list leaves out. */
  total: number;
}

const URL_RE = /https?:\/\/([^\s/?#<>"'`]+)([^\s<>"'`]*)/gi;
/** A path up to this long stays whole in a preview. */
const SHORT_PATH_MAX = 14;

/** "https://git.example.com/acme/web/pull/12?tab=files" reads "git.example.com/…/12" in a preview. */
export function shortUrls(text: string): string {
  return text.replace(URL_RE, (_url, host: string, rest: string) => {
    const path = rest.replace(/[?#].*$/, "").replace(/\/+$/, "");
    if (path.length <= SHORT_PATH_MAX) return host + path;
    const last = path.slice(path.lastIndexOf("/") + 1);
    return `${host}/…/${last.length > SHORT_PATH_MAX ? `${last.slice(0, SHORT_PATH_MAX)}…` : last}`;
  });
}

/** A message as one line for the list: no Markdown marks, no long links. */
export function messagePreview(body: string): string {
  return shortUrls(markdownToPlainText(body.slice(0, PREVIEW_SOURCE_MAX))).slice(0, SNIPPET_MAX);
}

export function inboxSummary(viewerId: string): InboxSummary {
  const all = inboxFor(viewerId);
  const unread = all.reduce((n, t) => n + t.unreadCount, 0);
  // Unread first, before the cap: an unread thread under fifty newer ones would never show.
  const shown = [...all.filter((t) => t.unreadCount > 0), ...all.filter((t) => t.unreadCount === 0)].slice(0, INBOX_LIST_MAX);

  const otherIds = shown.map((t) => (t.lastMessage.from_id === viewerId ? t.lastMessage.to_id : t.lastMessage.from_id));
  const names = getUsersByIds(Array.from(new Set(otherIds)));
  // A group thread is named after everyone else in it, not one counterpart. Names only for the shown threads.
  const members = participantsForThreads(shown.map((t) => t.thread.id));
  const otherName = (t: (typeof shown)[number], i: number) => {
    const others = (members.get(t.thread.id) ?? []).filter((p) => p.id !== viewerId);
    if (others.length > 1) return groupLabel(others.map((p) => p.name ?? p.id));
    return names.get(otherIds[i])?.name ?? otherIds[i];
  };

  return {
    unread,
    total: all.length,
    threads: shown.map((t, i) => ({
      id: t.thread.id,
      subject: t.thread.subject || "(no subject)",
      unread: t.unreadCount,
      lastAt: t.lastMessage.created_at,
      otherName: otherName(t, i),
      lastFromViewer: t.lastMessage.from_id === viewerId,
      snippet: messagePreview(t.lastMessage.body),
    })),
  };
}

/**
 * The thread with names, for a participant only. thread() returns undefined to a non-participant
 * (threadForViewer would also let a maintainer in, which the Inbox must not: it is the viewer's
 * own threads). A malformed id is undefined too: callers answer 404.
 */
export function threadForParticipant(
  threadId: string,
  viewerId: string,
): { thread: ThreadRow; messages: ViewerMessage[] } | undefined {
  if (!THREAD_ID_RE.test(threadId)) return undefined;
  if (!thread(threadId, viewerId)) return undefined;
  return threadForViewer(threadId, viewerId);
}

/** "Re: Re: Subject" and "Subject" are one conversation: strip reply and forward prefixes, ignore case. */
export function normalizeSubject(subject: string | null | undefined): string {
  let s = (subject ?? "").trim();
  for (;;) {
    const next = s.replace(/^(re|fw|fwd)\s*:\s*/i, "");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export const EARLIER_THREADS_MAX = 3;

const REPLY_PREFIX_RE = /^(re|fw|fwd)\s*:/i;

/**
 * A reply sent without a thread id opens a new thread titled "Re: <subject>", which hides the
 * original. For such a reply or forward (the current subject starts with a prefix), these are the
 * viewer's other threads with the same subject once prefixes are stripped and exactly the same
 * people, started earlier, oldest first, at most EARLIER_THREADS_MAX. Two unrelated threads that
 * only share a plain subject are never linked. `current` must come from threadForParticipant, and
 * every candidate goes through it again, so the viewer only sees threads they could open anyway.
 */
export function earlierThreads(
  current: { thread: ThreadRow; messages: ViewerMessage[] },
  viewerId: string,
): { thread: ThreadRow; messages: ViewerMessage[] }[] {
  if (!REPLY_PREFIX_RE.test((current.thread.subject ?? "").trim())) return [];
  const key = normalizeSubject(current.thread.subject);
  if (!key) return [];
  const people = (msgs: ViewerMessage[]) => new Set(msgs.flatMap((m) => [m.from_id, ...m.recipients.map((r) => r.id)]));
  const mine = people(current.messages);
  // created_at has one-second resolution and a reply often lands in the same second, so equal
  // timestamps fall back to insert order (rowid; VACUUM keeps the relative order).
  const order = getDb().prepare("SELECT rowid AS n FROM threads WHERE id = ?");
  const seq = (id: string) => (order.get(id) as { n: number } | undefined)?.n ?? Number.MAX_SAFE_INTEGER;
  const before = (a: ThreadRow, b: ThreadRow) =>
    a.created_at < b.created_at || (a.created_at === b.created_at && seq(a.id) < seq(b.id));
  const out: { thread: ThreadRow; messages: ViewerMessage[] }[] = [];
  for (const item of inboxFor(viewerId)) {
    if (item.thread.id === current.thread.id) continue;
    if (normalizeSubject(item.thread.subject) !== key) continue;
    if (!before(item.thread, current.thread)) continue;
    const other = threadForParticipant(item.thread.id, viewerId);
    if (!other) continue;
    const theirs = people(other.messages);
    if (theirs.size !== mine.size || [...theirs].some((id) => !mine.has(id))) continue;
    out.push(other);
  }
  out.sort((a, b) => (before(a.thread, b.thread) ? -1 : 1));
  return out.slice(-EARLIER_THREADS_MAX);
}

export interface InboxLiveEvent {
  threadId: string;
  kind: "message" | "read";
}

/**
 * Whether a bus event is the viewer's business, and if so the only thing the stream may tell
 * them: the thread id and "message" or "read". The bus itself is public (/api/events), so
 * nothing about the message travels here, and a message between two colleagues produces no
 * event on anyone else's stream.
 *
 * A send carries the message id in `payload.id` (one lookup of its two ends); a read carries
 * the thread id there (see markRead), which needs a participant check.
 */
export function eventConcernsViewer(event: BabEvent, viewerId: string): InboxLiveEvent | null {
  if (event.type !== "message.created") return null;
  const id = event.payload.id;
  if (typeof id !== "string" || !id) return null;
  const db = getDb();

  if (event.payload.kind === "read") {
    const row = db.prepare("SELECT 1 AS n FROM thread_participants WHERE thread_id = ? AND user_id = ?").get(id, viewerId);
    return row ? { threadId: id, kind: "read" } : null;
  }

  const msg = db.prepare("SELECT thread_id, from_id FROM messages WHERE id = ?").get(id) as unknown as
    | { thread_id: string; from_id: string }
    | undefined;
  if (!msg) return null;
  const isRecipient =
    msg.from_id === viewerId ||
    db.prepare("SELECT 1 AS n FROM message_recipients WHERE message_id = ? AND user_id = ?").get(id, viewerId) !== undefined;
  return isRecipient ? { threadId: msg.thread_id, kind: "message" } : null;
}
