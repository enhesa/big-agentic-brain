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
    // The demo's own refusal, not a tool turning down its arguments: that would pass with the demo check gone.
    const { DEMO_WRITE_MESSAGE } = await import("../lib/demo");
    for (const [name, args] of writes) {
      const out = await call(name, args);
      expect(out.result?.isError, name).toBe(true);
      expect(out.result?.content?.[0]?.text, name).toBe(DEMO_WRITE_MESSAGE);
    }
    const { getDb } = await import("../lib/db");
    const db = getDb();
    for (const table of ["learnings", "messages", "todos", "votes", "devices"]) {
      expect(db.prepare("SELECT COUNT(*) AS n FROM " + table).get(), table).toEqual({ n: 0 });
    }
  });
});

describe("read-only demo keeps what it stores small and public pages on the sample", () => {
  it("stores no caller text in the audit path of an MCP call", async () => {
    const { POST } = await import("../app/mcp/route");
    const send = (body: Record<string, unknown>) =>
      POST(
        new Request("https://bab.example.com/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", host: "bab.example.com" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
        }),
      );
    await send({ method: "tools/call", params: { name: "x".repeat(5000), arguments: {} } });
    await send({ method: "y".repeat(5000) });
    await send({ method: "tools/call", params: { name: "bab_search", arguments: { query: "deploy" } } });
    const { getDb } = await import("../lib/db");
    const paths = (getDb().prepare("SELECT path FROM audit_log WHERE entity = 'request'").all() as unknown as { path: string }[]).map((r) => r.path);
    expect(paths).toContain("/mcp#tools/call:unknown");
    expect(paths).toContain("/mcp#unknown");
    expect(paths).toContain("/mcp#tools/call:bab_search");
    expect(Math.max(...paths.map((p) => p.length))).toBeLessThan(80);
  });

  it("writes no audit row for a page view, and still one for an MCP call", async () => {
    const { auditRequest } = await import("../lib/request-audit");
    const { getDb } = await import("../lib/db");
    expect(await auditRequest({ actor: null, method: "GET", path: "/memory", via: "ui" })).toBeNull();
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM audit_log").get()).toEqual({ n: 0 });
    expect(await auditRequest({ actor: null, method: "POST", path: "/mcp#tools/list", via: "mcp" })).not.toBeNull();
  });

  it("shows the sample threads and tasks from the sample file, never rows of the database", async () => {
    const { upsertUser } = await import("../lib/users");
    const { send } = await import("../lib/messages");
    const { create } = await import("../lib/todos");
    for (const email of ["avery.quinn@example.com", "nora.ellis@example.com"]) upsertUser({ id: email, email, name: email, roles: [] }, "ui");
    send({ fromId: "avery.quinn@example.com", to: "nora.ellis@example.com", subject: "A private subject", body: "A private body" }, "ui");
    create({ ownerId: "avery.quinn@example.com", title: "A private reminder", body: "Private", dueAt: "2030-01-01" }, "ui");

    const { demoThreads, demoTodos } = await import("../app/components/DemoExamples");
    const { DEMO_CONTENT } = await import("../lib/demo-seed");
    const threads = demoThreads();
    expect(threads.map((t) => t.subject)).toEqual(DEMO_CONTENT.messages.filter((m) => !m.thread).map((m) => m.subject));
    expect(threads.flatMap((t) => t.messages)).toHaveLength(DEMO_CONTENT.messages.length);
    // A reply goes to the other person of its thread.
    expect(threads[0].messages[1].to).toBe(threads[0].messages[0].from);
    expect(demoTodos().map((t) => t.title)).toEqual(DEMO_CONTENT.todos.map((t) => t.title));
    expect(JSON.stringify([threads, demoTodos()])).not.toContain("private");
  });

  it("starts on an empty database or the sample, and refuses a database with another person", async () => {
    const { assertDemoHoldsOnlySample, brainHasContent, writeDemoContent } = await import("../lib/demo-seed");
    const { DEMO_READER_EMAIL } = await import("../lib/demo");
    const { upsertUser } = await import("../lib/users");
    expect(() => assertDemoHoldsOnlySample()).not.toThrow();
    // The demo reader, stored by the first API call, does not count as content: the sample can still load.
    upsertUser({ id: DEMO_READER_EMAIL, email: DEMO_READER_EMAIL, name: "Demo Reader", roles: ["demo"] }, "ui");
    expect(brainHasContent()).toBe(false);
    writeDemoContent();
    expect(brainHasContent()).toBe(true);
    expect(() => assertDemoHoldsOnlySample()).not.toThrow();
    upsertUser({ id: "avery.quinn@example.com", email: "avery.quinn@example.com", name: "Avery Quinn", roles: [] }, "ui");
    expect(() => assertDemoHoldsOnlySample()).toThrow(/1 person who is not part of the sample/);
  });

  it("keeps a bounded part of a request path that carries caller text", async () => {
    const { auditRequest } = await import("../lib/request-audit");
    const { getDb } = await import("../lib/db");
    await auditRequest({ actor: null, method: "GET", path: "/api/learnings/" + "z".repeat(15000), via: "mcp" });
    const row = getDb().prepare("SELECT LENGTH(path) AS p, LENGTH(entity_id) AS e FROM audit_log").get();
    expect(row).toEqual({ p: 200, e: 200 });
  });

  it("stops at startup on a database with another person, and starts on an empty one", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    // The hook also registers shutdown handlers: not on the test process.
    const once = vi.spyOn(process, "once").mockImplementation(() => process);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const { registerNode } = await import("../instrumentation-node");
      await registerNode();
      expect(exit).not.toHaveBeenCalled();
      const { upsertUser } = await import("../lib/users");
      upsertUser({ id: "avery.quinn@example.com", email: "avery.quinn@example.com", name: "Avery Quinn", roles: [] }, "ui");
      await registerNode();
      expect(exit).toHaveBeenCalledWith(1);
      expect(String(error.mock.calls.at(-1)?.[0])).toMatch(/not part of the sample/);
    } finally {
      for (const spy of [exit, once, error, log]) spy.mockRestore();
    }
  });
});
