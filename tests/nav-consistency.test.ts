import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import NavLinks from "../app/components/shell/NavLinks";
import { closesMenu } from "../app/components/shell/closes-menu";
import { NAV_ITEMS } from "../app/components/nav-items";

/**
 * The landing page and the inner pages render separate header components, each with its
 * own CSS module. That is deliberate, but it is exactly how the two navbars drifted apart
 * in the first place. So the LINKS are one component (NavLinks) with one stylesheet, and these
 * tests keep a call-to-action pill out of it (decided: same navbar everywhere, no button styling).
 */

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const LINKS = "app/components/shell/NavLinks.tsx";

describe("the navbar is the same everywhere", () => {
  it("both headers render the shared links and keep no list or link styles of their own", () => {
    for (const file of ["app/components/shell/TopNav.tsx", "app/components/landing/TopBar.tsx"]) {
      const src = read(file);
      expect(src).toContain("<NavLinks />");
      // A second hard-coded list is how they diverged before.
      expect(src).not.toMatch(/const NAV\s*=/);
      expect(src).not.toContain("navLink");
    }
    for (const file of ["app/components/shell/Shell.module.css", "app/landing.module.css"]) {
      expect(read(file)).not.toMatch(/\.nav(Link)?\b/);
    }
    expect(read(LINKS)).toContain("NAV_ITEMS");
  });

  it("no header styles a nav entry as a button", () => {
    for (const file of ["app/components/shell/TopNav.tsx", "app/components/landing/TopBar.tsx", LINKS]) {
      expect(read(file)).not.toContain("btnNavy");
    }
  });

  it("the links know how to hide the Inbox item and badge it", () => {
    const src = read(LINKS);
    expect(src).toContain("useInboxUnread");
    expect(src).toContain("InboxBadge");
    expect(NAV_ITEMS.map((item) => item.href)).toContain("/inbox");
  });

  it("on a narrow screen the bar holds three pages, and every other page stands under More", () => {
    const html = renderToStaticMarkup(createElement(NavLinks));
    const [bar, more] = html.split("<details");
    const labels = (part: string) => [...part.matchAll(/data-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels(bar)).toEqual(NAV_ITEMS.map((item) => item.label));
    expect(labels(more)).toEqual(NAV_ITEMS.filter((item) => !item.narrow).map((item) => item.label));
    expect(NAV_ITEMS.filter((item) => item.narrow).map((item) => item.label)).toEqual(["Memory", "Inbox", "Tasks"]);
    // The links that also stand under More are the ones the narrow rules take out of the bar.
    const wide = [...bar.matchAll(/class="[^"]*wide[^"]*"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(wide).toEqual(NAV_ITEMS.filter((item) => !item.narrow).map((item) => item.href));
    const css = read("app/components/shell/NavLinks.module.css");
    const [desk, narrow] = css.split("@media (max-width: 960px)");
    expect(desk).toMatch(/\.more\s*\{\s*display:\s*none/);
    expect(narrow).toMatch(/\.wide\s*\{\s*display:\s*none/);
    expect(narrow).toMatch(/\.more\s*\{\s*display:\s*block/);
  });

  it("More closes on Escape, on a press beside it and when the focus leaves it, never while it is in use", () => {
    const inside = {} as EventTarget;
    const beside = {} as EventTarget;
    const menu = (open: boolean) => ({ open, contains: (node: Node | null) => (node as unknown) === inside });
    expect(closesMenu({ type: "keydown", key: "Escape", target: beside }, menu(true))).toBe("refocus");
    expect(closesMenu({ type: "keydown", key: "Tab", target: inside }, menu(true))).toBeNull();
    for (const type of ["pointerdown", "focusin"]) {
      expect(closesMenu({ type, target: beside }, menu(true)), type).toBe("close");
      expect(closesMenu({ type, target: inside }, menu(true)), type).toBeNull();
    }
    for (const type of ["keydown", "pointerdown", "focusin"]) expect(closesMenu({ type, key: "Escape", target: beside }, menu(false)), type).toBeNull();
  });

  it("the Chats list is gone: no nav item, /conversations sends you to /inbox, thread pages stay", async () => {
    const hrefs = NAV_ITEMS.map((item) => item.href);
    expect(hrefs).not.toContain("/conversations");
    const config = (await import("../next.config")).default;
    const redirects = await config.redirects!();
    expect(redirects).toContainEqual({ source: "/conversations", destination: "/inbox", permanent: false });
    expect(existsSync(path.join(process.cwd(), "app/conversations/page.tsx"))).toBe(false);
    expect(existsSync(path.join(process.cwd(), "app/conversations/[threadId]/page.tsx"))).toBe(true);
  });

  it("every item points somewhere real", () => {
    expect(NAV_ITEMS.length).toBeGreaterThan(3);
    for (const item of NAV_ITEMS) {
      expect(item.href.startsWith("/")).toBe(true);
      expect(item.label.length).toBeGreaterThan(0);
    }
  });

  it("keeps How it works out of the top bar and in the homepage footer, next to News", () => {
    expect(NAV_ITEMS.map((item) => item.href as string)).not.toContain("/docs");
    const footer = read("app/components/shell/Footer.tsx");
    expect(footer).toContain('href="/docs"');
    expect(footer.indexOf('href="/docs"')).toBeLessThan(footer.indexOf('href="/changelog"'));
  });

  it("keeps Feedback out of the top bar and in the homepage footer, after News", () => {
    expect(NAV_ITEMS.map((item) => item.href as string)).not.toContain("/feedback");
    const footer = read("app/components/shell/Footer.tsx");
    expect(footer).toContain('<Link href="/feedback">Feedback</Link>');
    expect(footer.indexOf('href="/changelog"')).toBeLessThan(footer.indexOf('href="/feedback"'));
  });

  it("keeps one bar size at every scroll position: no shrink on scroll", () => {
    for (const file of ["app/components/shell/TopNav.tsx", "app/components/landing/TopBar.tsx"]) {
      const src = read(file);
      expect(src).not.toContain("scrollY");
      expect(src).not.toContain('addEventListener("scroll"');
      expect(src).not.toContain("topbarSmall");
    }
    for (const file of ["app/components/shell/Shell.module.css", "app/landing.module.css"]) {
      expect(read(file)).not.toContain("topbarSmall");
    }
  });
});
