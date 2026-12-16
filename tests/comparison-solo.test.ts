import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SOLO = "One developer runs several sessions, worktrees or machines, and a fix found in one should reach the others";
const ONE_SESSION = "One session, and you want memory with no setup: the assistant's built-in memory, or claude-mem";

describe("comparison tables", () => {
  it("names a solo developer with several sessions in the README and the comparison doc", () => {
    for (const file of ["README.md", "docs/comparison.md"]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).toContain(SOLO);
      expect(text, file).toContain(ONE_SESSION);
    }
  });
});
