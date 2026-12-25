import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Every page shares one footer and one page width, so the top bar sits on the same pixels
 * on every page (decided: "all pages have the same max width, so the navbar is not jumpy").
 */

const ROOT = process.cwd();
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const FOOTER_LINKS = ['href="/memory"', 'href="/docs"', 'href="/changelog"', 'href="/feedback"'];

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "bab-layout-test-"));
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

function footerOf(html: string): string {
  const m = html.match(/<footer[\s\S]*<\/footer>/);
  expect(m, "the page renders a footer").not.toBeNull();
  return m![0];
}

function pageFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "api") continue;
      out.push(...pageFiles(full));
    } else if (name === "page.tsx") {
      out.push(path.relative(ROOT, full).split(path.sep).join("/"));
    }
  }
  return out;
}

describe("one footer on every page", () => {
  it("the Shell renders the home page footer with all its links", async () => {
    const { default: Shell } = await import("../app/components/shell/Shell");
    const footer = footerOf(renderToStaticMarkup(Shell({ children: <div>content</div> })));
    for (const link of FOOTER_LINKS) expect(footer).toContain(link);
  });

  it("the home page, /docs and /changelog render the same footer", async () => {
    const { renderToReadableStream } = await import("react-dom/server.edge");
    const { default: Home } = await import("../app/page");
    const home = (await new Response(await renderToReadableStream(<Home />)).text()).replace(/<!-- -->/g, "");
    const { default: DocsPage } = await import("../app/docs/page");
    const docs = renderToStaticMarkup(await DocsPage());
    const { default: ChangelogPage } = await import("../app/changelog/page");
    const changelog = renderToStaticMarkup(await ChangelogPage());

    const footers = [home, docs, changelog].map((html) => footerOf(html).replace(/<!-- -->/g, ""));
    for (const footer of footers) {
      for (const link of FOOTER_LINKS) expect(footer).toContain(link);
    }
    expect(footers[1]).toBe(footers[0]);
    expect(footers[2]).toBe(footers[0]);
  });

  it("every page either renders the Shell, is the home page with the shared footer, or only redirects", () => {
    const pages = pageFiles(path.join(ROOT, "app"));
    expect(pages.length).toBeGreaterThan(10);
    for (const file of pages) {
      const src = read(file);
      if (file === "app/page.tsx") {
        expect(src).toContain('from "./components/shell/Footer"');
        continue;
      }
      if (/\bredirect\(/.test(src) && !src.includes("<")) continue;
      const redirectOnly = /\bredirect\(/.test(src) && !/return\s*\(?\s*</.test(src);
      if (redirectOnly) continue;
      expect(src, `${file} renders inside the Shell, so it gets the footer and the shared width`).toContain("<Shell");
    }
  });

  it("there is one footer component", () => {
    const landing = readdirSync(path.join(ROOT, "app/components/landing"));
    expect(landing).not.toContain("Footer.tsx");
  });
});

describe("one page width", () => {
  const globals = read("app/globals.css");

  it("globals.css defines the width token once", () => {
    expect(globals.match(/--shell-max-width:\s*\d+px;/g)).toHaveLength(1);
    expect(globals).toMatch(/--shell-gutter:\s*\d+px;/);
    expect(globals).toMatch(/scrollbar-gutter:\s*stable/);
  });

  it("the inner pages' container and the home page wrap both read the token", () => {
    const container = globals.match(/\.container\s*\{[^}]*\}/)![0];
    expect(container).toContain("max-width: var(--shell-max-width)");
    expect(container).toContain("padding: 0 var(--shell-gutter)");
    const wrap = read("app/landing.module.css").match(/\.wrap\s*\{[^}]*\}/)![0];
    expect(wrap).toContain("max-width: var(--shell-max-width)");
    expect(wrap).toContain("padding: 0 var(--shell-gutter)");
  });

  it("both top bars and the footer sit in that box", () => {
    expect(read("app/components/shell/TopNav.tsx")).toMatch(/className=\{`container /);
    expect(read("app/components/landing/TopBar.tsx")).toContain("styles.wrap");
    expect(read("app/components/shell/Footer.tsx")).toMatch(/className=\{`container /);
  });

  it("the bar reserves the bold width of each link, so the current page does not nudge the nav", () => {
    expect(read("app/components/shell/NavLinks.tsx")).toContain("data-label={item.label}");
    expect(read("app/components/shell/NavLinks.module.css")).toMatch(
      /\.navLink::before\s*\{[^}]*content:\s*attr\(data-label\)[^}]*font-weight:\s*600/,
    );
  });

  it("every page stands on the film's paper, and both bars are solid paper", () => {
    const globals = read("app/globals.css");
    expect(globals).toMatch(/--paper:\s*#fafaf7/);
    expect(globals).toMatch(/--sand:\s*#f0f0eb/);
    expect(globals).toMatch(/--sheet:\s*#ffffff/);
    // Off-whites, not beige: paper and sand stay nearly neutral, and the film draws on the same two.
    for (const token of ["--paper", "--sand"]) {
      const hex = globals.match(new RegExp(`${token}:\\s*#([0-9a-f]{6})`))![1];
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(Math.max(r, g, b) - Math.min(r, g, b), `${token} is nearly neutral`).toBeLessThanOrEqual(6);
    }
    const story = read("lib/film-story.mjs");
    expect(story).toContain('paper: "#fafaf7"');
    expect(story).toContain('sand: "#f0f0eb"');
    expect(globals).toMatch(/body\s*\{[^}]*background:\s*var\(--paper\)/);
    for (const file of ["app/components/shell/Shell.module.css", "app/landing.module.css"]) {
      expect(read(file), file).toMatch(/\.topbar\s*\{[^}]*background:\s*var\(--paper\)/);
    }
    // The shell no longer paints the page white over the paper.
    expect(read("app/components/shell/Shell.module.css")).not.toMatch(/\.content\s*\{[^}]*background/);
  });

  it("the landing page is one paper ground with one band, sand for installing, and the film drawn on the paper", () => {
    const css = read("app/landing.module.css");
    // Every rule for the selector, media queries included. A selector that is gone fails the test.
    const rule = (selector: string) => {
      const found = css.match(new RegExp(`\\${selector}\\s*\\{[^}]*\\}`, "g"));
      expect(found, `${selector} has a rule`).not.toBeNull();
      return found!.join("\n");
    };
    expect(rule(".page")).toContain("background: var(--paper)");
    expect(rule(".hero")).toContain("background: var(--paper)");
    // No section paints white, a gradient or the old grey over the paper.
    for (const section of [".section", ".getSection", ".faqList"]) {
      expect(rule(section), section).not.toMatch(/background/);
    }
    // A band draws its ground behind the section, so its content keeps the page's one column.
    expect(css).toMatch(/\.band::before\s*\{[^}]*background:\s*var\(--band\)/);
    expect(rule(".installSection")).toContain("--band: var(--sand)");
    expect(read("app/components/landing/GetStarted.tsx")).toContain("styles.band");
    // The film has no band and no ground of its own: its paper is the page's paper.
    expect(rule(".filmSection")).not.toMatch(/--band|background/);
    expect(read("app/components/landing/Film.tsx")).not.toContain("styles.band");
    // Where the scroll plays it, the film has no frame either, and its soft shapes run past its edge.
    expect(rule(".filmStage")).toContain("overflow: visible");
  });

  it("the FAQ is two balanced columns of rows that never split", () => {
    const css = read("app/landing.module.css");
    expect(css).toMatch(/\.faqList\s*\{[^}]*columns:\s*2/);
    expect(css).toMatch(/\.faqItem\s*\{[^}]*break-inside:\s*avoid/);
  });

  it("teal words and the focus ring use the dark teal, which passes contrast on paper", () => {
    const globals = read("app/globals.css");
    const hex = globals.match(/--teal-ink:\s*(#[0-9a-f]{6})/)?.[1];
    expect(hex, "--teal-ink is defined").toBeTruthy();
    const lum = (h: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(h.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const ground of ["#fafaf7", "#f0f0eb", "#ffffff"]) {
      expect(ratio(hex!, ground), `teal ink on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(globals).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--teal-ink\)/);
    expect(globals).toMatch(/\.kicker\s*\{[^}]*color:\s*var\(--teal-ink\)/);
    // The bright teal is a fill. No stylesheet sets it as a text colour or a focus ring.
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : name.endsWith(".css") ? [full] : [];
      });
    for (const file of walk(path.join(ROOT, "app"))) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/^\s*(color|outline|text-decoration-color):[^;]*var\(--teal\);/m);
    }
  });

  it("the page you are on is marked by weight and a shape, never by colour alone", () => {
    const links = read("app/components/shell/NavLinks.module.css");
    expect(links).toMatch(/\.navLinkOn,\s*\.navLinkOn:hover\s*\{[^}]*font-weight:\s*600[^}]*background:\s*var\(--sand\)/);
    // Under More: More itself is marked the same way.
    expect(links).toMatch(/\.moreOn,[^{]*\{[^}]*font-weight:\s*600[^}]*background:\s*var\(--sand\)/);
    expect(read("app/components/shell/NavLinks.tsx")).toContain('aria-current={isCurrent(item) ? "page" : undefined}');
  });

  it("on a phone both bars are one line, and nothing in it scrolls sideways", () => {
    for (const file of ["app/components/shell/Shell.module.css", "app/landing.module.css"]) {
      const css = read(file);
      expect(css, file).toMatch(/@media \(max-width: 640px\)[\s\S]*?\.brandName,\s*\.brandSep\s*\{\s*display:\s*none/);
    }
    const links = read("app/components/shell/NavLinks.module.css");
    expect(links).not.toContain("overflow-x");
    const phone = links.slice(links.indexOf("@media (max-width: 640px)"));
    expect(phone).toMatch(/\.nav\s*\{[^}]*flex-wrap:\s*nowrap/);
    // Room for the unread count on a small phone (measured in a browser: one line from 320 pixels up).
    expect(links).toMatch(/@media \(max-width: 400px\)[\s\S]*?\.navLink,\s*\.moreLabel\s*\{\s*padding:\s*6px 4px/);
    // A thumb needs 44 pixels: in the bar and in the open menu.
    expect(phone).toMatch(/\.navLink::after,\s*\.moreLabel::before\s*\{[^}]*inset:\s*-8px 0/);
    expect(links).toMatch(/\.morePanel \.navLink\s*\{[^}]*min-height:\s*44px/);
  });

  it("no stylesheet outside the token hard-codes the old page widths", () => {
    const cssFiles: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name.endsWith(".css")) cssFiles.push(full);
      }
    };
    walk(path.join(ROOT, "app"));
    for (const file of cssFiles) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/(?<!-)max-width:\s*(1160|1180)px/);
    }
  });
});
