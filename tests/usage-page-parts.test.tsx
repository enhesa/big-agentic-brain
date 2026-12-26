import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AreaLine,
  Bar,
  GroupedColumns,
  HBars,
  NumbersTable,
  SparkColumns,
  SparkLine,
  StackedColumns,
  TrendCells,
  axisTicks,
  monthMarks,
  type Datum,
} from "../app/usage/charts";

/** The charts of /usage as they are drawn, and the parts of the page that need a brain with content. */

const html = (el: ReactElement) => renderToStaticMarkup(el);
const week = (label: string, ...values: number[]): Datum => ({
  label,
  values,
  tip: { title: `Week of ${label}`, lines: values.map((v, i) => ({ name: `s${i}`, value: String(v) })) },
});
const SERIES = [
  { name: "Saves", className: "one" },
  { name: "Searches", className: "two" },
];

describe("the marks of an axis", () => {
  it.each([
    [0, [0, 1]],
    [1, [0, 1]],
    [2, [0, 1, 2]],
    [4, [0, 2, 4]],
    [9, [0, 5, 10]],
    [63, [0, 25, 50, 75]],
    [70, [0, 25, 50, 75]],
    [440, [0, 250, 500]],
    [2215, [0, 500, 1000, 1500, 2000, 2500]],
    [4512, [0, 2500, 5000]],
    [10444, [0, 2500, 5000, 7500, 10000, 12500]],
  ])("covers %i with %j", (largest, ticks) => {
    expect(axisTicks(largest)).toEqual(ticks);
  });

  it("always reaches the largest value, in 2 to 5 equal whole steps, and leaves less than half of the plot empty", () => {
    for (let n = 2; n < 60_000; n = Math.ceil(n * 1.07)) {
      const t = axisTicks(n);
      const step = t[1];
      expect(Number.isInteger(step), `${n}`).toBe(true);
      expect(t.every((v, i) => v === i * step), `${n}`).toBe(true);
      expect(t.length, `${n}`).toBeGreaterThanOrEqual(2);
      expect(t.length, `${n}`).toBeLessThanOrEqual(6);
      expect(t.at(-1), `${n}`).toBeGreaterThanOrEqual(n);
      expect(n / t.at(-1)!, `${n}`).toBeGreaterThan(0.5);
    }
  });

  it("does not fail on a number that is none", () => {
    expect(axisTicks(Number.NaN)).toEqual([0, 1]);
    expect(axisTicks(-Infinity)).toEqual([0, 1]);
  });
});

describe("the months over a table of weeks", () => {
  /** `n` Mondays up to and including the one given, oldest first. */
  const mondays = (last: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(last) - (n - 1 - i) * 7 * 86_400_000).toISOString().slice(0, 10));
  const named = (weeks: string[], on: "wide" | "phone") => {
    const marks = monthMarks(weeks);
    return weeks.filter((_, i) => marks[i] === "all" || (on === "wide" && marks[i] === "wide"));
  };

  it("names each month above its first week, and the oldest week when the next name leaves room", () => {
    expect(named(mondays("2026-12-21", 15), "wide")).toEqual(["2026-09-14", "2026-10-05", "2026-11-02", "2026-12-07"]);
    // 28 Sep is one week before October's name, so it stays without one.
    expect(named(mondays("2026-12-21", 13), "wide")).toEqual(["2026-10-05", "2026-11-02", "2026-12-07"]);
    expect(named(["2026-12-14", "2026-12-21"], "wide")).toEqual(["2026-12-14"]);
    expect(monthMarks([])).toEqual([]);
  });

  it("gives every name on a phone the room it needs, for any number of weeks, whenever it is read", () => {
    const tight: string[] = [];
    for (let w = 0; w < 52; w++) {
      const last = new Date(Date.parse("2026-12-21") + w * 7 * 86_400_000).toISOString().slice(0, 10);
      for (let n = 1; n <= 52; n++) {
        const weeks = mondays(last, n);
        const at = named(weeks, "phone").map((m) => weeks.indexOf(m));
        // The columns share 118 pixels on the narrowest screen, with 14 beside the last one. A name takes up to 27.
        const px = 118 / n;
        const isRoomy = at.every((i, k) => ((at[k + 1] ?? n + 14 / px) - i) * px > 27);
        if (at.length === 0 || !isRoomy) tight.push(`${last}, ${n} weeks: ${at}`);
      }
    }
    expect(tight).toEqual([]);
  });
});

describe("a chart per week", () => {
  it("is one picture with a name, and says every number in the box of its week", () => {
    const out = html(createElement(GroupedColumns, { data: [week("1 Jan", 3, 10), week("8 Jan", 0, 2215)], series: SERIES, label: "Saves and searches", testId: "c" }));
    expect(out).toMatch(/^<div class="[^"]*" role="img" aria-label="Saves and searches" data-testid="c">/);
    expect(out).toContain("<b>Week of 8 Jan</b>");
    expect(out).toContain("<strong>2215</strong>");
    // Zero has no bar; anything above it is at least 2 pixels high.
    expect(out).toContain('style="height:0"');
    expect(out).toContain("height:max(2px, 0.12%)");
  });

  it("names at most eight weeks, the newest always", () => {
    const data = Array.from({ length: 52 }, (_, i) => week(`w${i}`, i));
    const out = html(createElement(AreaLine, { data, label: "x", testId: "c" }));
    const names = [...out.matchAll(/xLabel[^>]*>(w\d+)</g)].map((m) => m[1]);
    expect(names).toHaveLength(8);
    expect(names.at(-1)).toBe("w51");
  });

  it("opens the box of a week toward the middle", () => {
    const out = html(createElement(AreaLine, { data: [week("a", 1), week("b", 2), week("c", 3), week("d", 4)], label: "x", testId: "c" }));
    expect([...out.matchAll(/_tip(Right|Left)_/g)].map((m) => m[1])).toEqual(["Right", "Right", "Left", "Left"]);
    // One week fills the plot: beside it the box would be off the page.
    const one = html(createElement(GroupedColumns, { data: [week("1 Jan", 3, 10)], series: SERIES, label: "x", testId: "c" }));
    expect([...one.matchAll(/_tip(Right|Left|In)_/g)].map((m) => m[1])).toEqual(["In"]);
  });

  it("stacks the parts of a week and writes the total on the newest one only", () => {
    const out = html(createElement(StackedColumns, { data: [week("a", 5, 1), week("b", 7, 0)], series: SERIES, label: "x", testId: "c" }));
    expect([...out.matchAll(/_cap_[^>]*>(\d+)</g)].map((m) => m[1])).toEqual(["7"]);
    // A part that is 0 is left out, so no gap is drawn for it.
    expect(out.match(/<i class="two"/g)).toHaveLength(1);
  });

  it("lists the same numbers in a table, newest first, in a box a keyboard can scroll", () => {
    const out = html(createElement(NumbersTable, { label: "Saves, numbers per week", head: ["Week of", "Saves"], rows: [["1 Jan", "3"], ["8 Jan", "2,215"]] }));
    expect(out).toContain('tabindex="0" role="region" aria-label="Saves, numbers per week"');
    expect(out.indexOf("8 Jan")).toBeLessThan(out.indexOf("1 Jan"));
  });
});

describe("a small trend", () => {
  it("needs two weeks", () => {
    expect(html(createElement(SparkLine, { values: [4], label: "x" }))).toBe("");
    expect(html(createElement(SparkColumns, { weeks: [{ value: 4, title: "a" }], label: "x" }))).toBe("");
  });

  it("draws nothing for a week that was not measured, and marks the newest one", () => {
    const out = html(
      createElement(SparkColumns, { weeks: [{ value: 0.5, title: "a: 50%" }, { value: null, title: "b: no searches" }, { value: 0.25, title: "c: 25%" }], label: "x", className: "week", className2: "now" }),
    );
    expect([...out.matchAll(/<i class="(\w+)" style="height:([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual([
      ["week", "max(2px, 100%)"],
      ["week", "0"],
      ["now", "max(2px, 50%)"],
    ]);
    expect(out).toContain('title="b: no searches"');
  });

  it("gives each count its total and its own scale", () => {
    const cell = (key: string, values: number[]) => ({ key, label: key, values, title: "", className: "c" });
    const out = html(createElement(TrendCells, { cells: [cell("Set", [1, 1200]), cell("Done", [0, 2])], weeks: ["Week of 1 Jan", "Week of 8 Jan"], label: "x" }));
    expect([...out.matchAll(/<strong[^>]*>([\d,]+)</g)].map((m) => m[1])).toEqual(["1,201", "2"]);
    expect(out.match(/height:max\(2px, 100%\)/g)).toHaveLength(2);
    expect(out).toContain('title="Week of 8 Jan: 1,200"');
  });
});

describe("a horizontal bar", () => {
  it("is as long as its share of the largest, with its number at the end, and none for 0", () => {
    const out = html(createElement(HBars, { label: "x", rows: [{ key: "a", label: "a", n: 4293, title: "" }, { key: "b", label: "b", n: 21, title: "" }, { key: "c", label: "c", n: 0, title: "" }] }));
    expect([...out.matchAll(/--share:([\d.]+)/g)].map((m) => m[1])).toEqual(["1.0000", "0.0049"]);
    expect(out).toContain(">4,293<");
    expect(html(createElement(Bar, { n: 0, max: 5 }))).not.toContain("<i");
  });
});

describe("the page over a brain with content", () => {
  let dataDir: string;
  const MAINT = "mia.maint@example.com";
  const A = "ann.a@example.com";
  const B = "bob.b@example.com";
  const SEARCH = "/mcp#tools/call:bab_search";

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "bab-usage-parts-"));
    process.env.DATA_DIR = dataDir;
    process.env.BAB_MAINTAINERS = MAINT;
    process.env.BAB_TRUST_PROXY_IDENTITY = "1";
    vi.resetModules();
  });

  afterEach(async () => {
    (await import("../lib/db"))._resetDbForTests();
    rmSync(dataDir, { recursive: true, force: true });
    for (const k of ["DATA_DIR", "BAB_MAINTAINERS", "BAB_TRUST_PROXY_IDENTITY"]) delete process.env[k];
    for (const m of ["next/headers", "next/navigation", "@/app/components/shell/Shell"]) vi.doUnmock(m);
    vi.resetModules();
  });

  async function db() {
    return (await import("../lib/db")).getDb();
  }

  async function people(...ids: string[]) {
    const { upsertUser } = await import("../lib/users");
    for (const id of ids) upsertUser({ id, email: id, name: id.split(".")[0], roles: [] });
  }

  async function memory(authorId: string, over: { title?: string; project?: string; tags?: string[]; kind?: "learning" | "practice" } = {}) {
    const { create } = await import("../lib/learnings");
    const l = create({ authorId, title: over.title ?? `Memory ${Math.random()}`, body: `Body ${Math.random()}`, project: over.project ?? null, tags: over.tags, kind: over.kind, confirmNotDuplicate: true });
    return l.id;
  }

  async function search(actor: string, at: string, details: unknown) {
    (await db())
      .prepare("INSERT INTO audit_log (actor_id, action, entity, entity_id, via, at, path, details) VALUES (?, 'POST', 'request', 'x', 'mcp', ?, ?, ?)")
      .run(actor, at, SEARCH, JSON.stringify(details));
  }

  async function render(email: string) {
    (await import("../lib/config"))._resetConfigForTests();
    vi.doMock("next/headers", () => ({
      headers: async () => new Headers({ "x-auth-request-user": "f1", "x-auth-request-email": email, "x-auth-request-preferred-username": "Viewer" }),
    }));
    vi.doMock("next/navigation", () => ({ notFound: () => undefined }));
    vi.doMock("@/app/components/shell/Shell", () => ({ default: ({ children }: { children: unknown }) => children }));
    await people(MAINT);
    const Page = (await import("../app/usage/page")).default;
    return (await import("react-dom/server")).renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  }

  it("ranks the projects without the company-wide memories, and links those beside the title", async () => {
    await people(A);
    for (let i = 0; i < 3; i++) await memory(A);
    await memory(A, { project: "web-shop" });
    const page = await render(A);
    const card = page.slice(page.indexOf('aria-label="Top projects"'), page.indexOf('aria-label="Most helpful"'));
    expect(card).toMatch(/<a [^>]*href="\/memory\?project=_general"[^>]*>3 more without a project<\/a>/);
    expect(card).toContain('href="/memory?project=web-shop"');
    // The largest project sets the scale, not the memories without one.
    expect([...card.matchAll(/--share:([\d.]+)/g)].map((m) => m[1])).toEqual(["1.0000"]);
  });

  it("links each kind and each team to its memories", async () => {
    await people(A, B);
    await memory(A, { tags: ["engineering"] });
    await memory(B, { tags: ["engineering"], kind: "practice" });
    await memory(B, { tags: ["legal"] });
    await memory(B, { tags: [] });
    const page = await render(A);
    expect(page).toContain('href="/memory?kind=learning"');
    expect(page).toContain('href="/memory?kind=practice"');
    const table = page.slice(page.indexOf('aria-label="Live memories and distinct authors per week, by team tag"'));
    const rows = [...table.slice(0, table.indexOf("</table>")).matchAll(/<th scope="row".*?<\/tr>/gs)].map((m) => m[0]);
    // Most memories first; no team tag is last, and is no link.
    expect(rows.map((r) => r.match(/>([^<>]+)<\/(?:a|th)>/)?.[1])).toEqual(["Engineering", "Legal", "No team tag"]);
    expect(rows[0]).toContain('href="/memory?tag=engineering"');
    expect(rows[2]).not.toContain("href=");
    // Two people saved for Engineering this week.
    expect(rows[0]).toMatch(/title="Engineering, week of [^"]+: 2 authors">2</);
  });

  it("lists first what several people looked for, not what one agent asked over and over", async () => {
    await people(A, B);
    await memory(A); // the first row says since when there is data
    const at = ((await db()).prepare("SELECT datetime('now') AS t").get() as { t: string }).t;
    for (let i = 0; i < 9; i++) await search(A, at, { results: 0, weak: 0, q: "nightly report" });
    await search(A, at, { results: 0, weak: 0, q: "Invoice template" });
    await search(B, at, { results: 3, weak: 1, q: "invoice template" });
    await search(B, at, { results: 0, weak: 0, q: '<page-context id="7">what is on this page' });
    const page = await render(MAINT);
    const list = page.slice(page.indexOf('data-testid="zero-queries"'));
    const items = [...list.slice(0, list.indexOf("</ol>")).matchAll(/<li[^>]*title="([^"]+)"[^>]*><span[^>]*>([^<]+)<\/span><span[^>]*>([^<]+)</g)].map((m) => [m[2], m[3], m[1].split(",")[0]]);
    expect(items).toEqual([
      ["invoice template", "2 people", "2 times by 2 people"],
      ["nightly report", "1 person", "9 times by 1 person"],
    ]);
  });

  it("shows what was saved this week, and says how each number is counted in text", async () => {
    await people(A, B);
    const id = await memory(A);
    const d = await db();
    d.prepare("INSERT INTO learning_costs (learning_id, active_ms, tokens) VALUES (?, ?, ?)").run(id, 50 * 60_000, 80_000);
    d.prepare("INSERT INTO votes (learning_id, voter_id, kind) VALUES (?, ?, 'helpful')").run(id, B);
    d.prepare("INSERT INTO reuse_costs (learning_id, voter_id, kind, active_ms, tokens) VALUES (?, ?, 'helpful', ?, ?)").run(id, B, 10 * 60_000, 20_000);
    const page = await render(A);
    // Under an hour in minutes, so a first reuse does not read as 0.7 h.
    expect(page).toMatch(/data-testid="tile-time-saved"[^>]*>40 min</);
    expect(page).toContain(">+40 min this week<");
    expect(page).toContain(">+60K this week<");
    const how = [...page.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
    expect(how).toEqual([
      ...["Agent time saved", "Tokens saved", "Searches with a helpful reaction", "People enrolled", "Memories saved (12 months)", "Searches", "Found it helpful", "Active this week"],
      ...["Quiet 9+ months", "Never used", "Unchecked advice", "Checks answered", "Comments", "Flags waiting"],
      ...["Archived unread", "Archived, not helpful", "Archived by flags", "Retired", "Restored or kept", "Old memories verified"],
    ]);
  });
});

describe("the styles of /usage", () => {
  const css = readFileSync(path.join(__dirname, "../app/usage/usage.module.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const source = ["page.tsx", "charts.tsx"].map((f) => readFileSync(path.join(__dirname, "../app/usage", f), "utf8")).join("\n");

  it("has a rule for every class the page asks for, and none that nothing uses", () => {
    const used = new Set([...source.matchAll(/\bstyles\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
    for (const span of ["s5", "s6", "s7", "s12"]) used.add(span); // styles[span]
    const defined = new Set([...css.matchAll(/\.([A-Za-z][A-Za-z0-9_]*)(?=[^{}]*\{)/g)].map((m) => m[1]));
    expect([...used].filter((c) => !defined.has(c))).toEqual([]);
    expect([...defined].filter((c) => !used.has(c))).toEqual([]);
  });

  it("keeps coral for what is bad: it is no series", () => {
    expect(css).toMatch(/--u-bad: var\(--coral\)/);
    expect(css.match(/var\(--coral\)/g)).toHaveLength(1);
    const series = source.match(/const SERIES = \{[\s\S]*?\} satisfies/)![0];
    expect(new Set([...series.matchAll(/styles\.(\w+)/g)].map((m) => m[1]))).toEqual(new Set(["bg1", "bg2", "bg3"]));
  });

  it("on a phone the box of a week stands above it: beside a week in the middle there is no room", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 640px)"), css.indexOf("@media (max-width: 360px)"));
    expect(phone).toMatch(/\.tip \{\s*top: auto;\s*bottom: calc\(100% \+ 4px\);/);
    expect(phone).toMatch(/\.tipRight \{\s*left: -12px;/);
    expect(phone).toMatch(/\.tipLeft \{\s*right: -12px;/);
  });

  it("gives the project names up to half of their card, all bars starting on one line", () => {
    expect(css).toMatch(/\.hbars:not\(\.hbars2\) \{\s*display: grid;\s*grid-template-columns: fit-content\(50%\) minmax\(0, 1fr\);/);
    expect(css).toMatch(/\.hbars:not\(\.hbars2\) > \.hbar \{\s*grid-column: 1 \/ -1;\s*grid-template-columns: subgrid;/);
  });

  it("prints its bars and keeps them in a high-contrast theme: they are backgrounds", () => {
    expect(css).toMatch(/\.stackBar > i,[^{]*\{\s*print-color-adjust: exact;\s*forced-color-adjust: none;/);
  });
});
