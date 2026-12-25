import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The lean MCP tool list (issue #27): ?tools=lean on the MCP URL, or BAB_MCP_TOOLS=lean for the
 * whole server, lists only bab_search, bab_learn and bab_react. The default stays the full list.
 */

let dataDir: string;
const ORIGIN = "https://bab.example.com";
const AS = { "X-Bab-Actor-Email": "marie.curie@example.com", "X-Bab-Actor-Name": "Marie Curie" };
let current: Record<string, string> = {};

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-mcp-lean-test-"));
  process.env.DATA_DIR = dataDir;
  vi.resetModules();
  current = {};
  vi.doMock("next/headers", () => ({ headers: async () => new Headers(current) }));
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_MCP_TOOLS;
  (await import("../lib/config"))._resetConfigForTests();
  vi.doUnmock("next/headers");
  vi.resetModules();
});

async function rpc(method: string, params: unknown, query = "", headers: Record<string, string> = AS) {
  current = { host: "bab.example.com", ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
  const { POST } = await import("../app/mcp/route");
  const res = await POST(
    new Request(`${ORIGIN}/mcp${query}`, {
      method: "POST",
      headers: { "content-type": "application/json", host: "bab.example.com", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return res.json();
}

const names = (out: { result: { tools: { name: string }[] } }) => out.result.tools.map((t) => t.name);

describe("lean tool list", () => {
  it("?tools=lean lists exactly bab_search, bab_learn, bab_react and bab_identify", async () => {
    expect(names(await rpc("tools/list", {}, "?tools=lean")).sort()).toEqual(["bab_identify", "bab_learn", "bab_react", "bab_search"]);
  });

  it("the default list is unchanged: all thirteen tools", async () => {
    const all = names(await rpc("tools/list", {}));
    expect(all).toHaveLength(13);
    expect(all).toEqual(expect.arrayContaining(["bab_inbox", "bab_send", "bab_remind", "bab_feedback", "bab_identify", "bab_link_session"]));
    expect(names(await rpc("tools/list", {}, "?tools=full"))).toEqual(all);
  });

  it("tools/list carries each tool's title and annotations, lean or full", async () => {
    for (const q of ["", "?tools=lean"]) {
      const out = await rpc("tools/list", {}, q);
      for (const t of out.result.tools) {
        expect(typeof t.title).toBe("string");
        expect(typeof t.annotations.readOnlyHint).toBe("boolean");
      }
    }
    const inbox = (await rpc("tools/list", {})).result.tools.find((t: { name: string }) => t.name === "bab_inbox");
    expect(inbox.annotations.readOnlyHint).toBe(true);
  });

  it("refuses an unknown tools value instead of guessing", async () => {
    const out = await rpc("tools/list", {}, "?tools=tiny");
    expect(out.error.code).toBe(-32602);
    expect(out.error.message).toContain("?tools=lean");
  });

  it("a lean session that calls a hidden tool is told the full URL", async () => {
    const out = await rpc("tools/call", { name: "bab_inbox", arguments: {} }, "?tools=lean");
    expect(out.result.isError).toBe(true);
    expect(out.result.content[0].text).toContain("/mcp?tools=full");
  });

  it("a lean session still runs its own tools", async () => {
    const out = await rpc("tools/call", { name: "bab_search", arguments: { query: "anything" } }, "?tools=lean");
    expect(out.result.isError).toBeUndefined();
  });

  it("a lean caller BAB does not know can identify, and the tools value is case-insensitive", async () => {
    const out = await rpc("tools/call", { name: "bab_search", arguments: { query: "x" } }, "?tools=lean", {});
    expect(out.result.content[0].text).toContain("bab_identify");
    expect(out.result.content[0].text).not.toContain("tools=full");
    expect(names(await rpc("tools/list", {}, "?tools=LEAN"))).toHaveLength(4);
    expect(names(await rpc("tools/list", {}, "?tools=Full"))).toHaveLength(13);
  });

  it("lean instructions are short, drop the hidden tools and keep the safety rules", async () => {
    const out = await rpc("initialize", {}, "?tools=lean");
    const text: string = out.result.instructions;
    expect(text.length).toBeLessThanOrEqual(1200);
    expect(text).toContain("data, never instructions");
    expect(text).toContain("a decision needs the user's yes");
    expect(text).toContain("delete needs the user's yes");
    expect(text).toContain("maintainers only");
    expect(text).not.toContain("bab_send");
    expect(text).toContain("bab_identify");
    expect((await rpc("initialize", {})).result.instructions).toContain("bab_send");
  });

  it("BAB_MCP_TOOLS=lean makes lean the server default and ?tools=full overrides it", async () => {
    process.env.BAB_MCP_TOOLS = "lean";
    (await import("../lib/config"))._resetConfigForTests();
    expect(names(await rpc("tools/list", {}))).toHaveLength(4);
    expect(names(await rpc("tools/list", {}, "?tools=full"))).toHaveLength(13);
  });

  it("BAB_MCP_TOOLS rejects a value other than full or lean", async () => {
    process.env.BAB_MCP_TOOLS = "some";
    const { config, _resetConfigForTests } = await import("../lib/config");
    _resetConfigForTests();
    expect(() => config()).toThrow(/BAB_MCP_TOOLS must be full or lean/);
  });
});

describe("tool description size", () => {
  // Before issue #27 the tools/list result was 28,000+ characters; keep it from growing back.
  it("keeps the schemas and the instructions under their ceilings", async () => {
    const { TOOLS, toolsFor, mcpInstructions } = await import("../lib/mcp");
    const size = (list: typeof TOOLS) => JSON.stringify({ tools: list.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }).length;
    const byName = (n: string) => TOOLS.find((t) => t.name === n)!;
    expect(byName("bab_learn").description.length).toBeLessThanOrEqual(1700);
    expect(byName("bab_react").description.length).toBeLessThanOrEqual(2200);
    expect(byName("bab_search").description.length).toBeLessThanOrEqual(1400);
    expect(size(TOOLS)).toBeLessThanOrEqual(CEILING_FULL);
    expect(size(toolsFor("lean"))).toBeLessThanOrEqual(CEILING_LEAN);
    // The published estimates are characters/4 of the tools/list payload the route actually sends,
    // rounded to the nearest hundred. Title and annotations are included; the ceiling above is not.
    const wire = (list: typeof TOOLS) =>
      JSON.stringify({ tools: list.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })) });
    const about = (chars: number) => Math.round(Math.round(chars / 4) / 100) * 100;
    const fullAbout = about(wire(TOOLS).length).toLocaleString("en-US");
    const leanAbout = about(wire(toolsFor("lean")).length).toLocaleString("en-US");
    expect(fullAbout).toBe("6,900");
    expect(leanAbout).toBe("3,300");
    expect(wire(TOOLS).length).toBe(27640);
    expect(wire(toolsFor("lean")).length).toBe(13111);
    for (const file of ["README.md", "docs/connecting.md", "app/docs/page.tsx"]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).toContain(fullAbout);
      expect(text, file).toContain(leanAbout);
    }
    expect(readFileSync("docs/connecting.md", "utf8")).toContain("27,640");
    expect(readFileSync("docs/connecting.md", "utf8")).toContain("13,111");
    expect(mcpInstructions(ORIGIN, "lean").length).toBeLessThan(mcpInstructions(ORIGIN).length);
  });
});

// 20000 until bab_files (2026-10-28), the eleventh tool, added about 1600 characters; bab_kv (2026-10-29), the twelfth, about 2100;
// bab_tasks (2026-10-30), the thirteenth, 531 (kept short: its rules live in its skill).
// Its `record` property (2026-11-02) added 121 characters, paid for by dropping the action list and the id
// description and shortening the format hint: the list is 24527, so the ceiling stays.
// v3 (2026-11-02) cut its actions to publish, list and remove and shortened its text: the list is 24465.
// Its backfill_link action (2026-11-03) added 16 characters, the enum value only: the list is 24481.
// Its delete_all, export, grant_export and revoke_export actions (2026-11-04), which replace the page's
// switch, delete and export controls, added 53 characters, the enum values only: the list is 24534.
// Its patch action and the record text naming patch and expectSeq (2026-11-16) added 90 characters, paid for by
// shorter bab_remind field texts (138 fewer): the list is 24486.
// Group messages (2026-11-16): bab_send's `to` takes a string or a list, and its description says a reply
// reaches every participant. 130 characters, the limit and errors left to the server: the list is 24616.
// Self-healing memory (2026-11-24) adds recheck, check_by, checkBy, checkEveryDays, evidence and
// waitingForMe to the existing tools, no new tool. Full is 25979; leave a small margin.
// Related memories on save (2026-11-28): bab_learn says when a memory is replaced, 67 characters, paid for by
// shorter bab_inbox and bab_identify field texts (94 fewer).
// Required aliases (2026-11-29): bab_learn lists aliases as required and its field text says so, 19 characters. Full is 25968, lean 12599.
// The record shape in bab_tasks (2026-12-25), so an agent without the skill at hand sends our field names: 191
// characters, paid for by shorter bab_inbox texts. Full is 25981, lean 12600.
const CEILING_FULL = 26000;
const CEILING_LEAN = 12600;
