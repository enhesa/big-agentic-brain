import { createHash } from "node:crypto";
import { getDb } from "./db";
import { ValidationError, NotFoundError, ConflictError } from "./errors";
import { sensitiveKind } from "./file-checks";
import { create, getById, parseAliases, supersedeWithinTransaction, ALIASES_MAX } from "./learnings";
import { redact } from "./redact";
import type { AuditVia, LearningRow } from "./types";
import type { CcQuestion } from "./tasks";

/**
 * Answers to BAB Tasks questions.
 *
 * Until now a question the person answered was only cleared, and the answer was lost unless the
 * agent happened to save it. A publish or patch can now carry `answers`: for each answered
 * question, the person's exact words. BAB Tasks is private and memories are company-wide, so where
 * an answer goes depends on what the agent says it is:
 * - `strength: "decision"`, a lasting choice colleagues can reuse, becomes a kind=decision memory
 *   with the exact words, the question and the options;
 * - anything else (a lean, a one-time answer, or no strength given) stays in the person's own
 *   BAB Tasks log. Leaving the field out never shares anything.
 * Both leave a line in the person's own log. The line of a shared one stays on the card for a week.
 * A newer decision on the same question replaces the person's own older one, never a colleague's.
 * The same question means the same card, id and text: agents reuse ids such as q1, and an answer to
 * something else must not archive a decision that still holds.
 */

export const ANSWER_STRENGTHS = ["decision", "lean", "one_time"] as const;
export type AnswerStrength = (typeof ANSWER_STRENGTHS)[number];

export interface TaskAnswer {
  id: string;
  answer: string;
  aliases: string[];
  supersedes: string | null;
  /** Null when the agent did not say: kept private. */
  strength: AnswerStrength | null;
}

export interface SavedTaskAnswer {
  questionId: string;
  /**
   * `company`: a decision every colleague can find. `private`: only in the person's own log.
   * `skipped`: this same answer was saved before and has since been replaced or deleted, so a late
   * retry does not bring it back.
   */
  saved: "company" | "private" | "skipped";
  memoryId?: string;
  /** Page of the memory, added by runTasks, which knows the origin. */
  url?: string;
  /** The person's own older decisions this one replaced. */
  supersedes?: string[];
  /** With `skipped`: why, and what to do if the person did decide it again. */
  reason?: string;
}

/** What the caller still has to do: write the notes, and send the events after its commit. */
export interface KeptAnswers {
  saved: SavedTaskAnswer[];
  /** One line per answer for the person's own log. The id parts are the same on a retry, so it is logged once. */
  notes: { idParts: string[]; text: string }[];
  events: MemoryEvent[];
}

/** A live event of a memory this call wrote or replaced. */
export interface MemoryEvent {
  type: "learning.created" | "learning.updated";
  id: string;
  title: string;
  kind: string;
}

const SKIPPED = "This answer was saved before, and that memory has since been replaced or deleted. If the person decided it again, save it with bab_learn.";

const ANSWER_FIELDS = ["id", "answer", "aliases", "supersedes", "strength"];
const ANSWER_MAX = 4000;
const ANSWERS_MAX = 10;
const BODY_START = "Exact words:";
const SUPERSEDES_LINE = "Supersedes: ";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** `answers` as a publish or patch sends it. Undefined when absent. */
export function parseTaskAnswers(raw: unknown): TaskAnswer[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new ValidationError("answers must be an array of { id, answer, strength, aliases }");
  if (raw.length > ANSWERS_MAX) throw new ValidationError(`answers: at most ${ANSWERS_MAX} per call`);
  const out: TaskAnswer[] = [];
  raw.forEach((item, i) => {
    const where = `answers[${i}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ValidationError(`${where} must be an object { id, answer, strength, aliases }`);
    const o = item as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (!ANSWER_FIELDS.includes(k)) throw new ValidationError(`unknown field '${where}.${k}'; allowed: ${ANSWER_FIELDS.join(", ")}`);
    }
    if (typeof o.id !== "string" || !SLUG_RE.test(o.id)) throw new ValidationError(`${where}.id must be the id of the question that was answered`);
    if (typeof o.answer !== "string" || !o.answer.trim()) {
      throw new ValidationError(`${where}.answer is required: the person's exact words, copied as written`);
    }
    if (o.answer.length > ANSWER_MAX) throw new ValidationError(`${where}.answer is ${o.answer.length} characters; at most ${ANSWER_MAX}`);
    const bad = sensitiveKind(o.answer);
    if (bad) throw new ValidationError(`${where}.answer holds ${bad}, and BAB never keeps confidential data. Remove it.`);
    const aliases = (parseAliases(o.aliases) ?? []).map((a) => a.trim()).filter(Boolean);
    let strength: AnswerStrength | null = null;
    if (o.strength !== undefined && o.strength !== null) {
      if (typeof o.strength !== "string" || !(ANSWER_STRENGTHS as readonly string[]).includes(o.strength)) {
        throw new ValidationError(`${where}.strength must be one of ${ANSWER_STRENGTHS.join(", ")}`);
      }
      strength = o.strength as AnswerStrength;
    }
    let supersedes: string | null = null;
    if (o.supersedes !== undefined && o.supersedes !== null) {
      if (typeof o.supersedes !== "string" || !o.supersedes.trim()) throw new ValidationError(`${where}.supersedes must be the id of the decision this answer replaces`);
      if (strength !== "decision") throw new ValidationError(`${where}.supersedes goes only with strength "decision": a private answer replaces nothing`);
      supersedes = o.supersedes.trim();
    }
    if (out.some((a) => a.id === o.id)) throw new ValidationError(`${where}.id '${o.id}' is sent twice; send one answer per question`);
    out.push({ id: o.id, answer: o.answer, aliases, supersedes, strength });
  });
  return out;
}

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max - 3).trimEnd() + "...";
}

/** Other wordings built from the question and its options, used only when the agent sent no aliases. */
function fallbackAliases(q: CcQuestion): string[] {
  const out: string[] = [];
  const words = q.text.replace(/[?!.]+$/, "").trim();
  if (words) out.push(clip(words, 120));
  for (const o of q.options) if (o.trim()) out.push(clip(o, 120));
  return [...new Set(out)].slice(0, 4);
}

const sha = (...parts: string[]): string => createHash("sha256").update(parts.join("\0")).digest("hex");

/**
 * The line that ties a decision to the question it answers. A hash of the person, the card and the
 * question with its text: two people who use the same ids never share one, and the memory, which
 * colleagues read, does not show the names of a private card. Letters only, because redact() takes
 * some runs of digits for a payment card.
 */
export function taskQuestionRef(owner: string, initiative: string, q: Pick<CcQuestion, "id" | "text">): string {
  const text = q.text.replace(/\s+/g, " ").trim().toLowerCase();
  const letters = sha(owner.toLowerCase(), initiative, q.id, text).slice(0, 16).replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
  return `BAB Tasks question ref: ${letters}`;
}

/**
 * The id of the memory for one answer to one asking of a question. A retry gives the same id, so it
 * finds that memory even after the person replaced or deleted it.
 */
function memoryIdFor(owner: string, initiative: string, q: CcQuestion, a: TaskAnswer): string {
  const h = sha("task-answer", owner.toLowerCase(), initiative, q.id, q.askedAt, q.clearedAt ?? "", a.answer.trim());
  return [h.slice(0, 8), h.slice(8, 12), `8${h.slice(13, 16)}`, `a${h.slice(17, 20)}`, h.slice(20, 32)].join("-");
}

/** The body of a decision as create() stores it, up to and with the ref line. */
function bodyFor(q: CcQuestion, a: TaskAnswer, ref: string): string {
  const lines = [BODY_START, a.answer.trim(), "", `Question: ${q.text}`];
  if (q.options.length) lines.push(`Options: ${q.options.join(" | ")}`);
  lines.push(ref);
  return redact(lines.join("\n"));
}

/**
 * The person's own active decisions saved earlier for this question. The ref counts only where
 * bodyFor() puts it, at the end, so a memory that quotes the line is left alone.
 */
function earlierForQuestion(owner: string, ref: string): LearningRow[] {
  const rows = getDb()
    .prepare("SELECT id, body FROM learnings WHERE status = 'active' AND kind = 'decision' AND lower(author_id) = lower(?) AND instr(body, ?) > 0 ORDER BY created_at ASC")
    .all(owner, ref) as { id: string; body: string }[];
  return rows
    .filter((r) => {
      const lines = r.body.split("\n");
      const last = lines[lines.length - 1].startsWith(SUPERSEDES_LINE) ? lines[lines.length - 2] : lines[lines.length - 1];
      return lines[0] === BODY_START && last === ref;
    })
    .map((r) => getById(r.id)!);
}

/** The decision that replaced `id`, if any. */
function replacedBy(id: string): string | undefined {
  return (getDb().prepare("SELECT new_id FROM supersession_links WHERE old_id = ?").get(id) as { new_id: string } | undefined)?.new_id;
}

/** `supersedes` may name only the person's own active decision: a colleague's is flagged, not replaced. */
function assertOwnDecision(owner: string, id: string): void {
  const target = getById(id);
  if (!target || target.status === "deleted") throw new NotFoundError(`answers: the decision to supersede, '${id}', was not found`);
  if (target.author_id.toLowerCase() !== owner.toLowerCase()) {
    throw new ValidationError(`answers: memory ${id} is a colleague's, so this answer cannot replace it. Send the answer without supersedes, and flag that memory with bab_react, with your evidence.`);
  }
  if (target.kind !== "decision") throw new ValidationError(`answers: ${id} is a ${target.kind}, not a decision. Send the answer without supersedes, and correct that memory with bab_learn.`);
  const link = replacedBy(id);
  if (link || target.status !== "active") throw new ConflictError(`answers: decision ${id} is already superseded${link ? " by " + link : ""}`);
}

/** How the log line of a shared answer starts. ccRecentLog (lib/tasks.ts) finds these lines by it. */
export const SHARED_NOTE = "Decided, shared with colleagues";
const NOTE_START: Record<AnswerStrength, string> = { decision: SHARED_NOTE, lean: "Leaning, not decided", one_time: "Answered, this time only" };

/** The line in the person's own log: who can read the answer, and the answer. One line, like every log entry. */
function noteFor(q: CcQuestion & { clearedAt: string }, a: TaskAnswer): KeptAnswers["notes"][number] {
  const words = redact(a.answer).replace(/\s+/g, " ").trim();
  const text = `${a.strength ? NOTE_START[a.strength] : "Answered"}: ${words} (question: ${clip(q.text, 200)})`;
  return { idParts: ["answer", q.id, q.clearedAt, text], text };
}

/**
 * Keeps the answers of one publish or patch. Runs inside the caller's transaction.
 * `questions` is the stored question list after the write (open and cleared).
 */
export function saveTaskAnswers(owner: string, initiative: string, answers: TaskAnswer[], questions: CcQuestion[], via: AuditVia): KeptAnswers {
  const out: KeptAnswers = { saved: [], notes: [], events: [] };
  for (const a of answers) {
    const q = questions.find((x) => x.id === a.id);
    if (!q) throw new NotFoundError(`answers: no question '${a.id}' on '${initiative}'. Use the id the question was published with.`);
    const { clearedAt } = q;
    if (!clearedAt) {
      throw new ValidationError(`answers: question '${a.id}' is still open. Leave it out of questions in the same publish (or remove it in the patch) so it is cleared. A new question needs an id of its own.`);
    }
    const note = noteFor({ ...q, clearedAt }, a);
    if (a.strength !== "decision") {
      out.notes.push(note);
      out.saved.push({ questionId: a.id, saved: "private" });
      continue;
    }
    const ref = taskQuestionRef(owner, initiative, q);
    const body = bodyFor(q, a, ref);
    const older = earlierForQuestion(owner, ref);
    // The same answer sent again (a retry) saves nothing twice, also when it named what it replaced.
    const same = older.find((m) => m.body === body || m.body.startsWith(`${body}\n${SUPERSEDES_LINE}`));
    if (same && (!a.supersedes || a.supersedes === same.id || replacedBy(a.supersedes) === same.id)) {
      out.saved.push({ questionId: a.id, saved: "company", memoryId: same.id });
      continue;
    }
    const id = memoryIdFor(owner, initiative, q, a);
    const before = getById(id);
    if (before && !same) {
      out.saved.push({ questionId: a.id, saved: "skipped", memoryId: id, reason: SKIPPED });
      continue;
    }
    const toSupersede = older.map((m) => m.id);
    if (a.supersedes && !toSupersede.includes(a.supersedes)) {
      assertOwnDecision(owner, a.supersedes);
      toSupersede.unshift(a.supersedes);
    }
    // A decision about one project stays about that project when it is replaced.
    const base = toSupersede.length ? getById(toSupersede[0]) : undefined;
    // The owner is a user row in normal use; make sure the foreign key holds for older identities.
    getDb().prepare("INSERT OR IGNORE INTO users (id, email, name, roles) VALUES (?, ?, NULL, '')").run(owner, owner.includes("@") ? owner : null);
    const row = create(
      {
        authorId: owner,
        title: clip(q.text, 160),
        body: toSupersede.length ? `${body}\n${SUPERSEDES_LINE}${toSupersede.join(", ")}` : body,
        kind: "decision",
        aliases: (a.aliases.length ? a.aliases : fallbackAliases(q)).slice(0, ALIASES_MAX),
        supersedesId: toSupersede[0] ?? null,
        // These are the person's new words, not a copy of the page an older decision mirrored.
        source: "native",
        confirmNotDuplicate: true,
        project: base?.project ?? null,
        repo: base?.repo ?? null,
      },
      via,
      undefined,
      // The person may answer the same again and name one more decision to replace: a new memory then.
      { id: before ? undefined : id, quiet: true },
    );
    out.notes.push(note);
    out.events.push({ type: "learning.created", id: row.id, title: row.title, kind: row.confidence });
    for (const oldId of toSupersede) out.events.push({ type: "learning.updated", ...supersedeWithinTransaction(row.id, oldId, owner, via), kind: "archived" });
    out.saved.push({ questionId: a.id, saved: "company", memoryId: row.id, ...(toSupersede.length ? { supersedes: toSupersede } : {}) });
  }
  return out;
}
