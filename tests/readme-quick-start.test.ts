import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("README quick start", () => {
  const readme = readFileSync("README.md", "utf8");

  it("shows the two commands under the intro, and keeps the quick start anchor", () => {
    const intro = readme.indexOf("Big Agentic Brain (BAB) is a shared");
    const commands = readme.indexOf("docker run -d --name bab");
    const what = readme.indexOf("## What it is");
    expect(intro).toBeGreaterThan(-1);
    expect(commands).toBeGreaterThan(intro);
    expect(commands).toBeLessThan(what);
    expect(readme.slice(intro, what)).toContain("claude mcp add --transport http bab http://localhost:3000/mcp");
    expect(readme.slice(intro, what)).toContain("](#quick-start)");
    expect(readme).toContain('href="#quick-start"');
  });

  it("puts Run your own before the organization steps", () => {
    const quick = readme.indexOf("## Quick start");
    const own = readme.indexOf("### Run your own");
    const org = readme.indexOf("### If your organization already runs BAB");
    expect(quick).toBeGreaterThan(-1);
    expect(own).toBeGreaterThan(quick);
    expect(org).toBeGreaterThan(own);
    expect(readme).toContain("](#if-your-organization-already-runs-bab)");
    expect(readme).toContain("](#run-your-own)");
  });
});
