import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyAnswers, dedupApproved, draftPrompt, exportApproved, findMoments, parseCodexSession, scan } from "../scripts/harvest.mjs";

type Step = [string, string, number] | ["user", string];
let n = 0;
/** One Codex CLI rollout file, built at runtime. */
function codexSession(steps: Step[]): string {
  const lines: string[] = [
    JSON.stringify({ type: "session_meta", payload: { id: "c" + ++n, cwd: "/work/acme-shop", timestamp: "2026-12-02T09:00:00Z", git: { branch: "fix/tax" } } }),
    JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } }),
  ];
  for (const s of steps) {
    if (s[0] === "user") {
      lines.push(JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: s[1] }] } }));
      continue;
    }
    const id = "call" + ++n;
    lines.push(JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: id, arguments: JSON.stringify({ command: ["bash", "-lc", s[0]] }) } }));
    lines.push(JSON.stringify({ type: "response_item", payload: { type: "function_call_output", call_id: id, output: JSON.stringify({ output: s[1], metadata: { exit_code: s[2] } }) } }));
  }
  return lines.join("\n");
}

const PLANTED: { rule: string; steps: Step[] }[] = [
  { rule: "test-red-green", steps: [["cargo test tax", "test tax::rounding FAILED", 101], ["cargo test tax", "test result: ok", 0]] },
  { rule: "fail-then-success", steps: [["npm publish", "E403 forbidden", 1], ["npm publish --access public", "ok", 0]] },
  { rule: "user-correction", steps: [["ls", "a b", 0], ["user", "No, use the staging database, not prod"]] },
];
const CLEAN: Step[][] = [[["git status", "clean", 0], ["user", "Thanks, looks good."]]];

describe("harvest: Codex adapter", () => {
  it("reads commands, exit codes and the person's words, and skips Codex's own context", () => {
    const s = parseCodexSession(codexSession(PLANTED[0].steps));
    expect(s.meta).toMatchObject({ repo: "acme-shop", branch: "fix/tax", date: "2026-12-02" });
    expect(s.steps.map((x: { kind: string }) => x.kind)).toEqual(["command", "command"]);
    expect(s.steps[0]).toMatchObject({ command: "cargo test tax", failed: true });
  });

  it("finds the planted moments in Codex sessions (precision and recall)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "harvest-codex-"));
    mkdirSync(path.join(dir, "2026", "12", "02"), { recursive: true });
    PLANTED.forEach((p, i) => writeFileSync(path.join(dir, "2026", "12", "02", "rollout-p" + i + ".jsonl"), codexSession(p.steps)));
    CLEAN.forEach((c, i) => writeFileSync(path.join(dir, "2026", "12", "02", "rollout-c" + i + ".jsonl"), codexSession(c)));
    const r = scan({ dir, days: 36500, adapter: "codex" });
    let tp = 0;
    for (const p of PLANTED) if (findMoments(parseCodexSession(codexSession(p.steps))).some((m: { rule: string }) => m.rule === p.rule)) tp++;
    console.log("harvest codex fixtures: planted " + PLANTED.length + ", found " + r.drafts.length + ", true " + tp + ", precision " + (tp / r.drafts.length).toFixed(2) + ", recall " + (tp / PLANTED.length).toFixed(2));
    expect(tp).toBe(PLANTED.length);
    expect(r.drafts.length).toBe(PLANTED.length);
  });
});

describe("harvest: the person's own agent drafts", () => {
  const draft = { id: "d1", rule: "fail-then-success", approved: false, title: "Fixed: npm publish", body: "Failed: npm publish", tags: ["harvest", "fail-then-success"], source: { session: "abc" } };

  it("builds one prompt from the served instructions and the masked evidence", () => {
    const p = draftPrompt([draft], "# Harvest instructions");
    expect(p).toContain("# Harvest instructions");
    expect(p).toContain("### d1 (fail-then-success)");
  });

  it("merges the agent's answer, masks it again, and keeps drafts it skipped", () => {
    const tok = "gh" + "p_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";
    const out = applyAnswers([draft, { ...draft, id: "d2" }], [
      { id: "d1", title: "npm publish fails with E403 on a scoped package", cause: "Scoped packages are private by default. Token " + tok, fix: "Publish with --access public.", tags: ["npm", "publish"], appliesTo: ["node"] },
    ]);
    expect(out[0].title).toBe("npm publish fails with E403 on a scoped package");
    expect(out[0].body).toContain("Fix: Publish with --access public.");
    expect(JSON.stringify(out)).not.toContain(tok);
    expect(out[0].tags).toEqual(["harvest", "npm", "publish"]);
    expect(out[0].appliesTo).toEqual(["node"]);
    expect(out[0].approved).toBe(false);
    expect(out[1]).toEqual({ ...draft, id: "d2" });
  });
});

describe("harvest: dedup through bab_search", () => {
  it("searches only approved drafts and leaves out what the brain already holds", async () => {
    const searched: string[] = [];
    const search = async (q: string) => {
      searched.push(q);
      return [{ id: "m1", title: "npm publish fails with E403 on a scoped package" }];
    };
    const drafts = [
      { id: "a", approved: true, title: "npm publish fails with E403 on scoped package", body: "b", tags: [], source: { session: "s" } },
      { id: "b", approved: true, title: "Docker build fails on arm64 laptops", body: "b", tags: [], source: { session: "s" } },
      { id: "c", approved: false, title: "Private draft text that must not leave", body: "b", tags: [], source: { session: "s" } },
    ];
    const out = await dedupApproved(drafts, search);
    expect(searched).toEqual(["npm publish fails with E403 on scoped package", "Docker build fails on arm64 laptops"]);
    expect(out[0].duplicateOf).toBe("m1");
    expect(out[1].duplicateOf).toBeUndefined();
    expect(exportApproved(out).map((d: { title: string }) => d.title)).toEqual(["Docker build fails on arm64 laptops"]);
  });
});

describe("GET /instructions/harvest.md", () => {
  it("serves the drafting prompt with the brain's origin", async () => {
    const { GET } = await import("../app/instructions/harvest.md/route");
    const res = await GET(new Request("https://bab.example.com/instructions/harvest.md", { headers: { host: "bab.example.com" } }) as never);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("bab.example.com");
    expect(text).not.toContain("<origin>");
    expect(text).toContain("Do not guess.");
  });
});
