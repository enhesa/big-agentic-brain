import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dataDir: string;
let current: Record<string, string> = {};
const ORIGIN = "https://bab.example.com";
const STRANGER = "avery.quinn@example.com";

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-demo-mode-"));
  process.env.DATA_DIR = dataDir;
  delete process.env.BAB_DEMO;
  current = {};
  vi.resetModules();
  vi.doMock("next/headers", () => ({ headers: async () => new Headers(current) }));
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_DEMO;
  delete process.env.BAB_CLIENT_IP_HEADER;
  delete process.env.BAB_TRUST_PROXY_IDENTITY;
  (await import("../lib/config"))._resetConfigForTests();
  vi.doUnmock("next/headers");
  vi.resetModules();
});

describe("demo write gate", () => {
  it("refuses every non-read path, keeps hook quiet, and lets MCP through to the route", async () => {
    process.env.BAB_DEMO = "1";
    const { _resetConfigForTests } = await import("../lib/config");
    _resetConfigForTests();
    const { gate } = await import("../lib/gate");
    const { DEMO_WRITE_MESSAGE } = await import("../lib/demo");
    const post = (url: string, method = "POST") => gate(new Request(url, { method }));

    for (const url of [
      "http://localhost/api/learnings",
      "http://localhost/api/messages",
      "http://localhost/api/files",
      "http://localhost/api/files/up/abc",
      "http://localhost/api/kv",
      "http://localhost/api/todos",
      "http://localhost/me/devices/claim",
      "http://localhost/memory/abc/react",
      "http://localhost/feedback/submit",
      "http://localhost/admin/links/link",
      "http://localhost/notify/identity/claim",
    ]) {
      const res = post(url);
      expect(res?.status, url).toBe(403);
      expect(await res!.json()).toEqual({ error: DEMO_WRITE_MESSAGE });
    }
    expect(post("http://localhost/api/learnings/abc", "DELETE")?.status).toBe(403);
    expect(post("http://localhost/api/tasks/abc", "PUT")?.status).toBe(403);
    expect(post("http://localhost/api/tasks/abc", "PATCH")?.status).toBe(403);

    const hook = post("http://localhost/api/hook");
    expect(hook?.status).toBe(200);
    expect(await hook!.text()).toBe("{}");

    expect(post("http://localhost/mcp")).toBeNull();
    expect(gate(new Request("http://localhost/api/learnings"))).toBeNull();
    expect(gate(new Request("http://localhost/memory/abc"))).toBeNull();
  });

});

describe("demo reads", () => {
  it("searches as the demo reader and stores neither the caller nor their address", async () => {
    const { _resetConfigForTests } = await import("../lib/config");
    const { _resetDbForTests, getDb } = await import("../lib/db");
    _resetConfigForTests();
    _resetDbForTests();
    const { upsertUser } = await import("../lib/users");
    const { create } = await import("../lib/learnings");
    upsertUser({ id: "nora.ellis@example.com", email: "nora.ellis@example.com", name: "Nora Ellis", roles: ["demo"] });
    create({ authorId: "nora.ellis@example.com", title: "UTM naming for campaigns", body: "Use q4-eu-alpha.", tags: ["marketing"] });

    process.env.BAB_DEMO = "1";
    process.env.BAB_CLIENT_IP_HEADER = "x-real-ip";
    _resetConfigForTests();
    current = {
      host: "bab.example.com",
      "x-bab-actor-email": STRANGER,
      "x-bab-actor-name": "Avery Quinn",
      "x-real-ip": "203.0.113.8",
    };
    const { POST } = await import("../app/mcp/route");
    const call = (name: string, args: Record<string, unknown>, url = `${ORIGIN}/mcp?tools=full`) =>
      POST(
        new Request(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "bab.example.com",
            "x-bab-actor-email": STRANGER,
            "x-bab-actor-name": "Avery Quinn",
            "x-real-ip": "203.0.113.8",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        }),
      );

    const listed = await POST(
      new Request(`${ORIGIN}/mcp?tools=full`, {
        method: "POST",
        headers: { "content-type": "application/json", host: "bab.example.com" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    const tools = (await listed.json()).result.tools as { name: string }[];
    expect(tools.map((t) => t.name)).toEqual(["bab_search"]);

    const found = await (await call("bab_search", { query: "utm naming" })).json();
    expect(found.result.content[0].text).toContain("UTM naming");
    await call("bab_search", { query: "zz-visitor-needle" });
    const refused = await (await call("bab_learn", { title: "Nope", body: "Nope", aliases: ["nope", "no"] })).json();
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0].text).toContain("read-only demo");
    const identified = await (await call("bab_identify", { email: STRANGER, name: "Avery Quinn" })).json();
    expect(identified.result.isError).toBe(true);

    const { getUser } = await import("../lib/users");
    expect(getUser(STRANGER)).toBeUndefined();
    expect(getUser("demo.reader@example.com")?.name).toBe("Demo reader (demo)");
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM learnings").get()).toEqual({ n: 1 });
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM devices").get()).toEqual({ n: 0 });
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM mcp_connections").get()).toEqual({ n: 0 });
    const audits = getDb().prepare("SELECT ip, details FROM audit_log").all() as { ip: string | null; details: string | null }[];
    expect(audits.length).toBeGreaterThan(0);
    for (const row of audits) {
      expect(row.ip).toBeNull();
      expect(row.details ?? "").not.toContain("zz-visitor-needle");
      expect(row.details ?? "").not.toContain(STRANGER);
    }
  });

  it("shows a note instead of a sign-in wall, and a banner on the page", async () => {
    process.env.BAB_DEMO = "1";
    current = { host: "localhost:4310" };
    const { _resetConfigForTests } = await import("../lib/config");
    _resetConfigForTests();
    const { renderToReadableStream } = await import("react-dom/server.edge");
    const htmlOf = async (element: unknown) => new Response(await renderToReadableStream(element as never)).text();

    const { default: InboxPage } = await import("../app/inbox/page");
    const inbox = await htmlOf(await InboxPage({ searchParams: Promise.resolve({}) }));
    expect(inbox).toContain("does not sign you in");
    expect(inbox).toContain("Read-only demo with sample data.");
    expect(inbox).not.toContain("Sign in with your");

    const { default: TasksPage } = await import("../app/tasks/page");
    const tasks = await htmlOf(await TasksPage({}));
    expect(tasks).toContain("does not sign you in");
    expect(tasks).not.toContain("Sign in to BAB");

    const { default: AdminPage } = await import("../app/admin/page");
    const admin = await htmlOf(await AdminPage());
    expect(admin).toContain("does not sign you in");
  });
});
