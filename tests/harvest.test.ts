import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportApproved, findMoments, mask, parseClaudeSession, scan } from "../scripts/harvest.mjs";

type Step = [string, string, boolean] | ["user", string];
let n = 0;
/** One Claude Code session as JSONL, built at runtime. */
function session(steps: Step[]): string {
  const lines: string[] = [JSON.stringify({ type: "user", cwd: "/work/acme-shop", gitBranch: "fix/cart", sessionId: "s" + ++n, timestamp: "2026-12-01T10:00:00Z", message: { content: "start" } })];
  for (const s of steps) {
    if (s[0] === "user") { lines.push(JSON.stringify({ type: "user", message: { content: s[1] } })); continue; }
    const id = "t" + ++n;
    lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: s[0] } }] } }));
    lines.push(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: s[1], is_error: s[2] }] } }));
  }
  return lines.join("\n");
}
const ok = (c: string, o = "done"): Step => [c, o, false];
const bad = (c: string, o: string): Step => [c, "Exit code 1\n" + o, true];

// Planted learning moments (rule, session) and sessions with none.
const PLANTED: { rule: string; steps: Step[] }[] = [
  { rule: "test-red-green", steps: [bad("pnpm test cart", "FAIL cart.spec rounding expected 1001 got 1000"), ok("sed -i s/a/b/ cart.ts"), ok("pnpm test cart", "PASS")] },
  { rule: "test-red-green", steps: [bad("pytest tests/test_dates.py", "AssertionError: tomorrow"), ok("vim dates.py"), ok("pytest tests/test_dates.py", "1 passed")] },
  { rule: "fail-then-success", steps: [bad("docker build .", "error: no match for platform linux/arm64"), ok("docker build --platform linux/amd64 .")] },
  { rule: "fail-then-success", steps: [bad("git push", "rejected: non-fast-forward"), ok("git pull --rebase"), ok("git push")] },
  { rule: "repeated-error", steps: [bad("node worker.js", "Error: ECONNRESET in checkout worker after 30000 ms"), ok("ls"), bad("node worker.js --retry 2", "Error: ECONNRESET in checkout worker after 45000 ms")] },
  { rule: "user-correction", steps: [ok("pnpm test"), ["user", "No, use pnpm test:ci, the bare one skips the DB reset"]] },
  { rule: "user-correction", steps: [ok("npm install"), ["user", "Don't use npm here, this repo uses pnpm"]] },
];
const CLEAN: Step[][] = [
  [ok("ls"), ok("cat README.md"), ok("pnpm test", "PASS")],
  [ok("git status"), ["user", "Great, thanks. Now add a changelog line."], ok("git commit -m x")],
  [bad("curl https://example.com/health", "Exit code 7 connection refused")],
];

function fixtureDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "harvest-"));
  mkdirSync(path.join(dir, "p"));
  PLANTED.forEach((p, i) => writeFileSync(path.join(dir, "p", "planted" + i + ".jsonl"), session(p.steps)));
  CLEAN.forEach((c, i) => writeFileSync(path.join(dir, "p", "clean" + i + ".jsonl"), session(c)));
  return dir;
}

describe("harvest", () => {
  it("finds the planted learning moments (precision and recall on the fixtures)", () => {
    const dir = fixtureDir();
    const r = scan({ dir, days: 36500 });
    expect(r.sessions).toBe(PLANTED.length + CLEAN.length);
    let tp = 0;
    PLANTED.forEach((p, i) => {
      const found = findMoments(parseClaudeSession(session(p.steps)));
      if (found.some((m: { rule: string }) => m.rule === p.rule)) tp++;
    });
    const fp = r.drafts.length - tp;
    const precision = tp / r.drafts.length;
    const recall = tp / PLANTED.length;
    console.log("harvest fixtures: planted " + PLANTED.length + ", found " + r.drafts.length + ", true " + tp + ", false " + fp + ", precision " + precision.toFixed(2) + ", recall " + recall.toFixed(2));
    expect(recall).toBe(1);
    expect(precision).toBeGreaterThanOrEqual(0.85);
  });

  it("masks secret-shaped strings in drafts", () => {
    const tok = "gh" + "p_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    const steps: Step[] = [bad("curl -H 'Authorization: Bearer " + tok + "' api", "401 token " + tok), ok("curl -H 'Authorization: Bearer x' api")];
    const s = parseClaudeSession(session(steps));
    const dir = mkdtempSync(path.join(tmpdir(), "harvest-s-"));
    writeFileSync(path.join(dir, "a.jsonl"), session(steps));
    const { drafts } = scan({ dir, days: 36500 });
    expect(s.steps.filter((x: { kind: string }) => x.kind === "command")).toHaveLength(2);
    expect(JSON.stringify(drafts)).not.toContain(tok);
    expect(mask("api_key=" + "abc123secretvalue")).toBe("api_key=[redacted:assignment]");
    expect(mask("mail " + "ana" + "@example.com")).toContain("[redacted:email]");
  });

  it("exports only approved drafts, without transcript text, and dedups against existing memories", () => {
    const drafts = [
      { id: "1", rule: "x", approved: true, title: "Fixed: docker build", body: "b", tags: ["harvest"], source: { session: "abc", repo: "acme", branch: "main", date: "2026-12-01" } },
      { id: "2", rule: "x", approved: false, title: "Not approved", body: "b", tags: [], source: { session: "abc" } },
      { id: "3", rule: "x", approved: true, title: "Fixed:  Docker build!", body: "b", tags: [], source: { session: "abc" } },
      { id: "4", rule: "x", approved: true, title: "Already known", body: "b", tags: [], source: { session: "abc" } },
    ];
    const out = exportApproved(drafts, [{ title: "already known" }]);
    expect(out.map((d: { title: string }) => d.title)).toEqual(["Fixed: docker build"]);
    expect(out[0].body).toContain("Source: session abc, repo acme, branch main, 2026-12-01");
    expect(Object.keys(out[0]).sort()).toEqual(["body", "tags", "title"]);
  });
});
