// big_bulk_load.mjs: runs INSIDE the BAB container. Inserts the memories straight into BAB's learnings table (the FTS trigger indexes them).
// This bypasses the HTTP write path and so the duplicate guard. usage: node big_bulk_load.mjs <batch.json> <out.json>
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const rows = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const db = new DatabaseSync("/data/bab.db");
db.exec("PRAGMA busy_timeout = 60000");
const ins = db.prepare(`INSERT INTO learnings (id, author_id, title, body, tags, aliases, created_at, updated_at)
  VALUES (?, 'bench@example.com', ?, ?, ?, ?, datetime('now', ?), datetime('now', ?))`);
const t0 = performance.now();
db.exec("BEGIN");
rows.forEach((r, i) => {
  const off = "-" + (rows.length - i) + " seconds";
  ins.run(r.id, r.title, r.body, JSON.stringify(r.tags), JSON.stringify(r.aliases), off, off);
});
db.exec("COMMIT");
const s = (performance.now() - t0) / 1000;
fs.writeFileSync(process.argv[3], JSON.stringify({ load_s: s, n: rows.length, count: db.prepare("select count(*) c from learnings").get().c }));
console.log("loaded", rows.length, "in", s.toFixed(1), "s");
