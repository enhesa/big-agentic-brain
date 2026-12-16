// Posts content/demo-seed.json to a running BAB. scripts/seed-demo.sh is the entry point:
// it checks the origin, then runs this. Same file the container flag loads, so the two cannot drift.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const origin = process.env.BAB_ORIGIN;
if (!origin) {
  console.error("BAB_ORIGIN is unset");
  process.exit(1);
}

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content", "demo-seed.json");
const content = JSON.parse(readFileSync(file, "utf8"));
const people = new Map(content.people.map((p) => [p.email, p.name]));

function nameOf(email) {
  const name = people.get(email);
  if (!name) throw new Error("unknown demo person: " + email);
  return name;
}

async function post(email, key, urlPath, body) {
  const res = await fetch(origin + urlPath, {
    method: "POST",
    headers: {
      "X-Bab-Actor-Email": email,
      "X-Bab-Actor-Name": nameOf(email),
      "Content-Type": "application/json",
      "Idempotency-Key": "seed-" + key,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log(res.status + " " + urlPath);
  return { status: res.status, text };
}

async function get(email, urlPath) {
  const res = await fetch(origin + urlPath, {
    headers: {
      "X-Bab-Actor-Email": email,
      "X-Bab-Actor-Name": nameOf(email),
    },
  });
  if (!res.ok) throw new Error("GET " + urlPath + " failed: " + res.status);
  return res.json();
}

function assertOk(result, what) {
  if (result.status < 200 || result.status >= 300) {
    throw new Error(what + " failed: " + result.status + " " + result.text.slice(0, 200));
  }
}

const learningIds = new Map();
for (const learning of content.learnings) {
  const body = {
    title: learning.title,
    body: learning.body,
    tags: learning.tags,
  };
  if (learning.confidence) body.confidence = learning.confidence;
  if (learning.repo) body.repo = learning.repo;
  assertOk(await post(learning.author, learning.key, "/api/learnings", body), learning.key);
  const found = await get(learning.author, "/api/learnings?q=" + encodeURIComponent(learning.title) + "&limit=1");
  const id = found.results?.[0]?.id;
  if (!id) throw new Error("could not find seeded learning: " + learning.title);
  learningIds.set(learning.key, id);
}

for (const [i, item] of content.votes.entries()) {
  const id = learningIds.get(item.learning);
  const result = await post(item.voter, "v" + (i + 1), "/api/learnings/" + id + "/vote", { kind: "helpful" });
  if (result.status !== 409) assertOk(result, "vote " + item.learning);
}

for (const [i, item] of content.kudos.entries()) {
  const id = learningIds.get(item.learning);
  const result = await post(item.voter, "k" + (i + 1), "/api/learnings/" + id + "/kudos", { note: item.note });
  if (result.status !== 409) assertOk(result, "kudos " + item.learning);
}

const threadIds = new Map();
for (const message of content.messages) {
  const body = { body: message.body };
  if (message.thread) body.threadId = threadIds.get(message.thread);
  else body.to = message.to;
  if (message.subject) body.subject = message.subject;
  assertOk(await post(message.from, message.key, "/api/messages", body), message.key);
  if (!message.thread) {
    const inbox = await get(message.to, "/api/inbox");
    const threads = inbox.threads ?? inbox;
    const id = threads[0]?.thread?.id;
    if (!id) throw new Error("could not find seeded thread for " + message.key);
    threadIds.set(message.key, id);
  }
}

for (const [i, todo] of content.todos.entries()) {
  assertOk(
    await post(todo.owner, "t" + (i + 1), "/api/todos", { title: todo.title, dueAt: todo.dueAt, body: todo.body }),
    "todo",
  );
}

for (const person of content.people) {
  assertOk(await post(person.email, "name-" + person.email, "/api/me", { name: person.name }), "rename " + person.email);
}

console.log("done");
