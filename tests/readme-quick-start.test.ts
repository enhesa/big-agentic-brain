import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("README quick start", () => {
  const readme = readFileSync("README.md", "utf8");

  it("says what BAB is, then how to start it, before it explains anything", () => {
    const intro = readme.indexOf("Big Agentic Brain (BAB) is a self-hosted MCP server");
    const commands = readme.indexOf("docker run -d --name bab");
    const how = readme.indexOf("## How it works");
    expect(intro).toBeGreaterThan(-1);
    expect(commands).toBeGreaterThan(intro);
    expect(how).toBeGreaterThan(commands);
    const start = readme.slice(intro, how);
    expect(start).toContain('claude mcp add --transport http bab "http://localhost:3000/mcp?tools=lean"');
    expect(start).toContain("claude mcp add --transport http bab http://localhost:3000/mcp");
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

  it("uses the same commands as the getting started guide", () => {
    const guide = readFileSync("docs/getting-started.md", "utf8").replace(/\r\n/g, "\n");
    const run = readme.replace(/\r\n/g, "\n").match(/docker run -d --name bab[\s\S]*?:latest/)?.[0];
    expect(run).toBeTruthy();
    expect(guide).toContain(run);
  });
});
