import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { linkForTests } from "./link-helper";
import { _resetConfigForTests } from "@/lib/config";

/**
 * /me/devices (replaces /me/token): the device list, Forget, Unlink this browser, and for an
 * unlinked viewer "Yes, that's me" and the typed claim. Secrets are assembled at runtime.
 */

let dataDir: string;
const ALICE = "alice.example@example.com";
const MARIE = "marie.curie@example.com";
const secret = (c: string) => c.repeat(64);
let current: Record<string, string> = {};

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-me-devices-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.BAB_TRUST_PROXY_IDENTITY = "1";
  vi.resetModules();
  current = {};
  vi.doMock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:4310", ...current }) }));
});

afterEach(async () => {
  const { _resetDbForTests } = await import("../lib/db");
  _resetDbForTests();
  rmSync(dataDir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.BAB_TRUST_PROXY_IDENTITY;
  vi.doUnmock("next/headers");
  vi.resetModules();
});

function asAliasViewer(opts: { id?: string; email?: string; name?: string } = {}) {
  current = {
    "x-auth-request-user": opts.id ?? "proxy-oid-1",
    "x-auth-request-email": opts.email ?? "aexample@example.com",
    "x-auth-request-preferred-username": opts.name ?? "Alice Example",
  };
}

async function render(search: Record<string, string> = {}) {
  const { renderToReadableStream } = await import("react-dom/server.edge");
  const { default: Page } = await import("../app/me/devices/page");
  const element = await Page({ searchParams: Promise.resolve(search) });
  return new Response(await renderToReadableStream(element as never)).text();
}

/** A device bound to `who`; `proxyUserId` stands for one an earlier release connected through a browser. */
async function connect(c: string, who: string, label: string, proxyUserId?: string, ip: string | null = null) {
  const d = await import("../lib/devices");
  const h = d.hashSecret(secret(c))!;
  d.bindDevice(h, who, label, ip);
  if (proxyUserId) {
    const { getDb } = await import("../lib/db");
    getDb().prepare("UPDATE devices SET bound_via_proxy_id = ? WHERE secret_hash = ?").run(proxyUserId, h);
  }
}

function post(url: string, fields: Record<string, string> = {}, opts: { json?: boolean; headers?: Record<string, string> } = {}) {
  const json = opts.json ?? false;
  return new Request(`http://localhost${url}`, {
    method: "POST",
    headers: {
      host: "localhost",
      origin: "http://localhost",
      "content-type": json ? "application/json" : "application/x-www-form-urlencoded",
      ...opts.headers,
    },
    body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString(),
  });
}

describe("/me/devices page", () => {
  it("asks for sign-in when there is no proxy viewer", async () => {
    expect(await render()).toContain("Sign in through the BAB web UI");
  });

  it("agent headers are not a viewer", async () => {
    current = { "x-bab-actor-email": ALICE, "x-bab-actor-name": "Alice Example" };
    const html = await render();
    expect(html).toContain("Sign in through the BAB web UI");
    expect(html).not.toContain("Forget");
  });

  it("offers 'Yes, that's me' and the typed claim to an unlinked viewer with one fitting person", async () => {
    const { upsertUser } = await import("../lib/users");
    upsertUser({ id: ALICE, email: ALICE, name: "Alice Example", roles: [] });
    asAliasViewer();
    const html = await render();
    // Says what is missing, then the step.
    expect(html).toContain("Link this browser to your BAB account");
    expect(html).toContain("Your sign-in did not give BAB your full work address");
    expect(html).toContain("This browser stays linked after that.");
    expect(html).toContain("Are you");
    expect(html).toContain(ALICE);
    expect(html).toContain("that&#x27;s me");
    expect(html).toContain("Not you? Type your work email");
    expect(html).toContain('name="next" value="/me/devices"');
    expect(html).toContain('action="/me/devices/claim"');
    expect(html).toContain('method="post"');
    expect(html).not.toContain("Forget");
    expect(html).not.toContain("Unlink this browser");
  });

  it("with no fitting person it shows only the typed claim", async () => {
    asAliasViewer();
    const html = await render();
    expect(html).toContain("Your work email");
    expect(html).not.toContain("Are you");
  });

  it("shows a claim refusal as one fixed line and ignores an unknown code", async () => {
    asAliasViewer();
    expect(await render({ claim: "mismatch" })).toContain("does not fit the name your sign-in shows");
    expect(await render({ claim: "<script>x</script>" })).not.toContain("<script>x");
    expect(await render({ claim: "constructor" })).not.toContain("function");
  });

  it("offers the unlink when the browser's old link no longer fits the SSO name", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    asAliasViewer({ name: "Marie Curie", email: "mcurie@example.com" });
    const html = await render();
    expect(html).toContain("Unlink this browser");
    expect(html).toContain('action="/me/devices/unlink"');
  });

  it("lists the viewer's devices with a Forget each, and nobody else's", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "MINGW64_NT-10.0 LAPTOP-123");
    await connect("b", ALICE, "Mac mini");
    await connect("c", MARIE, "Maries laptop");
    asAliasViewer();
    const html = await render();
    expect(html).toContain("Your devices");
    expect(html).toMatch(/<td title="MINGW64_NT-10\.0 LAPTOP-123">LAPTOP-123<span[^>]*>Windows<\/span>/);
    expect(html).toContain('aria-label="Forget LAPTOP-123"');
    expect(html).toContain("Mac mini");
    expect(html).not.toContain("Maries laptop");
    expect(html.match(/action="\/me\/devices\/revoke"/g)).toHaveLength(3); // two rows + forget all
    expect(html).toContain("Forget all my devices");
    expect(html).not.toContain("Revoke");
    expect(html).toContain("Unlink this browser");
  });

  it("shows when each was identified and last seen, and never a secret or hash", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Laptop");
    const d = await import("../lib/devices");
    d.lookupDevice(d.hashSecret(secret("a"))!); // marks it seen
    asAliasViewer();
    const html = await render();
    // The same date format as every other page, not one of its own.
    const { formatDate } = await import("../lib/branding");
    expect(html).toContain(`data-label="Identified">${formatDate(new Date())}<`);
    expect(html).toContain('data-label="Last seen">just now<');
    expect(html).not.toContain(secret("a"));
    expect(html).not.toContain(d.hashSecret(secret("a"))!);
  });

  it("puts the device in use on top, whenever it was connected", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    const d = await import("../lib/devices");
    let now = Date.now() - 86_400_000;
    d._setDeviceClockForTests(() => now);
    await connect("a", ALICE, "In use");
    now += 1000;
    await connect("b", ALICE, "Set aside");
    now += 3_600_000;
    d.lookupDevice(d.hashSecret(secret("a"))!); // marks it seen
    asAliasViewer();
    const html = await render();
    expect(html.indexOf(">In use")).toBeGreaterThan(-1);
    expect(html.indexOf(">In use")).toBeLessThan(html.indexOf(">Set aside"));
  });

  it("an empty list says Claude identifies the device by itself", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    asAliasViewer();
    const html = await render();
    expect(html).toContain("No devices yet");
    expect(html).toContain("tells BAB who you are by itself");
  });

  it("has no token UI and no deprecation banner: personal tokens are gone", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    asAliasViewer();
    const html = await render();
    expect(html).not.toMatch(/New token|Personal token|bab_token/i);
    expect(html).not.toMatch(/being replaced/i);
  });
});

describe("new devices: the New mark and These are mine", () => {
  async function seed() {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Old laptop");
    await connect("b", ALICE, "Fresh desktop");
    await connect("c", MARIE, "Hers");
    await connect("d", MARIE, "Hers too");
    const d = await import("../lib/devices");
    const id = (label: string, who: string) => d.listDevices(who).find((x) => x.label === label)!.id;
    d.noteNewDevice(ALICE, id("Fresh desktop", ALICE), "Fresh desktop");
    d.noteNewDevice(MARIE, id("Hers too", MARIE), "Hers too");
    const { getDb } = await import("../lib/db");
    newestNotice = (who) => String((getDb().prepare("SELECT MAX(id) AS id FROM device_bind_notices WHERE user_id = ?").get(who) as { id: number }).id);
    return d;
  }
  let newestNotice: (who: string) => string;

  it("marks the device the sessions still mention, and offers These are mine", async () => {
    await seed();
    asAliasViewer();
    const html = await render();
    expect(html).toContain('action="/me/devices/seen"');
    expect(html).toContain(`name="upTo" value="${newestNotice(ALICE)}"`);
    expect(html).toContain("These are mine");
    expect(html).toContain("One device was connected as you in the last 7 days");
    expect(html.match(/>New</g)).toHaveLength(1);
  });

  it("shows neither when nothing is new", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Old laptop");
    asAliasViewer();
    const html = await render();
    expect(html).not.toContain("/me/devices/seen");
    expect(html).not.toContain("These are mine");
  });

  it("These are mine closes the viewer's notices only, audits it and redirects", async () => {
    const d = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/seen/route");
    const res = await POST(post("/me/devices/seen", { upTo: newestNotice(ALICE) }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost/me/devices");
    expect(d.recentDeviceNotices(ALICE)).toEqual([]);
    expect(d.recentDeviceNotices(MARIE)).toHaveLength(1);
    expect(d.listDevices(ALICE)).toHaveLength(2);
    const { getDb } = await import("../lib/db");
    expect(getDb().prepare("SELECT entity_id, details FROM audit_log WHERE action = 'device-notices-seen'").all()).toEqual([
      { entity_id: ALICE, details: JSON.stringify({ count: 1 }) },
    ]);
    expect(await render()).not.toContain("These are mine");
    // A second press has nothing to close and writes no second audit row.
    expect(await (await POST(post("/me/devices/seen", { upTo: newestNotice(ALICE) }, { json: true }))).json()).toEqual({ ok: true, seen: 0 });
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'device-notices-seen'").get()).toEqual({ n: 1 });
  });

  it("leaves a device that was connected after the page was drawn as news", async () => {
    const d = await seed();
    asAliasViewer();
    const shown = newestNotice(ALICE);
    await connect("e", ALICE, "Later tablet");
    d.noteNewDevice(ALICE, d.listDevices(ALICE).find((x) => x.label === "Later tablet")!.id, "Later tablet");
    const { POST } = await import("../app/me/devices/seen/route");
    expect(await (await POST(post("/me/devices/seen", { upTo: shown }, { json: true }))).json()).toEqual({ ok: true, seen: 1 });
    expect(d.recentDeviceNotices(ALICE).map((n) => n.label)).toEqual(["Later tablet"]);
    expect((await render()).match(/>New</g)).toHaveLength(1);
  });

  it("closes nothing without the id the page showed, or with a bad one", async () => {
    const d = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/seen/route");
    for (const fields of [{}, { upTo: "" }, { upTo: "0" }, { upTo: "-1" }, { upTo: "1 OR 1=1" }, { upTo: "1e9" }] as Record<string, string>[]) {
      expect(await (await POST(post("/me/devices/seen", fields, { json: true }))).json()).toEqual({ ok: true, seen: 0 });
    }
    expect(d.recentDeviceNotices(ALICE)).toHaveLength(1);
    const { getDb } = await import("../lib/db");
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'device-notices-seen'").get()).toEqual({ n: 0 });
  });

  it("answers 429 once the viewer's browser bucket is spent", async () => {
    const d = await seed();
    asAliasViewer();
    const rl = await import("../lib/rate-limit");
    while (rl.checkUiRateLimit(ALICE)) {
      // spend the bucket
    }
    const { POST } = await import("../app/me/devices/seen/route");
    const res = await POST(post("/me/devices/seen", { upTo: newestNotice(ALICE) }, { json: true }));
    expect(res.status).toBe(429);
    expect(d.recentDeviceNotices(ALICE)).toHaveLength(1);
  });

  it("is refused cross-site and for agent headers, and closes nothing", async () => {
    const d = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/seen/route");
    const upTo = newestNotice(ALICE);
    expect((await POST(post("/me/devices/seen", { upTo }, { headers: { origin: "https://evil.example.test" } }))).status).toBe(403);
    current = { "x-bab-actor-email": ALICE, "x-bab-actor-name": "Alice Example" };
    expect((await POST(post("/me/devices/seen", { upTo }, { json: true }))).status).toBe(401);
    expect(d.recentDeviceNotices(ALICE)).toHaveLength(1);
  });
});

describe("POST /me/devices/revoke", () => {
  async function seed() {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "One");
    await connect("b", ALICE, "Two");
    await connect("c", MARIE, "Hers");
    const d = await import("../lib/devices");
    return { d, mine: d.listDevices(ALICE), hers: d.listDevices(MARIE)[0] };
  }

  it("revokes one of the viewer's own devices, audits it and redirects", async () => {
    const { d, mine } = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/revoke/route");
    const res = await POST(post("/me/devices/revoke", { id: mine[0].id }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost/me/devices");
    expect(d.listDevices(ALICE)).toHaveLength(1);
    const { getDb } = await import("../lib/db");
    expect(getDb().prepare("SELECT entity_id FROM audit_log WHERE action = 'device-revoke'").all()).toEqual([{ entity_id: mine[0].id }]);
  });

  it("cannot revoke someone else's device with a forged id", async () => {
    const { d, hers } = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/revoke/route");
    await POST(post("/me/devices/revoke", { id: hers.id }));
    expect(d.listDevices(MARIE)).toHaveLength(1);
  });

  it("revoke all takes every one of the viewer's devices and none of anyone else's", async () => {
    const { d } = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/revoke/route");
    const res = await POST(post("/me/devices/revoke", { all: "1" }, { json: true }));
    expect(await res.json()).toEqual({ ok: true, revoked: 2 });
    expect(d.listDevices(ALICE)).toHaveLength(0);
    expect(d.listDevices(MARIE)).toHaveLength(1);
  });

  it("forget all also ends the viewer's identified connections, and nobody else's", async () => {
    await seed();
    const c = await import("../lib/mcp-connections");
    const mineConn = c._insertConnectionForTests();
    c.bindConnection(mineConn, ALICE);
    const hersConn = c._insertConnectionForTests();
    c.bindConnection(hersConn, MARIE);
    asAliasViewer();
    const { POST } = await import("../app/me/devices/revoke/route");
    await POST(post("/me/devices/revoke", { all: "1" }, { json: true }));
    expect(c.lookupConnection(mineConn)).toBeNull();
    expect(c.lookupConnection(hersConn)?.userId).toBe(MARIE);
  });

  it("forgetting ONE device leaves the connections alone", async () => {
    const { mine } = await seed();
    const c = await import("../lib/mcp-connections");
    const conn = c._insertConnectionForTests();
    c.bindConnection(conn, ALICE);
    asAliasViewer();
    const { POST } = await import("../app/me/devices/revoke/route");
    await POST(post("/me/devices/revoke", { id: mine[0].id }));
    expect(c.lookupConnection(conn)?.userId).toBe(ALICE);
  });

  it("the connections block says what Forget all does and that one Forget does not", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    const c = await import("../lib/mcp-connections");
    c.bindConnection(c._insertConnectionForTests(), ALICE);
    asAliasViewer();
    const html = await render();
    expect(html).toContain("all at once with Forget all my devices");
    expect(html).toContain("Forgetting one device does not touch them");
  });

  it("is refused cross-site (sameOrigin) and revokes nothing", async () => {
    const { d, mine } = await seed();
    asAliasViewer();
    const { POST } = await import("../app/me/devices/revoke/route");
    expect((await POST(post("/me/devices/revoke", { id: mine[0].id }, { headers: { origin: "https://evil.example.test" } }))).status).toBe(403);
    const noOrigin = new Request("http://localhost/me/devices/revoke", {
      method: "POST",
      headers: { host: "localhost", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ all: "1" }).toString(),
    });
    expect((await POST(noOrigin)).status).toBe(403);
    expect(d.listDevices(ALICE)).toHaveLength(2);
  });

  it("refuses agent headers (not a browser viewer) and revokes nothing", async () => {
    const { d, mine } = await seed();
    current = { "x-bab-actor-email": ALICE, "x-bab-actor-name": "Alice Example" };
    const { POST } = await import("../app/me/devices/revoke/route");
    const res = await POST(post("/me/devices/revoke", { id: mine[0].id }, { json: true }));
    expect(res.status).toBe(401);
    expect(d.listDevices(ALICE)).toHaveLength(2);
  });

  it("a device-authenticated request cannot revoke either (the device secret never drives a browser route)", async () => {
    const { d, mine } = await seed();
    current = { "x-bab-device": secret("a") };
    const { POST } = await import("../app/me/devices/revoke/route");
    expect((await POST(post("/me/devices/revoke", { id: mine[0].id }, { json: true }))).status).toBe(401);
    expect(d.listDevices(ALICE)).toHaveLength(2);
  });
});

describe("POST /me/devices/unlink", () => {
  it("unlinks the browser and revokes the devices connected through it, only those", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Via this browser", "proxy-oid-1");
    await connect("b", ALICE, "Via another", "proxy-oid-other");
    asAliasViewer();
    const { POST } = await import("../app/me/devices/unlink/route");
    const res = await POST(post("/me/devices/unlink"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost/me/devices");
    const { getLinkedUserId } = await import("../lib/proxy-links");
    expect(getLinkedUserId("proxy-oid-1")).toBeNull();
    const d = await import("../lib/devices");
    expect(d.listDevices(ALICE).map((x) => x.label)).toEqual(["Via another"]);
  });

  it("is refused cross-site and changes nothing", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Via this browser", "proxy-oid-1");
    asAliasViewer();
    const { POST } = await import("../app/me/devices/unlink/route");
    expect((await POST(post("/me/devices/unlink", {}, { headers: { origin: "https://evil.example.test" } }))).status).toBe(403);
    const { getLinkedUserId } = await import("../lib/proxy-links");
    expect(getLinkedUserId("proxy-oid-1")).toBe(ALICE);
  });
});

// Coverage that used to live in tests/reminders-unlink.test.ts, now that /me/devices/unlink is the only
// self-unlink route (same shared logic, lib/unlink-own-web.ts).
describe("POST /me/devices/unlink: the rest of the self-unlink contract", () => {
  const PROXY_ID = "proxy-oid-1";

  it("audits the unlink as unlink-browser-self under the person", async () => {
    await linkForTests(PROXY_ID, ALICE);
    asAliasViewer();
    const { POST } = await import("../app/me/devices/unlink/route");
    await POST(post("/me/devices/unlink"));
    const { getDb } = await import("../lib/db");
    const rows = getDb().prepare("SELECT actor_id FROM audit_log WHERE action = 'unlink-browser-self'").all();
    expect(rows).toEqual([{ actor_id: ALICE }]);
  });

  it("answers JSON for a JSON caller", async () => {
    await linkForTests(PROXY_ID, ALICE);
    asAliasViewer();
    const { POST } = await import("../app/me/devices/unlink/route");
    const res = await POST(post("/me/devices/unlink", {}, { json: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, unlinked: true });
  });

  it("refuses a post with no Origin at all, and removes nothing", async () => {
    await linkForTests(PROXY_ID, ALICE);
    asAliasViewer();
    const { POST } = await import("../app/me/devices/unlink/route");
    const noOrigin = new Request("http://localhost/me/devices/unlink", { method: "POST", headers: { host: "localhost" } });
    expect((await POST(noOrigin)).status).toBe(403);
    const { getLinkedUserId } = await import("../lib/proxy-links");
    expect(getLinkedUserId(PROXY_ID)).toBe(ALICE);
  });

  it("only ever removes the caller's own link, whatever the body says", async () => {
    await linkForTests(PROXY_ID, ALICE);
    await linkForTests("proxy-oid-other", MARIE);
    asAliasViewer();
    const { POST } = await import("../app/me/devices/unlink/route");
    await POST(post("/me/devices/unlink", { proxyUserId: "proxy-oid-other", email: MARIE }, { json: true }));
    const { getLinkedUserId } = await import("../lib/proxy-links");
    expect(getLinkedUserId(PROXY_ID)).toBeNull();
    expect(getLinkedUserId("proxy-oid-other")).toBe(MARIE);
  });

  it("401s with no proxy viewer, or when proxy headers are not trusted", async () => {
    current = {};
    const { POST } = await import("../app/me/devices/unlink/route");
    expect((await POST(post("/me/devices/unlink"))).status).toBe(401);
    delete process.env.BAB_TRUST_PROXY_IDENTITY;
    (await import("../lib/config"))._resetConfigForTests();
    asAliasViewer();
    expect((await POST(post("/me/devices/unlink"))).status).toBe(401);
  });

  it("is a harmless no-op for a browser that was not linked", async () => {
    asAliasViewer({ id: "proxy-oid-never" });
    const { POST } = await import("../app/me/devices/unlink/route");
    const res = await POST(post("/me/devices/unlink", {}, { json: true }));
    expect(await res.json()).toEqual({ ok: true, unlinked: false });
  });
});

describe("POST /me/devices/claim", () => {
  it("links an alias-only SSO account with no users row and redirects to the page", async () => {
    asAliasViewer();
    const { POST } = await import("../app/me/devices/claim/route");
    const res = await POST(post("/me/devices/claim", { email: ALICE }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost/me/devices");
    const { getLinkedUserId } = await import("../lib/proxy-links");
    expect(getLinkedUserId("proxy-oid-1")).toBe(ALICE);
  });

  it("refuses a mismatch with a code, never the message", async () => {
    asAliasViewer({ name: "Marie Curie", email: "mcurie@example.com" });
    const { POST } = await import("../app/me/devices/claim/route");
    const res = await POST(post("/me/devices/claim", { email: ALICE }));
    expect(res.headers.get("location")).toBe("http://localhost/me/devices?claim=mismatch");
  });

  it("goes back to the page in a safe `next`, with the refusal code on that page", async () => {
    asAliasViewer({ name: "Marie Curie", email: "mcurie@example.com" });
    const { POST } = await import("../app/me/devices/claim/route");
    const refused = await POST(post("/me/devices/claim", { email: ALICE, next: "/inbox" }));
    expect(refused.headers.get("location")).toBe("http://localhost/inbox?claim=mismatch");
    asAliasViewer();
    const ok = await POST(post("/me/devices/claim", { email: ALICE, next: "/memory/abc-12" }));
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("http://localhost/memory/abc-12");
  });

  it("never redirects off the site, whatever `next` says", async () => {
    asAliasViewer({ name: "Marie Curie", email: "mcurie@example.com" });
    const { POST } = await import("../app/me/devices/claim/route");
    for (const next of ["//evil.example.test", "@evil.example.test", ".evil.example.test", "https://evil.example.test/x", "/\\evil.example.test", "/inbox?x=1", "/a/../b", ""]) {
      const res = await POST(post("/me/devices/claim", { email: ALICE, next }));
      expect(res.headers.get("location"), next).toBe("http://localhost/me/devices?claim=mismatch");
    }
  });

  it("is refused cross-site", async () => {
    asAliasViewer();
    const { POST } = await import("../app/me/devices/claim/route");
    expect((await POST(post("/me/devices/claim", { email: ALICE }, { headers: { origin: "https://evil.example.test" } }))).status).toBe(403);
  });
});

describe("the old /me/token address", () => {
  it("redirects permanently to /me/devices, including the old sub-paths", async () => {
    const { default: config } = await import("../next.config");
    const redirects = await config.redirects!();
    const match = (p: string) => redirects.find((r) => r.source === p);
    expect(match("/me/token")).toMatchObject({ destination: "/me/devices", permanent: true });
    expect(match("/me/token/:path*")).toMatchObject({ destination: "/me/devices", permanent: true });
  });

  it("no route or page is left under app/me/token", async () => {
    const { existsSync } = await import("node:fs");
    expect(existsSync(new URL("../app/me/token", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../lib/tokens.ts", import.meta.url))).toBe(false);
  });
});

describe("the address a device identified from, and the connections", () => {
  it("shows the address in a From column", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Windows laptop", undefined, "192.0.2.5");
    await connect("b", ALICE, "Mac mini", undefined, null);
    asAliasViewer();
    const html = await render();
    expect(html).toContain("From");
    expect(html).toContain("192.0.2.5");
    expect(html).toContain("unknown");
  });

  it("has no new-device banner, no (new) mark and no hold text any more", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Windows laptop", undefined, "192.0.2.5");
    asAliasViewer();
    const html = await render();
    expect(html).not.toMatch(/New device connected|\(new\)|Not you\?|held/i);
    expect(html).not.toContain("Revoke");
    expect(html).not.toContain("/connect/");
  });

  it("lists the connections that said they are the person in the last 7 days, without the session id", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    const c = await import("../lib/mcp-connections");
    const mine = c._insertConnectionForTests();
    c.bindConnection(mine, ALICE);
    const hers = c._insertConnectionForTests();
    c.bindConnection(hers, MARIE);
    c._insertConnectionForTests(); // never identified
    asAliasViewer();
    const html = await render();
    expect(html).toContain("Connections that told BAB they are you in the last 7 days");
    expect(html.match(/MCP session/g)).toHaveLength(1);
    expect(html).not.toContain(mine);
    expect(html).not.toContain(hers);
  });

  it("shows no connections block when there are none, or only old ones", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    const c = await import("../lib/mcp-connections");
    const { getDb } = await import("../lib/db");
    const old = c._insertConnectionForTests();
    c.bindConnection(old, ALICE);
    getDb().prepare("UPDATE mcp_connections SET last_seen_at = ?").run(Date.now() - 8 * 86_400_000);
    asAliasViewer();
    expect(await render()).not.toContain("MCP session");
  });

  it("labels an address nobody has verified, and not once BAB_CLIENT_IP_HEADER is set", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    await connect("a", ALICE, "Laptop", undefined, "192.0.2.5");
    asAliasViewer();
    expect(await render()).toContain("192.0.2.5 (unverified)");
    process.env.BAB_CLIENT_IP_HEADER = "x-real-ip";
    (await import("@/lib/config"))._resetConfigForTests(); // same module registry as the routes
    try {
      const verified = await render();
      expect(verified).toContain("192.0.2.5");
      expect(verified).not.toContain("(unverified)");
    } finally {
      delete process.env.BAB_CLIENT_IP_HEADER;
      _resetConfigForTests();
    }
  });

  it("the unlink text no longer promises to take devices with it", async () => {
    await linkForTests("proxy-oid-1", ALICE);
    asAliasViewer();
    const html = await render();
    expect(html).toContain("This browser is linked to");
    expect(html).not.toContain("Devices connected through this browser");
  });
});
