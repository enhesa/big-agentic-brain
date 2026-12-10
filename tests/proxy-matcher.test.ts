import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config } from "../proxy";

function routes(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) routes(full, out);
    else if (entry.name === "route.ts") out.push(full);
  }
  return out;
}

// Next's own matcher logic, not a copy of the pattern: POST /api/files must stay outside the proxy
// (so Next never buffers an upload) and every other API path inside it.
describe("proxy matcher", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });

  it("skips /api/files and upload links, and nothing else under /api", () => {
    expect(matches("/api/files")).toBe(false);
    expect(matches("/api/files/up/abc")).toBe(false);
    for (const p of [
      "/api",
      "/api/files/abc",
      "/api/files/abc/content",
      "/api/files/dl/x",
      "/api/files/upload",
      "/api/files/upx",
      "/api/learnings",
      "/api/filesx",
      "/api/kv",
      "/mcp",
      "/me/devices/claim",
      "/memory/abc/react",
      "/feedback/submit",
      "/admin/links/link",
      "/notify/identity/claim",
    ]) {
      expect(matches(p), p).toBe(true);
    }
  });

  it("matches every write route except the two uploads, which call the gate themselves", () => {
    const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });
    for (const file of routes(path.join(process.cwd(), "app"))) {
      const src = readFileSync(file, "utf8");
      if (!/export async function (POST|PUT|PATCH|DELETE)/.test(src)) continue;
      const rel = path.relative(path.join(process.cwd(), "app"), file).replace(/\\/g, "/");
      const url = "/" + rel.replace(/\/route\.ts$/, "").replace(/\[[^\]]+\]/g, "x");
      if (url === "/api/files" || url.startsWith("/api/files/up/")) {
        expect(src, url).toMatch(/gate\(|requireFilesActor/);
        expect(matches(url), url).toBe(false);
        continue;
      }
      expect(matches(url), url).toBe(true);
    }
  });
});
