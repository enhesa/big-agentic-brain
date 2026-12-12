#!/usr/bin/env node
// Harvest: find learning moments in your own local agent sessions and turn them into draft memories.
// Node built-ins only. Runs on your machine. Nothing is sent anywhere by scan or review.
//
//   node scripts/harvest.mjs scan [--days 14] [--dir <projects dir>] [--out harvest-drafts.json]
//   node scripts/harvest.mjs review [--draft harvest-drafts.json] [--out harvest-review.md]
//   node scripts/harvest.mjs export [--draft harvest-drafts.json] [--existing memories.json]
//
// scan reads Claude Code transcripts (~/.claude/projects/**/*.jsonl) through an adapter. Other agents
// (Codex, Cursor) plug in as more adapters with the same shape: { name, sessions(dir, since) }.
// Rules, not a model, find the moments: a failed command then a related success, the same error seen
// twice, a test going from red to green, and a user correction. Each draft carries a masked evidence
// excerpt and a source anchor (session hash, repo, branch, date). Drafts start with approved: false.
// export prints only approved drafts, deduplicated, as bab_learn arguments for your own agent to send.
// No transcript text is ever uploaded; only the title, body and tags you approved.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EXCERPT_CHARS = 280;
const WINDOW = 8; // a related success must come within this many commands of the failure

// ---- masking -------------------------------------------------------------------------------
const MASKS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "private key"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "bearer token"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|npm_[A-Za-z0-9]{36})|(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, "token"],
  [/(?<![\w-])([\w-]*(?:key|token|secret|passw(?:or)?d|pwd))(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"',;]+)/gi, "assignment", "$1$2"],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "email"],
  [/\b[A-Fa-f0-9]{40,}\b/g, "hex secret"],
];
export function mask(text) {
  let out = String(text ?? "");
  for (const [re, kind, keep] of MASKS) out = out.replace(re, (...m) => (keep ? m[1] + m[2] : "") + "[redacted:" + kind + "]");
  return out;
}
const excerpt = (t) => mask(String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 4 * EXCERPT_CHARS)).slice(0, EXCERPT_CHARS);

// ---- adapters ------------------------------------------------------------------------------
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith(".jsonl")) out.push({ p, mtime: st.mtimeMs });
  }
  return out;
}
function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "string" ? c : c?.text ?? (typeof c?.content === "string" ? c.content : text(c?.content)) ?? "")).join("\n");
  return "";
}
/** Claude Code: one JSONL file per session. Returns sessions as a list of neutral steps. */
export const claudeCode = {
  name: "claude-code",
  defaultDir: () => path.join(homedir(), ".claude", "projects"),
  sessions(dir, sinceMs = 0) {
    return walk(dir).filter((f) => f.mtime >= sinceMs).map((f) => parseClaudeSession(readFileSync(f.p, "utf8"), f.p));
  },
};
export function parseClaudeSession(raw, file = "") {
  const steps = [];
  const pending = new Map();
  let meta = { repo: null, branch: null, date: null, id: file };
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.cwd && !meta.repo) meta.repo = path.basename(ev.cwd);
    if (ev.gitBranch && !meta.branch) meta.branch = ev.gitBranch;
    if (ev.timestamp && !meta.date) meta.date = String(ev.timestamp).slice(0, 10);
    if (ev.sessionId) meta.id = ev.sessionId;
    const content = ev.message?.content;
    if (ev.type === "assistant" && Array.isArray(content)) {
      for (const c of content) if (c?.type === "tool_use" && c.name === "Bash") pending.set(c.id, String(c.input?.command ?? ""));
    } else if (ev.type === "user") {
      if (Array.isArray(content) && content.some((c) => c?.type === "tool_result")) {
        for (const c of content) {
          if (c?.type !== "tool_result" || !pending.has(c.tool_use_id)) continue;
          const out = text(c.content);
          const failed = c.is_error === true || /(?:^|\n)(?:Exit code|exit status) [1-9]/i.test(out);
          steps.push({ kind: "command", command: pending.get(c.tool_use_id), output: out, failed });
        }
      } else {
        const t = text(content);
        if (t.trim()) steps.push({ kind: "user", text: t });
      }
    }
  }
  return { meta, steps };
}
export const ADAPTERS = { "claude-code": claudeCode };

// ---- rules ---------------------------------------------------------------------------------
const TEST_RE = /\b(?:test|vitest|jest|pytest|mocha|go test|cargo test|rspec|phpunit)\b/;
export function fingerprint(output) {
  const line = String(output).split("\n").find((l) => /error|failed|exception|cannot|not found|denied/i.test(l)) ?? String(output).split("\n")[0] ?? "";
  return line.replace(/\/[\w./-]+/g, "<path>").replace(/0x[0-9a-f]+|\d+/gi, "<n>").replace(/\s+/g, " ").trim().slice(0, 160).toLowerCase();
}
const head = (cmd) => String(cmd).trim().split(/\s+/).filter((w) => !/^(?:sudo|npx|env|[A-Z_]+=\S*)$/.test(w)).slice(0, 2).join(" ");
const CORRECTION_RE = /^(?:no\b|nope\b|don'?t\b|do not\b|stop\b|wrong\b|that'?s (?:not|wrong)|actually\b|instead\b)|\b(?:not like that|use .+ instead)\b/i;

export function findMoments(session) {
  const moments = [];
  const { steps } = session;
  const used = new Set();
  const seen = new Map();
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.kind === "user") {
      if (i > 0 && CORRECTION_RE.test(s.text.trim())) moments.push({ rule: "user-correction", at: i, evidence: [s.text] });
      continue;
    }
    if (!s.failed) continue;
    const fp = fingerprint(s.output);
    const prev = seen.get(fp);
    if (prev !== undefined && !used.has("rep:" + fp)) {
      used.add("rep:" + fp);
      moments.push({ rule: "repeated-error", at: i, evidence: [steps[prev].command, s.output] });
    }
    if (prev === undefined) seen.set(fp, i);
    if (used.has(i)) continue;
    let cmds = 0;
    for (let j = i + 1; j < steps.length && cmds < WINDOW; j++) {
      const t = steps[j];
      if (t.kind !== "command") continue;
      cmds++;
      if (t.failed) { if (head(t.command) === head(s.command)) used.add(j); continue; }
      const isTest = TEST_RE.test(s.command) && TEST_RE.test(t.command);
      if (isTest || head(t.command) === head(s.command)) {
        moments.push({ rule: isTest ? "test-red-green" : "fail-then-success", at: i, evidence: [s.command, s.output, t.command] });
        break;
      }
    }
  }
  return moments;
}

// ---- drafts --------------------------------------------------------------------------------
const hash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 12);
export function draftFor(session, m) {
  const [a, b, c] = m.evidence.map(excerpt);
  const title =
    m.rule === "user-correction" ? "Correction: " + a.slice(0, 90)
    : m.rule === "repeated-error" ? "Repeated error: " + fingerprint(m.evidence[1]).slice(0, 90)
    : (m.rule === "test-red-green" ? "Test fixed: " : "Fixed: ") + excerpt(m.evidence[0]).slice(0, 90);
  const body = m.rule === "user-correction"
    ? "The person corrected the agent: " + a
    : "Failed: " + a + "\nError: " + (b ?? "") + (c ? "\nWorked: " + c : "");
  return {
    id: hash(session.meta.id + ":" + m.at + ":" + m.rule),
    rule: m.rule,
    approved: false,
    title: mask(title),
    body: mask(body),
    tags: ["harvest", m.rule],
    source: { session: hash(session.meta.id), repo: session.meta.repo, branch: session.meta.branch, date: session.meta.date },
  };
}
/** @param {{ dir?: string, days?: number, adapter?: string, now?: number }} [opts] */
export function scan({ dir, days = 14, adapter = "claude-code", now = Date.now() } = {}) {
  const a = ADAPTERS[adapter];
  if (!a) throw new Error("unknown adapter: " + adapter);
  const sessions = a.sessions(dir ?? a.defaultDir(), now - days * 86400000);
  const drafts = sessions.flatMap((s) => findMoments(s).map((m) => draftFor(s, m)));
  return { sessions: sessions.length, drafts };
}
export function reviewMarkdown(drafts) {
  return ["# Harvest review", "", "Set approved to true in the draft file for each memory you want to keep. Nothing leaves your machine until you send it.", ""]
    .concat(drafts.flatMap((d) => ["## " + d.title, "", "- id: " + d.id + ", rule: " + d.rule, "- source: session " + d.source.session + ", repo " + (d.source.repo ?? "none") + ", branch " + (d.source.branch ?? "none") + ", " + (d.source.date ?? "no date"), "", d.body, ""]))
    .join("\n");
}
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
export function exportApproved(drafts, existing = []) {
  const known = new Set(existing.map((e) => norm(e.title)));
  const out = [];
  for (const d of drafts) {
    if (d.approved !== true || known.has(norm(d.title))) continue;
    known.add(norm(d.title));
    out.push({ title: d.title, body: d.body + "\nSource: session " + d.source.session + (d.source.repo ? ", repo " + d.source.repo : "") + (d.source.branch ? ", branch " + d.source.branch : "") + (d.source.date ? ", " + d.source.date : ""), tags: d.tags });
  }
  return out;
}

function arg(argv, name, dflt) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; }
export function main(argv) {
  const cmd = argv[0];
  if (cmd === "scan") {
    const r = scan({ dir: arg(argv, "--dir"), days: Number(arg(argv, "--days", 14)) });
    const out = arg(argv, "--out", "harvest-drafts.json");
    writeFileSync(out, JSON.stringify(r.drafts, null, 2));
    console.log("sessions scanned: " + r.sessions + ", learning moments found: " + r.drafts.length + ", drafts in " + out);
  } else if (cmd === "review") {
    const drafts = JSON.parse(readFileSync(arg(argv, "--draft", "harvest-drafts.json"), "utf8"));
    const out = arg(argv, "--out", "harvest-review.md");
    writeFileSync(out, reviewMarkdown(drafts));
    console.log("review list in " + out);
  } else if (cmd === "export") {
    const drafts = JSON.parse(readFileSync(arg(argv, "--draft", "harvest-drafts.json"), "utf8"));
    const ex = arg(argv, "--existing");
    console.log(JSON.stringify(exportApproved(drafts, ex ? JSON.parse(readFileSync(ex, "utf8")) : []), null, 2));
  } else {
    console.log("usage: node scripts/harvest.mjs scan|review|export (see the top of this file)");
    return 1;
  }
  return 0;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
