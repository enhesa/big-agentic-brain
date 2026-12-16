/**
 * Sample brain used by BAB_SEED_DEMO and by scripts/seed-demo.sh. One file
 * (content/demo-seed.json) so the two cannot drift. People are marked demo:
 * the display name ends with " (demo)" and the roles column is "demo".
 */
import content from "../content/demo-seed.json";
import { config } from "./config";
import { getDb } from "./db";
import { DEMO_READER_EMAIL } from "./demo";
import { confirm, create as createLearning, flag, giveKudos, vote } from "./learnings";
import { send } from "./messages";
import { create as createTodo } from "./todos";
import { renameUser, upsertUser } from "./users";
import type { LearningConfidence, LearningKind } from "./types";

interface DemoPerson {
  email: string;
  name: string;
}

interface DemoLearning {
  key: string;
  author: string;
  title: string;
  body: string;
  tags: string[];
  repo?: string;
  confidence?: LearningConfidence;
  /** learning (default), practice, standard or decision. */
  kind?: LearningKind;
  appliesTo?: string[];
  /** Made this many days before the seed runs, so fresh, due and stale stay true on any day. */
  daysAgo?: number;
  /** The key of an earlier memory this one replaces. */
  supersedes?: string;
  /** Open flags: someone said it may be wrong. Older than 14 days reads as stale. */
  flags?: { by: string; note: string; daysAgo?: number }[];
  /** A house rule, pinned by the maintainer. Only a practice or a standard. */
  pinned?: boolean;
  /** Colleagues who checked it, and when. */
  confirmations?: { by: string; note: string; daysAgo?: number }[];
  /** "person": a person checks it on a window. Default: the kind's own. */
  checkBy?: "agent" | "person";
}

interface DemoMessage {
  key: string;
  from: string;
  to?: string;
  thread?: string;
  subject?: string;
  body: string;
}

export interface DemoContent {
  people: DemoPerson[];
  learnings: DemoLearning[];
  votes: { learning: string; voter: string }[];
  kudos: { learning: string; voter: string; note: string }[];
  messages: DemoMessage[];
  todos: { owner: string; title: string; dueAt: string; body: string }[];
}

export const DEMO_CONTENT = content as DemoContent;

const DEMO_MARK = " (demo)";

/** True when this database already holds a person or anything they wrote. The demo reader does not count: a demo stores it on its first API call. */
export function brainHasContent(): boolean {
  const row = getDb()
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE id <> ?) +
         (SELECT COUNT(*) FROM learnings) +
         (SELECT COUNT(*) FROM messages) +
         (SELECT COUNT(*) FROM todos) AS n`,
    )
    .get(DEMO_READER_EMAIL) as { n: number };
  return row.n > 0;
}

/**
 * BAB_DEMO opens every page to anyone, so it must only ever serve the sample. Throws when the
 * database holds a person who is not in the sample file: startup then stops (instrumentation-node.ts).
 */
export function assertDemoHoldsOnlySample(): void {
  if (!config().demo) return;
  const sample = new Set([DEMO_READER_EMAIL, ...DEMO_CONTENT.people.map((p) => p.email)]);
  const people = getDb().prepare("SELECT id FROM users").all() as unknown as { id: string }[];
  const others = people.filter((p) => !sample.has(p.id)).length;
  if (others > 0) {
    throw new Error(
      `BAB_DEMO is on, and this database holds ${others} ${others === 1 ? "person who is" : "people who are"} not part of the sample. A demo makes its pages public, so it starts only on an empty data folder or one that holds the sample.`,
    );
  }
}

function personByEmail(email: string): DemoPerson {
  const person = DEMO_CONTENT.people.find((p) => p.email === email);
  if (!person) throw new Error("demo seed names an unknown person: " + email);
  if (!person.name.endsWith(DEMO_MARK)) throw new Error("demo seed person is not marked demo: " + email);
  return person;
}

/** Insert the sample rows. Caller checks the database is empty first. */
export function writeDemoContent(): void {
  for (const person of DEMO_CONTENT.people) {
    personByEmail(person.email);
    upsertUser({ id: person.email, email: person.email, name: person.name.replace(DEMO_MARK, ""), roles: ["demo"] }, "ui");
    renameUser(person.email, person.name, "ui");
  }

  const learningIds = new Map<string, string>();
  for (const learning of DEMO_CONTENT.learnings) {
    personByEmail(learning.author);
    const row = createLearning(
      {
        authorId: learning.author,
        title: learning.title,
        body: learning.body,
        tags: learning.tags,
        repo: learning.repo ?? null,
        confidence: learning.confidence,
        kind: learning.kind,
        appliesTo: learning.appliesTo,
        checkBy: learning.checkBy,
        supersedesId: learning.supersedes ? learningIds.get(learning.supersedes) : undefined,
        confirmNotDuplicate: true,
      },
      "ui",
    );
    learningIds.set(learning.key, row.id);
  }
  writeDemoHistory(learningIds);

  for (const item of DEMO_CONTENT.votes) {
    const id = learningIds.get(item.learning);
    if (!id) throw new Error("demo seed vote names an unknown learning: " + item.learning);
    vote(id, item.voter, "helpful", "ui");
  }

  for (const item of DEMO_CONTENT.kudos) {
    const id = learningIds.get(item.learning);
    if (!id) throw new Error("demo seed kudos names an unknown learning: " + item.learning);
    giveKudos(id, item.voter, item.note, "ui");
  }

  const threadIds = new Map<string, string>();
  for (const message of DEMO_CONTENT.messages) {
    personByEmail(message.from);
    if (message.to) personByEmail(message.to);
    const sent = send(
      {
        fromId: message.from,
        to: message.to,
        threadId: message.thread ? threadIds.get(message.thread) : undefined,
        subject: message.subject,
        body: message.body,
      },
      "ui",
    );
    threadIds.set(message.key, sent.thread.id);
  }

  for (const todo of DEMO_CONTENT.todos) {
    personByEmail(todo.owner);
    createTodo({ ownerId: todo.owner, title: todo.title, body: todo.body, dueAt: todo.dueAt }, "ui");
  }
}

/** SQLite datetime, the given number of days before now. */
function daysAgo(days: number | undefined): string {
  return new Date(Date.now() - (days ?? 0) * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Dates, confirmations, flags and pins of the sample, set after the rows exist. The dates are
 * relative to the seed run, so a fresh memory stays fresh and a stale one stays stale.
 */
function writeDemoHistory(learningIds: Map<string, string>): void {
  const db = getDb();
  const maintainer = DEMO_CONTENT.people.find((p) => p.email.startsWith("lea."))?.email ?? DEMO_CONTENT.people[0].email;
  for (const learning of DEMO_CONTENT.learnings) {
    const id = learningIds.get(learning.key)!;
    const made = daysAgo(learning.daysAgo);
    db.prepare("UPDATE learnings SET created_at = ?, updated_at = ?, checked_at = ? WHERE id = ?").run(made, made, made, id);
    for (const c of learning.confirmations ?? []) {
      personByEmail(c.by);
      confirm(id, c.by, c.note, "ui");
      db.prepare("UPDATE votes SET created_at = ? WHERE learning_id = ? AND voter_id = ? AND kind = 'confirm'").run(daysAgo(c.daysAgo), id, c.by);
    }
    for (const f of learning.flags ?? []) {
      personByEmail(f.by);
      flag(id, f.by, "ui", f.note);
      db.prepare("UPDATE votes SET created_at = ? WHERE learning_id = ? AND voter_id = ? AND kind = 'flag'").run(daysAgo(f.daysAgo), id, f.by);
    }
    if (learning.pinned) {
      db.prepare("UPDATE learnings SET pinned = 1, pinned_by = ?, pinned_at = ? WHERE id = ?").run(maintainer, made, id);
    }
    // The last check is the newest confirmation, or the day it was made.
    const last = (learning.confirmations ?? []).map((c) => daysAgo(c.daysAgo)).sort().at(-1);
    db.prepare("UPDATE learnings SET checked_at = ? WHERE id = ?").run(last && last > made ? last : made, id);
  }
}

/**
 * BAB_SEED_DEMO: load the sample into an empty database, once. A database that
 * already has a person or any content is left alone, so a restart adds nothing
 * and a real brain never gains sample rows.
 */
export function seedDemoIfEmpty(): boolean {
  if (!config().seedDemo) return false;
  if (brainHasContent()) {
    console.log("[demo] BAB_SEED_DEMO is on and this brain already has content, so nothing was added");
    return false;
  }
  writeDemoContent();
  console.log("[demo] loaded sample memories into an empty brain");
  return true;
}
