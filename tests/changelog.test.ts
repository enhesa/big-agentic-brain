import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { CHANGELOG } from "../lib/changelog";

/**
 * The changelog is dated, not versioned: one entry per day, newest
 * first.
 */

describe("CHANGELOG", () => {
  it("lists ISO dates, newest first, one entry per day", () => {
    for (const entry of CHANGELOG) expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(CHANGELOG[i - 1].date > CHANGELOG[i].date).toBe(true);
    }
  });

  it("is no older than the latest release, so a release cannot ship without its entry", async () => {
    const { readFileSync } = await import("node:fs");
    const released = readFileSync(path.join(process.cwd(), "CHANGELOG.md"), "utf8").match(/^## \[[^\]]+\]\([^)]*\) \((\d{4}-\d{2}-\d{2})\)/m);
    expect(released, "CHANGELOG.md has no release heading").not.toBeNull();
    expect(CHANGELOG[0].date >= released![1], `latest release ${released![1]} is newer than the newest entry in lib/changelog.ts`).toBe(true);
  });

  it("gives every entry a title and short, plain lines", () => {
    for (const entry of CHANGELOG) {
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.changes.length).toBeGreaterThan(0);
      for (const line of [entry.title, ...entry.changes]) {
        expect(line).not.toContain("—");
        expect(line.split(/\s+/).length).toBeLessThanOrEqual(20);
      }
    }
  });
});

describe("/changelog", () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "bab-changelog-test-"));
    process.env.DATA_DIR = dataDir;
    vi.resetModules();
    vi.doMock("next/headers", () => ({ headers: async () => new Headers() }));
  });

  afterEach(async () => {
    const { _resetDbForTests } = await import("../lib/db");
    _resetDbForTests();
    rmSync(dataDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    vi.doUnmock("next/headers");
    vi.resetModules();
  });

  it("renders every entry without an identity, with a date anchor each", async () => {
    const { default: ChangelogPage } = await import("../app/changelog/page");
    const html = renderToStaticMarkup(await ChangelogPage());
    expect(html).toContain("News");
    for (const entry of CHANGELOG) {
      expect(html).toContain(`id="${entry.date}"`);
      expect(html).toContain(entry.title);
    }
    expect(html).not.toMatch(/behind the scenes/i);
    expect(html).not.toContain('type="checkbox"');
  });

  it("shows the newest days in full and folds the older ones by month", async () => {
    const { default: ChangelogPage } = await import("../app/changelog/page");
    const html = renderToStaticMarkup(await ChangelogPage());
    const [recent, older] = html.split('aria-label="Older news"');
    for (const entry of CHANGELOG.slice(0, 7)) expect(recent).toContain(`id="${entry.date}"`);
    expect(recent.match(/ id="\d{4}-\d{2}-\d{2}"/g)).toHaveLength(7);
    // One closed fold per month, each with what it holds.
    const folded = CHANGELOG.slice(7);
    const months = [...new Set(folded.map((e) => e.date.slice(0, 7)))];
    expect(older.match(/<details class="[^"]*monthFold[^"]*">/g)).toHaveLength(months.length);
    for (const month of months) {
      const days = folded.filter((e) => e.date.startsWith(month));
      const changes = days.reduce((n, e) => n + e.changes.length, 0);
      expect(older).toContain(`${days.length} ${days.length === 1 ? "day" : "days"}, ${changes} ${changes === 1 ? "change" : "changes"}<`);
    }
    // A month whose newest days stand above the folds says that this is the rest of it.
    const begun = CHANGELOG[6].date.slice(0, 7) === folded[0].date.slice(0, 7);
    expect(older.match(/>Earlier in /g) ?? []).toHaveLength(begun ? 1 : 0);
  });

  it("folds the end of a long day, and leaves no line out", async () => {
    const { default: ChangelogPage } = await import("../app/changelog/page");
    const html = renderToStaticMarkup(await ChangelogPage());
    const long = CHANGELOG.find((e) => e.changes.length > 10)!;
    const day = html.slice(html.indexOf(`id="${long.date}"`)).split(/<li id="|<\/section>/)[0];
    expect(day.match(/<li>/g)).toHaveLength(long.changes.length);
    expect(day).toContain(`>${long.changes.length - 8} more changes</summary>`);
    expect(day.slice(0, day.indexOf("<details")).match(/<li>/g)).toHaveLength(8);
    const short = CHANGELOG.find((e) => e.changes.length <= 10)!;
    expect(html.slice(html.indexOf(`id="${short.date}"`)).split(/<li id="|<\/section>/)[0]).not.toContain("more change");
  });

  it("opens the month a linked day is folded in, and leaves everything else as it is", async () => {
    const { openDay } = await import("../app/changelog/OpenDay");
    const page = (month: { open: boolean } | null) => {
      const day = { closest: () => month, scrollIntoView: vi.fn() };
      return { day, doc: { getElementById: (id: string) => (id === "2026-11-05" ? day : null) } as unknown as Document };
    };
    const folded = { open: false };
    const a = page(folded);
    openDay(a.doc, "#2026-11-05");
    expect(folded.open).toBe(true);
    expect(a.day.scrollIntoView).toHaveBeenCalledTimes(1);
    // A day in an open month or among the newest ones: the browser is there already.
    for (const month of [{ open: true }, null]) {
      const b = page(month);
      openDay(b.doc, "#2026-11-05");
      expect(b.day.scrollIntoView).not.toHaveBeenCalled();
    }
    for (const hash of ["", "#", "#nothing"]) expect(() => openDay(page(folded).doc, hash)).not.toThrow();
  });

  it("marks the entry dated today with a Today pill, and no other", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(`${CHANGELOG[0].date}T12:00:00Z`));
      const { default: ChangelogPage } = await import("../app/changelog/page");
      const html = renderToStaticMarkup(await ChangelogPage());
      expect(html.match(/>Today</g)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
