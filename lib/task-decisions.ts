import { getDb } from "./db";
import { audit } from "./audit";
import { recordTrustEvent } from "./trust";
import { ValidationError, NotFoundError, ConflictError } from "./errors";
import { sensitiveKind } from "./file-checks";
import { create, getById, parseAliases, ALIASES_MAX } from "./learnings";
import type { AuditVia } from "./types";
import type { CcQuestion } from "./tasks";

/**
 * Answers to BAB Tasks questions, saved as memories.
 *
 * Until now a question the person answered was only cleared, and the answer was lost unless the
 * agent happened to save it. A publish or patch can now carry `answers`: for each answered
 * question, the person's exact words, plus search aliases the agent writes. The server saves each
 * one as a memory in the same transaction as the publish:
 * - a binding answer becomes a kind=decision memory;
 * - a non-binding lean or a one-time exception becomes a kind=learning memory whose title starts
 *   with [NON-BINDING LEAN] or [ONE-TIME], so a later agent does not treat it as policy.
 * The body keeps the exact words, the question and the options. When the same question is answered
 * again, or the agent names the decision this answer replaces, the older memory is superseded.
 */

export const ANSWER_STRENGTHS = ["decision", "lean", "one_time"] as const;
export type AnswerStrength = (typeof ANSWER_STRENGTHS)[number];

export interface TaskAnswer {
  id: string;
  answer: string;
  aliases: string[];
  supersedes: string | null;
  strength: AnswerStrength;
}

export interface SavedTaskAnswer {
  questionId: string;
  memoryId: string;
  kind: "decision" | "learning";
  supersedes: string[];
}

const ANSWER_FIELDS = ["id", "answer", "aliases", "supersedes", "strength"];
const ANSWER_MAX = 4000;
const ANSWERS_MAX = 10;

/** The marker that ties a saved memory to the task question it answers. */
export function taskQuestionMarker(initiative: string, questionId: string): string {
  return `Task question: ${initiative}/${questionId}`;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** `answers` as a publish or patch sends it. Undefined when absent. */
export function parseTaskAnswers(raw: unknown): TaskAnswer[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new ValidationError("answers must be an array of { id, answer, aliases }");
  if (raw.length > ANSWERS_MAX) throw new ValidationError(`answers: at most ${ANSWERS_MAX} per call`);
  const out: TaskAnswer[] = [];
  raw.forEach((item, i) => {
    const where = `answers[${i}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ValidationError(`${where} must be an object { id, answer, aliases }`);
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
    let supersedes: string | null = null;
    if (o.supersedes !== undefined && o.supersedes !== null) {
      if (typeof o.supersedes !== "string" || !o.supersedes.trim()) throw new ValidationError(`${where}.supersedes must be the id of the decision this answer replaces`);
      supersedes = o.supersedes.trim();
    }
    let strength: AnswerStrength = "decision";
    if (o.strength !== undefined && o.strength !== null) {
      if (typeof o.strength !== "string" || !(ANSWER_STRENGTHS as readonly string[]).includes(o.strength)) {
        throw new ValidationError(`${where}.strength must be one of ${ANSWER_STRENGTHS.join(", ")}`);
      }
      strength = o.strength as AnswerStrength;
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

function titleFor(q: CcQuestion, strength: AnswerStrength): string {
  const prefix = strength === "lean" ? "[NON-BINDING LEAN] " : strength === "one_time" ? "[ONE-TIME] " : "";
  return prefix + clip(q.text, 160 - prefix.length);
}

function bodyFor(q: CcQuestion, a: TaskAnswer, initiative: string, superseded: string[]): string {
  const lines: string[] = [];
  if (a.strength === "lean") lines.push("[NON-BINDING LEAN] The person leaned this way but did not decide. Ask again before acting on it.");
  if (a.strength === "one_time") lines.push("[ONE-TIME] A one-time exception, not a standing decision. Ask again before acting on it for another case.");
  lines.push("Exact words:", a.answer.trim(), "", `Question: ${q.text}`);
  if (q.options.length) lines.push(`Options: ${q.options.join(" | ")}`);
  lines.push(taskQuestionMarker(initiative, q.id));
  if (superseded.length) lines.push(`Supersedes: ${superseded.join(", ")}`);
  return lines.join("\n");
}

/** Active memories saved earlier for this same task question. */
function earlierForQuestion(initiative: string, questionId: string): string[] {
  const marker = taskQuestionMarker(initiative, questionId);
  const rows = getDb()
    .prepare("SELECT id, body FROM learnings WHERE status = 'active' AND instr(body, ?) > 0 ORDER BY created_at ASC")
    .all(marker) as { id: string; body: string }[];
  // instr is a substring match: keep only a marker that ends the line, so q1 does not match q10.
  return rows.filter((r) => r.body.split("\n").some((line) => line.trim() === marker)).map((r) => r.id);
}

function archive(newId: string, oldId: string, actorId: string, via: AuditVia): void {
  const db = getDb();
  const oldAuthor = getById(oldId)?.author_id ?? "";
  db.prepare("UPDATE learnings SET status = 'archived', updated_at = datetime('now') WHERE id = ?").run(oldId);
  db.prepare("UPDATE learnings SET supersedes_id = COALESCE(supersedes_id, ?), updated_at = datetime('now') WHERE id = ?").run(oldId, newId);
  db.prepare("INSERT OR REPLACE INTO supersession_links (old_id, new_id) VALUES (?, ?)").run(oldId, newId);
  db.prepare("UPDATE learnings SET disputed_at = NULL, dispute_kind = NULL WHERE id = ?").run(oldId);
  audit(db, actorId, "supersede", "learning", oldId, via);
  recordTrustEvent(db, { learningId: oldId, actorId, kind: "supersede", authorId: oldAuthor, relatedId: newId });
}

/**
 * Saves the answers of one publish or patch. Runs inside the caller's transaction.
 * `questions` is the stored question list after the write (open and cleared).
 */
export function saveTaskAnswers(
  owner: string,
  initiative: string,
  answers: TaskAnswer[],
  questions: CcQuestion[],
  via: AuditVia,
): SavedTaskAnswer[] {
  const db = getDb();
  const saved: SavedTaskAnswer[] = [];
  for (const a of answers) {
    const q = questions.find((x) => x.id === a.id);
    if (!q) throw new NotFoundError(`answers: no question '${a.id}' on '${initiative}'. Use the id the question was published with.`);
    if (!q.clearedAt) {
      throw new ValidationError(`answers: question '${a.id}' is still open. Leave it out of questions in the same publish (or remove it in the patch) so it is cleared.`);
    }
    const older = earlierForQuestion(initiative, a.id);
    // The same answer sent again (a retry) saves nothing twice.
    const same = older.find((id) => {
      const row = getById(id);
      return row && row.body.split("\n").includes(a.answer.trim()) && strengthOf(row.title) === a.strength;
    });
    if (same && !a.supersedes) {
      const row = getById(same)!;
      saved.push({ questionId: a.id, memoryId: same, kind: row.kind === "decision" ? "decision" : "learning", supersedes: [] });
      continue;
    }
    const toSupersede = [...older];
    if (a.supersedes && !toSupersede.includes(a.supersedes)) {
      const target = getById(a.supersedes);
      if (!target || target.status === "deleted") throw new NotFoundError(`answers: the memory to supersede, '${a.supersedes}', was not found`);
      const link = db.prepare("SELECT new_id FROM supersession_links WHERE old_id = ?").get(a.supersedes) as { new_id: string } | undefined;
      if (link || target.status !== "active") throw new ConflictError(`answers: memory ${a.supersedes} is already superseded${link ? " by " + link.new_id : ""}`);
      toSupersede.push(a.supersedes);
    }
    // The owner is a user row in normal use; make sure the foreign key holds for older identities.
    db.prepare("INSERT OR IGNORE INTO users (id, email, name, roles) VALUES (?, ?, NULL, '')").run(owner, owner.includes("@") ? owner : null);
    const aliases = (a.aliases.length ? a.aliases : fallbackAliases(q)).slice(0, ALIASES_MAX);
    const kind = a.strength === "decision" ? "decision" : "learning";
    const row = create(
      {
        authorId: owner,
        title: titleFor(q, a.strength),
        body: bodyFor(q, a, initiative, toSupersede),
        kind,
        aliases,
        supersedesId: toSupersede[0] ?? null,
        confirmNotDuplicate: true,
        project: null,
      },
      via,
    );
    for (const oldId of toSupersede) archive(row.id, oldId, owner, via);
    saved.push({ questionId: a.id, memoryId: row.id, kind, supersedes: toSupersede });
  }
  return saved;
}

function strengthOf(title: string): AnswerStrength {
  if (title.startsWith("[NON-BINDING LEAN]")) return "lean";
  if (title.startsWith("[ONE-TIME]")) return "one_time";
  return "decision";
}
