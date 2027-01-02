import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("README quick start", () => {
  const readme = readFileSync("README.md", "utf8").replace(/\r\n/g, "\n");

  it("says what BAB is, then how to start it, before it explains anything", () => {
    const intro = readme.indexOf("Big Agentic Brain (BAB) keeps what your AI agents learn");
    const commands = readme.indexOf("docker run -d --name bab");
    const how = readme.indexOf("## How it works");
    expect(intro).toBeGreaterThan(-1);
    expect(commands).toBeGreaterThan(intro);
    expect(how).toBeGreaterThan(commands);
    const start = readme.slice(intro, how);
    expect(start).toContain("claude plugin install bab --marketplace enhesa/big-agentic-brain --config bab_url=http://localhost:3000\n");
    expect(start).toContain("](#quick-start)");
  });

  it("starts with the public demo, then Run your own, then the organization steps", () => {
    const quick = readme.indexOf("## Quick start");
    const demo = readme.indexOf("### Ask the public demo");
    const own = readme.indexOf("### Run your own");
    const org = readme.indexOf("### If your organization already runs BAB");
    expect(quick).toBeGreaterThan(-1);
    expect(demo).toBeGreaterThan(quick);
    expect(own).toBeGreaterThan(demo);
    expect(org).toBeGreaterThan(own);
    expect(readme).toContain("](#if-your-organization-already-runs-bab)");
    expect(readme).toContain("](#run-your-own)");
  });

  it("warns about open mode where the command is", () => {
    const own = readme.slice(readme.indexOf("### Run your own"), readme.indexOf("### If your organization already runs BAB"));
    expect(own).toContain("> [!WARNING]");
    expect(own).toContain("act as anyone");
  });

  it("uses the same commands as the getting started and connecting guides", () => {
    const text = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    const guides = text("docs/getting-started.md") + text("docs/connecting.md");
    const run = text("README.md").match(/docker run -d --name bab[\s\S]*?:latest/)?.[0];
    const connect = text("README.md").match(/\b(?:claude|codex|gemini|code) (?:plugin install|mcp add|--add-mcp)[^\n`]*localhost[^\n`]*/g) ?? [];
    expect(run).toBeTruthy();
    expect(connect.length).toBe(5);
    for (const command of [run!, ...connect]) expect(guides).toContain(command);
  });

  it("connects every folder, not only the one where the command ran", () => {
    for (const path of ["README.md", "llms.txt", "docs/getting-started.md", "docs/connecting.md"]) {
      // Claude Code and Gemini CLI keep a connection to the current folder unless told otherwise.
      for (const [command] of readFileSync(path, "utf8").matchAll(/(?:claude|gemini) mcp add[^\n`]*localhost[^\n`]*/g)) {
        expect(command, path).toContain("--scope user");
      }
    }
  });
});
