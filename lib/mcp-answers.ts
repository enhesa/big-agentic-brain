/**
 * What an agent reads of a stored row. It pays for every character of an answer, again on each later
 * turn of its session, so an MCP answer carries what an agent can act on and leaves out the rest:
 * bookkeeping, a value said twice, and every empty field. A field that is not there is empty, false
 * or its default (a memory is active and native). REST and the web pages keep the whole row.
 *
 * Names and nesting stay those of the row: the plugin's inbox panel and other clients read them.
 */
// Tags are stored like the applies-to labels: a JSON list in a text column.
import { readAppliesTo as readTextList } from "./applies-to";
import type { LearningSearchResult } from "./learnings";
import type { InboxThread, requireThreadForActor, send, ThreadParticipant } from "./messages";
import type { peopleDirectory } from "./people-directory";
import { redact } from "./redact";
import type { CcFlags, CcListItem, CcRecord, PublishResult } from "./tasks";
import type { LearningRow } from "./types";

/** `o` without its empty fields: null, "", [] and false. A zero stays, it can be an answer (ageDays 0). */
export function filled<T extends object>(o: T): Partial<T> {
  const said = ([, v]: [string, unknown]) => !(v == null || v === "" || v === false || (Array.isArray(v) && v.length === 0));
  return Object.fromEntries(Object.entries(o).filter(said)) as Partial<T>;
}

/** `value`, or nothing when it is the default everyone assumes. */
const unless = <T>(value: T, usual: T): T | null => (value === usual ? null : value);

/** Said when masking changed any text an agent sent; the answer then carries the changed fields as stored. */
export const MASKED_HINT = "BAB changed your text before it saved it: secrets and personal data are masked. Check that it still says what a reader needs.";

/** True when masking changes any text in `value`. */
const masks = (value: unknown): boolean =>
  typeof value === "string" ? redact(value) !== value : typeof value === "object" && value !== null && Object.values(value).some(masks);

/** The stored value of each field that masking changed in what was sent. */
const maskedFields = <T extends object>(sent: { [K in keyof T]?: unknown }, stored: T): Partial<T> =>
  Object.fromEntries(Object.entries(stored).filter(([name]) => masks(sent[name as keyof T]))) as Partial<T>;

const maskedHint = (sent: object) => (masks(sent) ? { maskedHint: MASKED_HINT } : {});

// ---------------------------------------------------------------------------
// Memories
// ---------------------------------------------------------------------------

/** What bab_search adds to a hit, and what a house rule has that a hit has not. */
type SearchExtras = { url: string; stale?: string; own?: true; comments?: unknown; flags?: number; scope?: string };

/**
 * One result of bab_search. The warning on a stale memory comes right after its title, where an agent
 * reads it (#32: agents read stale memories in 88% of eval runs and questioned them in 4%). The text
 * goes out whole, so the snippet and the aliases, which only help to find it, stay out.
 */
export function searchResult(hit: LearningRow & Partial<LearningSearchResult> & SearchExtras) {
  return filled({
    id: hit.id,
    title: hit.title,
    stale: hit.stale,
    freshnessWarning: hit.freshnessWarning,
    openFlags: hit.openFlags?.map(filled),
    body: hit.body,
    kind: hit.kind,
    tags: readTextList(hit.tags),
    appliesTo: hit.appliesTo ?? readTextList(hit.applies_to),
    stackMismatch: hit.stackMismatch,
    stackHint: hit.stackHint,
    project: hit.project,
    repo: hit.repo,
    scope: hit.scope,
    ageDays: hit.ageDays,
    expiresInDays: hit.expiresInDays,
    standing: hit.standing,
    standingReason: hit.standingReason,
    confidence: hit.confidence,
    trust: hit.trust,
    flags: hit.flags,
    unchecked: hit.unchecked,
    verify: hit.verify,
    freshness: hit.freshness,
    checkBy: hit.checkBy,
    checkDue: hit.checkDue,
    own: hit.own,
    matchedTerms: hit.matchedTerms,
    comments: hit.comments,
    status: unless(hit.status, "active"),
    supersededBy: hit.supersededBy,
    lastRetire: hit.lastRetire,
    pinned: hit.pinned === 1,
    source: unless(hit.source, "native"),
    source_url: hit.source_url,
    source_version: hit.source_version,
    model: hit.model,
    author_id: hit.author_id,
    authorName: hit.authorName,
    url: hit.url,
  });
}

/** A memory after a save or a reaction: how it stands now. Not its text, which the agent just wrote or read. */
export function savedMemory(row: LearningRow) {
  return filled({
    id: row.id,
    title: row.title,
    status: row.status,
    kind: row.kind,
    project: row.project,
    repo: row.repo,
    tags: readTextList(row.tags),
    appliesTo: readTextList(row.applies_to),
    confidence: row.confidence,
    score: row.score,
    expires_at: row.expires_at,
    check_by: row.check_by,
    supersedes_id: row.supersedes_id,
    source: unless(row.source, "native"),
    source_url: row.source_url,
    source_version: row.source_version,
    model: row.model,
    pinned: row.pinned === 1,
  });
}

/** The answer to a save: how it stands, plus the text of each field that masking changed. */
export function learnedMemory(row: LearningRow, sent: { title: string; body: string; aliases?: string[]; tags?: string[]; repo?: string; project?: string | null }) {
  return {
    learning: { ...savedMemory(row), ...maskedFields(sent, { body: row.body, aliases: readTextList(row.aliases) }) },
    ...maskedHint(sent),
  };
}

// ---------------------------------------------------------------------------
// Messages and people
// ---------------------------------------------------------------------------

/** How much of the last message a listing shows of a thread the person has read. */
export const READ_PREVIEW_CHARS = 300;

/** Sent with a listing that holds a cut message. */
export const CUT_HINT = "cut: true marks the start of a message in a thread you have read. Open the thread with threadId for the rest.";

/** The first `max` characters, without half an emoji at the end. */
const start = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();

/** An id is an email address, so the address is said once. */
const person = ({ id, name, email }: ThreadParticipant) => filled({ id, name, email: email === id ? null : email });

/** One thread in a listing. An unread last message is whole; of a read one, its start. */
export function inboxLine({ thread, participants, unreadCount, lastMessage: m }: InboxThread) {
  const cut = unreadCount === 0 && m.body.length > READ_PREVIEW_CHARS;
  return {
    thread: { id: thread.id, subject: thread.subject },
    participants: (participants ?? []).map(person),
    unreadCount,
    lastMessage: filled({
      id: m.id,
      from_id: m.from_id,
      to_id: m.to_id,
      created_at: m.created_at,
      kind: unless(m.kind, "human"),
      request: m.request,
      body: cut ? `${start(m.body, READ_PREVIEW_CHARS)}…` : m.body,
      cut,
    }),
  };
}

/** An opened thread. Who a message went to, and who read it when, is in its recipients. */
export function openedThread(
  { thread, messages }: ReturnType<typeof requireThreadForActor>,
  participants: ThreadParticipant[],
  nameOf: (id: string) => string | null,
) {
  return {
    thread: { id: thread.id, subject: thread.subject },
    participants: participants.map(person),
    messages: messages.map((m) =>
      filled({
        id: m.id,
        from_id: m.from_id,
        fromName: nameOf(m.from_id),
        created_at: m.created_at,
        kind: unless(m.kind, "human"),
        request: m.request,
        body: m.body,
        recipients: m.recipients,
      }),
    ),
  };
}

/**
 * A sent message: where it went, plus the body or request when masking changed it. `sent` is what the
 * agent passed; of its request only the fields BAB stored count, so an ignored one gives no hint.
 */
export function sentMessage(
  { thread, message, delivery, recipients }: ReturnType<typeof send>,
  { request: asked, ...text }: { subject?: string; body: string; request?: object },
) {
  const alone = recipients.length === 1;
  const request = message.request && Object.fromEntries(Object.keys(message.request).map((k) => [k, (asked as Record<string, unknown> | undefined)?.[k]]));
  const sent = { ...text, request };
  return {
    thread: { id: thread.id, subject: thread.subject },
    message: { id: message.id, ...maskedFields(sent, { body: message.body, request: message.request }) },
    recipients: recipients.map((r) => filled({ id: r.id, name: r.name, page: alone ? null : r.delivery.page })),
    delivery,
    ...maskedHint(sent),
  };
}

/** The people directory, without the dates and counts that say nothing about whom to ask. */
export function directoryEntry(user: ReturnType<typeof peopleDirectory>[number]) {
  const { id, name, email, homeTeam, areas, ...more } = user;
  const seen = "last_seen_at" in more ? { roles: more.roles, trust: more.trust, learningCount: more.learningCount || null, last_seen_at: more.last_seen_at } : {};
  return filled({ id, name, email: email === id ? null : email, homeTeam, areas, ...seen });
}

// ---------------------------------------------------------------------------
// BAB Tasks
// ---------------------------------------------------------------------------

/**
 * An initiative to read and merge: what a publish takes, plus its seq, its age and what needs
 * attention. Of a cleared question only the id: a publish without it keeps it cleared, and an agent
 * that looks for something to ask sees that it was asked.
 */
export function taskRecord(r: CcRecord & Partial<CcFlags>) {
  return filled({
    v: r.v,
    id: r.id,
    title: r.title,
    area: r.area,
    key: r.key,
    state: r.state,
    kind: r.kind,
    cadence: r.cadence,
    deadline: r.deadline,
    priority: r.priority,
    tasks: r.tasks.map(({ id, text, status }) => ({ id, text, status })),
    questions: r.questions.filter((q) => !q.clearedAt).map(({ id, text, options, askedAt }) => filled({ id, text, options, askedAt })),
    clearedQuestionIds: r.questions.filter((q) => q.clearedAt).map((q) => q.id),
    health: r.health && filled({ level: r.health.level, reason: r.health.reason, checkedAt: r.health.checkedAt }),
    links: r.links,
    source: r.source && filled(r.source),
    seq: r.seq,
    updatedAt: r.updatedAt,
    silent: r.silent,
    overdue: r.overdue,
    twoWriters: r.twoWriters,
    progress: r.progress,
  });
}

/** One line of the list of initiatives: a zero count and the kind of a plain project are left out. */
function taskListLine(i: CcListItem) {
  return filled({ ...i, kind: unless(i.kind, "project"), openQuestions: i.openQuestions || null, staleQuestions: i.staleQuestions || null });
}

/** Sent with a list that leaves the finished projects out. */
export const DONE_HINT = 'done counts your finished projects, not listed here. To list them: "record": { "state": "done" }.';
/** Sent with an empty list of one state, so it does not read as a first use. */
export const NONE_HINT = "None in this state. You do have others: list without state shows them.";

/**
 * The list of initiatives. Finished projects only grow in number and are rarely what an agent looks
 * for, so they are counted. Finished upkeep stays: a scheduled run looks for its card here. When all
 * are finished they are listed: an empty list means a first use.
 */
function taskList({ initiatives, ...totals }: { initiatives: CcListItem[]; lastPush: string | null }) {
  if (initiatives.length === 0 && totals.lastPush) return { initiatives, hint: NONE_HINT, ...totals };
  const allDone = initiatives.every((i) => i.state === "done");
  const listed = initiatives.filter((i) => allDone || i.state !== "done" || i.kind === "recurring").map(taskListLine);
  const done = initiatives.length - listed.length;
  return { initiatives: listed, ...(done > 0 ? { done, doneHint: DONE_HINT } : {}), ...totals };
}

/**
 * Sent when a call clears a question without its answer. It is complete by itself: an agent with an older
 * skill does not know `answers`. It leaves out `strength`, so an answer sent this way stays private.
 */
export const ANSWER_HINT =
  'If the person answered, keep their words: patch this card with "record": { "answers": [{ "id": "<question>", "answer": "<their exact words>" }] }. That stays private to them.';

/** The answer to a publish or patch: the new seq, which questions are still open, and which lost their answer. */
function taskWrite({ questions, logged, ...rest }: PublishResult) {
  const openQuestionIds = questions.filter((q) => !q.clearedAt).map((q) => q.id);
  return { ...rest, ...(rest.clearedWithoutAnswer ? { answerHint: ANSWER_HINT } : {}), ...filled({ openQuestionIds, logged: logged !== undefined }) };
}

/** What bab_tasks answers. REST answers the same facts in full. */
export function tasksAnswer(action: unknown, out: unknown): unknown {
  if (action === "publish" || action === "patch") return taskWrite(out as PublishResult);
  if (action !== "list") return out;
  return "initiatives" in (out as object) ? taskList(out as { initiatives: CcListItem[]; lastPush: string | null }) : taskRecord(out as CcRecord & CcFlags);
}
