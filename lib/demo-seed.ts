/**
 * Sample brain used by BAB_SEED_DEMO and by scripts/seed-demo.sh. One file
 * (content/demo-seed.json) so the two cannot drift. People are marked demo:
 * the display name ends with " (demo)" and the roles column is "demo".
 */
import content from "../content/demo-seed.json";
import { config } from "./config";
import { getDb } from "./db";
import { create as createLearning, giveKudos, vote } from "./learnings";
import { send } from "./messages";
import { create as createTodo } from "./todos";
import { renameUser, upsertUser } from "./users";
import type { LearningConfidence } from "./types";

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

/** True when this database already holds a person or anything they wrote. */
export function brainHasContent(): boolean {
  const row = getDb()
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM users) +
         (SELECT COUNT(*) FROM learnings) +
         (SELECT COUNT(*) FROM messages) +
         (SELECT COUNT(*) FROM todos) AS n`,
    )
    .get() as { n: number };
  return row.n > 0;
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
      },
      "ui",
    );
    learningIds.set(learning.key, row.id);
  }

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
