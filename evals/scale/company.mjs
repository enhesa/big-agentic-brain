// == scale company: makes the people of a made-up company, for a throwaway BAB only. run.sh calls it.
//   node company.mjs tokens <people> <file>   writes a token for each person, made for this run
//   node company.mjs fill <people> <store>    adds the people and the store's memories straight to /data/bab.db
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const [job, count, file] = process.argv.slice(2);
const people = Array.from({ length: Number(count) }, (_, i) => ({ email: `person.${String(i).padStart(5, "0")}@example.com`, name: `Person ${i}` }));

if (job === "tokens") {
  writeFileSync(file, people.map(({ email }) => `${randomBytes(24).toString("hex")}=${email}`).join("\n"));
} else {
  const { memories } = JSON.parse(readFileSync(file, "utf8"));
  const db = new DatabaseSync("/data/bab.db");
  db.exec("PRAGMA busy_timeout = 60000; BEGIN");
  const person = db.prepare("INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)");
  for (const { email, name } of people) person.run(email, email, name);
  const memory = db.prepare("INSERT INTO learnings (id, author_id, title, body, tags, aliases, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?), datetime('now', ?))");
  memories.forEach((m, i) => {
    // Spread over the last 230 days, as in a store that grew.
    const age = `-${((memories.length - i) * 300) % 20_000_000} seconds`;
    memory.run(`${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, people[i % people.length].email, m.title, m.body, JSON.stringify(m.tags), JSON.stringify(m.aliases), age, age);
  });
  db.exec("COMMIT; ANALYZE learnings");
  const rows = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
  console.log(`${rows("users")} people, ${rows("learnings")} memories`);
}
