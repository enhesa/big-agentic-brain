import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { README_FILM, readmeFilmSvg } from "../showcase/readme-svg";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const built = readmeFilmSvg(root);
// To draw the file again after a change to the film: UPDATE_SHOWCASE=1 pnpm vitest run tests/showcase.test.tsx
if (process.env.UPDATE_SHOWCASE === "1") writeFileSync(join(root, README_FILM), built);

describe("the showcase film", () => {
  it("is in the README as the drawing the landing page plays", () => {
    // A different film means the story or its drawing changed: draw the file again (see above).
    // Compared without regard to line endings: a checkout may turn them into CRLF.
    expect(read(README_FILM).replace(/\r\n/g, "\n") === built).toBe(true);
  });

  it("stands alone: no script, no page styles, nothing fetched", () => {
    expect(built).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1280 720" role="img"/);
    expect(built).not.toMatch(/<script|<foreignObject|\bon[a-z]+=|\bclass=|var\(--|<image\b/);
    expect(built.match(/@font-face/g)).toHaveLength(2);
    // The only addresses in it are the SVG namespace and the fonts it carries.
    const urls = [...built.matchAll(/url\(([^)]{0,24})/g)].map((m) => m[1]);
    expect(urls.every((url) => url.startsWith("data:font/woff2;base64,") || url.startsWith("#"))).toBe(true);
    expect(built).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg")/);
  });

  it("plays on one clock and says what happens in it", () => {
    const clocks = new Set([...built.matchAll(/\bdur="([^"]+)"/g)].map((m) => m[1]));
    expect([...clocks].sort()).toEqual(["2.6s", "38s"]);
    expect(built).toMatch(/<title id="t">[^<]{10,}<\/title>/);
    expect(built).toMatch(/<desc id="d">[^<]{200,}<\/desc>/);
    for (const words of ["Every", "zero.", "swarm", "MEASURED", "12%", "79%", "Agentic"]) expect(built).toContain(words);
  });

  it("stays small", () => {
    expect(statSync(join(root, README_FILM)).size).toBeLessThan(300 * 1024);
  });

  it("is shown in the README with a text alternative", () => {
    const readme = read("README.md");
    expect(readme).toMatch(/<img src="docs\/images\/showcase\.svg"[^>]* alt="[^"]{40,}"/);
    // No caption under the film: the picture's text alternative says what it shows.
    expect(readme).not.toContain("The film: 45 seconds");
    // The video and its small copy are gone: the README shows the drawing itself.
    expect(readme).not.toMatch(/showcase\.(mp4|gif)/);
    for (const gone of ["public/showcase.mp4", "docs/images/showcase.gif"]) {
      expect(existsSync(join(root, gone)), gone).toBe(false);
    }
    // The landing page still shows the closing frame to people who ask for less motion.
    expect(statSync(join(root, "public/showcase-poster.png")).size).toBeLessThan(200 * 1024);
    expect(read("app/landing.module.css")).toContain('url("/showcase-poster.png")');
  });

  it("repeats the measured figures of the README", () => {
    const story = read("lib/film-story.mjs");
    const readme = read("README.md");
    expect(readme).toContain("fixed 12% without BAB and 79% with it");
    expect(story).toContain("share: 0.12");
    expect(story).toContain("share: 0.79");
    expect(story).toContain("Claude Sonnet 5.5");
  });

  it("draws from plain data, so the same story always gives the same file", () => {
    expect(read("lib/film-story.mjs")).not.toMatch(/Math\.random\(|Date\.now\(|performance\.now\(|document\./);
    expect(read("app/components/landing/FilmSvg.tsx")).toContain('from "@/lib/film-story.mjs"');
    expect(readmeFilmSvg(root) === built).toBe(true);
  });

  it("stays out of the container image", () => {
    const ignored = read(".dockerignore").split(/\r?\n/);
    expect(ignored).toContain("showcase");
    expect(ignored).toContain("docs/");
  });
});
