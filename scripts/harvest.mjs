#!/usr/bin/env node
// Harvest: find learning moments in your own local agent sessions and turn them into draft memories.
// Node built-ins only. Runs on your machine. Nothing is sent anywhere by scan or review.
//
//   node scripts/harvest.mjs scan [--days 14] [--dir <projects dir>] [--out harvest-drafts.json]
//   node scripts/harvest.mjs review [--draft harvest-drafts.json] [--out harvest-review.md]
//   node scripts/harvest.mjs export [--draft harvest-drafts.json] [--existing memories.json] [--bab-url <url>]
//   node scripts/harvest.mjs prompt [--draft harvest-drafts.json] [--instructions harvest.md] [--out harvest-prompt.md]
//   node scripts/harvest.mjs apply --answers answers.json [--draft harvest-drafts.json]
//
// --adapter claude-code (default) or codex. Cursor is not read yet: its local transcript format is not stable or documented.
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

// ---- Codex adapter -------------------------------------------------------------------------
/** Codex CLI: rollout JSONL files under ~/.codex/sessions/YYYY/MM/DD. */
export const codex = {
  name: "codex",
  defaultDir: () => path.join(homedir(), ".codex", "sessions"),
  sessions(dir, sinceMs = 0) {
    return walk(dir).filter((f) => f.mtime >= sinceMs).map((f) => parseCodexSession(readFileSync(f.p, "utf8"), f.p));
  },
};
function codexCommand(args) {
  const c = Array.isArray(args?.command) ? args.command : args?.cmd ?? args?.command;
  if (Array.isArray(c)) {
    // ["bash", "-lc", "pnpm test"] is the command "pnpm test".
    if (c.length === 3 && /(?:^|\/)(?:ba|z)?sh$/.test(c[0]) && /^-l?c$/.test(c[1])) return String(c[2]);
    return c.join(" ");
  }
  return String(c ?? "");
}
function codexResult(output) {
  let text = typeof output === "string" ? output : JSON.stringify(output ?? "");
  let code = null;
  try {
    const o = JSON.parse(text);
    if (o && typeof o === "object") {
      code = o.metadata?.exit_code ?? o.exit_code ?? null;
      text = String(o.output ?? text);
    }
  } catch {
    const m = /(?:Exit code|Process exited with code):?\s*(-?\d+)/i.exec(text);
    if (m) code = Number(m[1]);
  }
  return { text, failed: code !== null && code !== 0 };
}
export function parseCodexSession(raw, file = "") {
  const steps = [];
  const pending = new Map();
  const meta = { repo: null, branch: null, date: null, id: file };
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === "session_meta" || ev.type === "meta") {
      const p = ev.payload ?? ev;
      if (p.id) meta.id = p.id;
      if (p.cwd) meta.repo = path.basename(p.cwd);
      if (p.git?.branch) meta.branch = p.git.branch;
      if (p.timestamp) meta.date = String(p.timestamp).slice(0, 10);
      continue;
    }
    if (!meta.date && ev.timestamp) meta.date = String(ev.timestamp).slice(0, 10);
    const item = ev.type === "response_item" ? ev.payload : ev;
    if (!item || typeof item !== "object") continue;
    if (item.type === "function_call" || item.type === "local_shell_call") {
      let args = item.arguments ?? item.action;
      if (typeof args === "string") { try { args = JSON.parse(args); } catch { args = { command: args }; } }
      pending.set(item.call_id ?? item.id, codexCommand(args));
    } else if (item.type === "function_call_output" && pending.has(item.call_id)) {
      const r = codexResult(item.output);
      steps.push({ kind: "command", command: pending.get(item.call_id), output: r.text, failed: r.failed });
    } else if (item.type === "message" && item.role === "user") {
      const t = (Array.isArray(item.content) ? item.content : []).map((c) => c?.text ?? "").join("\n");
      // Codex puts its own context blocks in user messages; they are not the person speaking.
      if (t.trim() && !/^\s*<(?:environment_context|user_instructions)>/.test(t)) steps.push({ kind: "user", text: t });
    }
  }
  return { meta, steps };
}
ADAPTERS.codex = codex;

// ---- the person's own agent drafts ---------------------------------------------------------
/**
 * The drafting prompt for the person's own agent: the served instructions, then each draft's
 * masked evidence. The agent answers with a JSON list; apply merges it. Rules-only drafts need none
 * of this. If that agent uses a remote model, the evidence goes to that model: ask first.
 */
export function draftPrompt(drafts, instructions) {
  return [instructions.trim(), "", "## Drafts", ""]
    .concat(drafts.map((d) => "### " + d.id + " (" + d.rule + ")\n\n" + d.body + "\n"))
    .join("\n");
}
const FIELD_MAX = { title: 160, cause: 600, fix: 600 };
export function applyAnswers(drafts, answers) {
  const byId = new Map((Array.isArray(answers) ? answers : []).map((a) => [String(a?.id), a]));
  return drafts.map((d) => {
    const a = byId.get(d.id);
    if (!a) return d;
    const clip = (v, n) => mask(String(v ?? "").replace(/\s+/g, " ").trim()).slice(0, n);
    const title = clip(a.title, FIELD_MAX.title) || d.title;
    const cause = clip(a.cause, FIELD_MAX.cause);
    const fix = clip(a.fix, FIELD_MAX.fix);
    const tags = Array.isArray(a.tags) ? a.tags.map((t) => clip(t, 40).toLowerCase()).filter(Boolean).slice(0, 8) : d.tags;
    const appliesTo = Array.isArray(a.appliesTo) ? a.appliesTo.map((t) => clip(t, 40).toLowerCase()).filter(Boolean).slice(0, 6) : d.appliesTo;
    return { ...d, title, body: [cause && "Cause: " + cause, fix && "Fix: " + fix].filter(Boolean).join("\n") || d.body, tags: [...new Set(["harvest", ...tags])], ...(appliesTo ? { appliesTo } : {}), drafted: "agent" };
  });
}

// ---- dedup through bab_search, after approval only ----------------------------------------
const words = (s) => new Set(norm(s).split(" ").filter((w) => w.length > 2));
export function similarity(a, b) {
  const x = words(a), y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}
/**
 * Marks approved drafts that the brain already holds. search(title) returns the brain's top
 * results ({ id, title }). Only approved drafts are searched, so no unapproved draft text ever
 * reaches the server.
 */
export async function dedupApproved(drafts, search, threshold = 0.6) {
  const out = [];
  for (const d of drafts) {
    if (d.approved !== true) { out.push(d); continue; }
    const hits = await search(d.title);
    const match = (hits ?? []).find((h) => similarity(h.title, d.title) >= threshold);
    out.push(match ? { ...d, duplicateOf: match.id } : d);
  }
  return out;
}
/** bab_search over HTTP: the brain's REST search. A token, if any, comes from BAB_TOKEN. */
export function restSearch(babUrl, env = process.env) {
  const base = String(babUrl).replace(/\/+$/, "");
  if (!/^https:\/\/|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(base.replace(/(\/\/[^/]+).*/, "$1"))) throw new Error("--bab-url must be https, or http on localhost");
  return async (q) => {
    const res = await fetch(base + "/api/learnings?limit=3&q=" + encodeURIComponent(q), {
      headers: env.BAB_TOKEN ? { authorization: "Bearer " + env.BAB_TOKEN } : {},
    });
    if (!res.ok) throw new Error("search failed: HTTP " + res.status);
    const body = await res.json();
    return (body.results ?? []).map((r) => ({ id: r.id, title: r.title }));
  };
}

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
    if (d.approved !== true || d.duplicateOf || known.has(norm(d.title))) continue;
    known.add(norm(d.title));
    out.push({ title: d.title, body: d.body + "\nSource: session " + d.source.session + (d.source.repo ? ", repo " + d.source.repo : "") + (d.source.branch ? ", branch " + d.source.branch : "") + (d.source.date ? ", " + d.source.date : ""), tags: d.tags, ...(d.appliesTo ? { appliesTo: d.appliesTo } : {}) });
  }
  return out;
}

function arg(argv, name, dflt) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; }
export async function main(argv) {
  const cmd = argv[0];
  if (cmd === "scan") {
    const r = scan({ dir: arg(argv, "--dir"), days: Number(arg(argv, "--days", 14)), adapter: arg(argv, "--adapter", "claude-code") });
    const out = arg(argv, "--out", "harvest-drafts.json");
    writeFileSync(out, JSON.stringify(r.drafts, null, 2));
    console.log("sessions scanned: " + r.sessions + ", learning moments found: " + r.drafts.length + ", drafts in " + out);
  } else if (cmd === "review") {
    const drafts = JSON.parse(readFileSync(arg(argv, "--draft", "harvest-drafts.json"), "utf8"));
    const out = arg(argv, "--out", "harvest-review.md");
    writeFileSync(out, reviewMarkdown(drafts));
    console.log("review list in " + out);
  } else if (cmd === "export") {
    let drafts = JSON.parse(readFileSync(arg(argv, "--draft", "harvest-drafts.json"), "utf8"));
    const ex = arg(argv, "--existing");
    const url = arg(argv, "--bab-url");
    if (url) drafts = await dedupApproved(drafts, restSearch(url));
    const skipped = drafts.filter((d) => d.duplicateOf).length;
    if (skipped) console.error(skipped + " approved draft(s) already in the brain, left out");
    console.log(JSON.stringify(exportApproved(drafts, ex ? JSON.parse(readFileSync(ex, "utf8")) : []), null, 2));
  } else if (cmd === "prompt") {
    const drafts = JSON.parse(readFileSync(arg(argv, "--draft", "harvest-drafts.json"), "utf8"));
    const ins = arg(argv, "--instructions");
    const out = arg(argv, "--out", "harvest-prompt.md");
    writeFileSync(out, draftPrompt(drafts, ins ? readFileSync(ins, "utf8") : "Fetch <bab>/instructions/harvest.md and follow it."));
    console.log("prompt for your own agent in " + out + ". If that agent uses a remote model, the masked evidence goes to it.");
  } else if (cmd === "apply") {
    const file = arg(argv, "--draft", "harvest-drafts.json");
    const drafts = JSON.parse(readFileSync(file, "utf8"));
    const answers = JSON.parse(readFileSync(arg(argv, "--answers", "harvest-answers.json"), "utf8"));
    writeFileSync(file, JSON.stringify(applyAnswers(drafts, answers), null, 2));
    console.log("drafts updated in " + file + "; review them before you approve");
  } else {
    console.log("usage: node scripts/harvest.mjs scan|review|export (see the top of this file)");
    return 1;
  }
  return 0;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
