import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// One test per write family of the read-only demo (BAB_DEMO=1): REST, MCP write tools, uploads,
// identify, device binding, kudos and votes. Each must be refused, and nothing may be stored.
let dataDir: string;

beforeEach(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-demo-refusals-"));
  process.env.DATA_DIR = dataDir;
  process.env.BAB_DEMO = "1";
  vi.resetModules();
  vi.doMock("next/headers", () => ({ headers: async () => new Headers({ host: "bab.example.com" }) }));
  (await import("../lib/config"))._resetConfigForTests();
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_DEMO;
  (await import("../lib/config"))._resetConfigForTests();
  vi.doUnmock("next/headers");
  vi.resetModules();
});

async function refusedByGate(url: string, method = "POST") {
  const { gate } = await import("../lib/gate");
  const { DEMO_WRITE_MESSAGE } = await import("../lib/demo");
  const res = gate(new Request("http://localhost" + url, { method }));
  expect(res?.status, method + " " + url).toBe(403);
  expect(await res!.json()).toEqual({ error: DEMO_WRITE_MESSAGE });
}

describe("read-only demo refuses each write family", () => {
  it("REST writes on memories, messages, tasks, todos and key-values", async () => {
    for (const url of ["/api/learnings", "/api/messages", "/api/todos", "/api/kv", "/api/tasks", "/api/feedback"]) await refusedByGate(url);
    for (const method of ["PUT", "PATCH", "DELETE"]) await refusedByGate("/api/learnings/abc", method);
  });

  it("uploads", async () => {
    await refusedByGate("/api/files");
    await refusedByGate("/api/files/up/abc");
  });

  it("identify and device binding", async () => {
    await refusedByGate("/notify/identity/claim");
    await refusedByGate("/me/devices/claim");
  });

  it("kudos, votes, confirms, flags, labels and rechecks", async () => {
    for (const action of ["kudos", "vote", "confirm", "flag", "labels", "recheck"]) await refusedByGate("/api/learnings/abc/" + action);
    await refusedByGate("/memory/abc/react");
  });

  it("every MCP write tool, called by name, and nothing is stored", async () => {
    const { POST } = await import("../app/mcp/route");
    const call = async (name: string, args: Record<string, unknown>) =>
      (
        await POST(
          new Request("https://bab.example.com/mcp?tools=full", {
            method: "POST",
            headers: { "content-type": "application/json", host: "bab.example.com" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
          }),
        )
      ).json();
    const writes: [string, Record<string, unknown>][] = [
      ["bab_learn", { title: "Nope", body: "Nope", aliases: ["nope", "no"] }],
      ["bab_react", { id: "abc", action: "helpful" }],
      ["bab_send", { to: "ana.ribeiro@example.com", body: "hi" }],
      ["bab_remind", { title: "x", dueAt: "2030-01-01" }],
      ["bab_feedback", { body: "x" }],
      ["bab_files", { action: "upload", name: "a.txt", content: "x" }],
      ["bab_kv", { action: "set", key: "k", value: "v" }],
      ["bab_tasks", { action: "create", title: "x" }],
      ["bab_identify", { email: "avery.quinn@example.com", name: "Avery Quinn" }],
      ["bab_link_session", {}],
    ];
    for (const [name, args] of writes) {
      const out = await call(name, args);
      const refused = out.error !== undefined || out.result?.isError === true;
      expect(refused, name).toBe(true);
    }
    const { getDb } = await import("../lib/db");
    const db = getDb();
    for (const table of ["learnings", "messages", "todos", "votes", "devices"]) {
      expect(db.prepare("SELECT COUNT(*) AS n FROM " + table).get(), table).toEqual({ n: 0 });
    }
  });
});
