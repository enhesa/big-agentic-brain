import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";
import { PICTURES } from "../showcase/readme-art.mjs";

/**
 * The README is the front door, so what it shows has to be there: the pictures are the ones
 * showcase/readme-art.mjs draws, every link leads somewhere, and the page stays short.
 */

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const FOLDER = "docs/images/readme";
const drawn = Object.entries(PICTURES as Record<string, () => string>).map(([file, draw]) => ({ file, svg: draw() }));

describe("the README's pictures", () => {
  it("are the ones the script draws", () => {
    // To draw them again after a change: node showcase/readme-art.mjs
    const stale = drawn.filter(({ file, svg }) => !existsSync(join(root, FOLDER, file)) || read(`${FOLDER}/${file}`) !== svg);
    expect(stale.map(({ file }) => file), "run: node showcase/readme-art.mjs").toEqual([]);
    const files = readdirSync(join(root, FOLDER)).filter((file) => file.endsWith(".svg"));
    expect(files.sort()).toEqual(drawn.map(({ file }) => file).sort());
  });

  it("stand alone: no script, nothing fetched, and a title", () => {
    for (const { file, svg } of drawn) {
      expect(svg, file).not.toMatch(/<script|<foreignObject|\bon[a-z]+=|<image\b/);
      const urls = [...svg.matchAll(/url\(([^)]{0,24})/g)].map((m) => m[1]);
      expect(urls.every((url) => url.startsWith("data:font/woff2;base64,") || url.startsWith("#")), file).toBe(true);
      expect(svg.replace("http://www.w3.org/2000/svg", ""), file).not.toMatch(/https?:\/\//);
      expect(svg, file).toMatch(/<title id="t">[^<]{5,}<\/title>/);
      expect(svg, file).not.toMatch(/NaN|undefined/);
    }
  });

  it("hold still for people who ask for less motion", () => {
    const moving = drawn.filter(({ svg }) => svg.includes("@keyframes"));
    expect(moving.length).toBeGreaterThan(10);
    for (const { file, svg } of moving) expect(svg, file).toContain("@media (prefers-reduced-motion:reduce)");
    for (const { file, svg } of drawn) expect(svg, file).not.toMatch(/<animate|<set\b/);
  });

  it("draw no line through a word of the hero", () => {
    for (const { file, svg } of drawn.filter((picture) => picture.file.startsWith("hero"))) {
      const lines = [...svg.matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g)].map((m) => m.slice(1).map(Number));
      const words = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="(\d+)"[^>]*text-anchor="(\w+)"[^>]*>([^<]+)</g)];
      expect(lines.length, file).toBeGreaterThan(15);
      expect(words.length, file).toBeGreaterThan(6);
      for (const [, x, y, size, anchor, word] of words) {
        // A letter of Inter is at most about 0.6 of its size wide; the box runs from the tall letters to the tails.
        const wide = word.length * 0.6 * Number(size);
        const left = Number(x) - (anchor === "middle" ? wide / 2 : 0);
        const [top, bottom] = [Number(y) - 0.76 * Number(size), Number(y) + 0.2 * Number(size)];
        for (const [x1, y1, x2, y2] of lines) {
          for (let step = 0; step <= 100; step++) {
            const [px, py] = [x1 + ((x2 - x1) * step) / 100, y1 + ((y2 - y1) * step) / 100];
            expect(px > left && px < left + wide && py > top && py < bottom, `${file}: a line runs through "${word}"`).toBe(false);
          }
        }
      }
    }
  });

  it("stay small", () => {
    for (const { file, svg } of drawn) expect(svg.length, file).toBeLessThan(45 * 1024);
  });

  it("come for day, night and phone, each one used", () => {
    const pages = ["README.md", "docs/how-it-works.md"].map(read).join("\n");
    for (const { file } of drawn) expect(pages, file).toContain(`images/readme/${file}`);
  });
});

type Theme = "light" | "dark";

/** The file a visitor gets from a <picture>, by the rules of a browser and of GitHub's themed-picture element. */
function shown(picture: string, width: number, system: Theme, forced?: Theme): string {
  for (const [, media, file] of picture.matchAll(/<source media="([^"]+)" srcset="([^"]+)">/g)) {
    const theme = media.match(/prefers-color-scheme: (light|dark)/)?.[1];
    // With a theme forced in GitHub's settings, a source of that theme matches at any width and the other theme never does.
    if (forced && theme) {
      if (theme === forced) return file;
      continue;
    }
    const min = Number(media.match(/min-width: (\d+)px/)?.[1] ?? 0);
    const max = Number(media.match(/max-width: (\d+)px/)?.[1] ?? Infinity);
    if ((!theme || theme === system) && width >= min && width <= max) return file;
  }
  return picture.match(/<img [^>]*?src="([^"]+)"/)![1];
}

describe("each <picture>", () => {
  const pictures = ["README.md", "docs/how-it-works.md"].flatMap((page) => read(page).match(/<picture>[\s\S]*?<\/picture>/g) ?? []);

  it("fits the theme and the screen, also when GitHub's theme differs from the system's", () => {
    expect(pictures.length).toBeGreaterThan(10);
    for (const picture of pictures) {
      for (const system of ["light", "dark"] as const) {
        for (const forced of [undefined, "light", "dark"] as const) {
          const say = `${system} system, ${forced ?? "no"} theme forced`;
          for (const width of [390, 1440]) expect(shown(picture, width, system, forced).endsWith("-dark.svg"), say).toBe((forced ?? system) === "dark");
          expect(shown(picture, 1440, system, forced), say).not.toContain("-phone");
        }
        if (picture.includes("-phone")) expect(shown(picture, 390, system)).toContain("-phone");
      }
    }
  });
});

/** GitHub's address of a heading: lower case, no punctuation, spaces as hyphens. */
const slug = (heading: string) =>
  heading.replace(/<[^>]+>/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** Fenced code is not part of the page's links and headings. */
const prose = (text: string) => text.replace(/^```[\s\S]*?^```$/gm, "");

function anchors(path: string): Set<string> {
  const text = prose(read(path));
  const headings = [...text.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]));
  const ids = [...text.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  return new Set([...headings, ...ids]);
}

function links(path: string): string[] {
  const text = prose(read(path)).replace(/`[^`\n]*`/g, "");
  return [...text.matchAll(/\]\(([^)\s]+)\)|\b(?:href|src|srcset)="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
}

describe("links between the written pages", () => {
  const docs = readdirSync(join(root, "docs"), { recursive: true }).map(String).filter((file) => file.endsWith(".md"));
  const pages = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "showcase/README.md", "plugins/claude-code/README.md", ...docs.map((file) => `docs/${file.replace(/\\/g, "/")}`)];

  it("lead to a file, and to a part of it that exists", () => {
    const broken: string[] = [];
    for (const page of pages) {
      for (const link of links(page)) {
        if (/^[a-z]+:/.test(link)) continue;
        const [path, part] = link.split("#");
        const target = path === "" ? page : normalize(join(dirname(page), path)).replace(/\\/g, "/");
        if (!existsSync(join(root, target))) broken.push(`${page} -> ${link}`);
        else if (part && target.endsWith(".md") && !anchors(target).has(part)) broken.push(`${page} -> ${link}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("from llms.txt lead to files of this repository", () => {
    const base = "https://raw.githubusercontent.com/enhesa/big-agentic-brain/main/";
    const targets = links("llms.txt");
    expect(targets.length).toBeGreaterThan(10);
    for (const target of targets) {
      expect(target.startsWith(base), target).toBe(true);
      expect(existsSync(join(root, target.slice(base.length))), target).toBe(true);
    }
  });
});

describe("the README", () => {
  const readme = read("README.md");

  it("keeps the addresses other pages link to", () => {
    const known = anchors("README.md");
    for (const id of [
      "quick-start", "run-your-own", "if-your-organization-already-runs-bab", "connect-your-agents", "the-claude-code-plugin",
      "how-it-works", "what-it-is", "why-bab", "how-agents-use-it", "self-healing-memory", "benefits-for-agents", "measured",
      "features", "memory", "working-together", "agent-fleets", "bab-tasks", "use-cases-by-team", "mcp-tools", "see-it",
      "how-it-compares", "message-boards-for-agents", "self-hosting", "container-image", "architecture", "security-and-privacy",
      "limits-to-know", "frequently-asked-questions", "documentation", "roadmap", "contributing-and-support", "license",
    ]) expect(known.has(id), id).toBe(true);
  });

  it("says what BAB does for you, not which database it uses", () => {
    expect(readme).not.toMatch(/sqlite|fts5/i);
    const pitch = readme.slice(0, readme.indexOf("## Quick start"));
    for (const word of ["company", "any machine", "**Plug and play.**", "**Secure.**", "**Reliable.**"]) expect(pitch).toContain(word);
  });

  it("stays short: details are one click or one page away", () => {
    const visible = prose(readme)
      .replace(/<details>[\s\S]*?<\/details>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\]\([^)]*\)/g, "]");
    const words = visible.match(/[\p{L}\p{N}][\p{L}\p{N}'.,/-]*/gu) ?? [];
    expect(words.length).toBeLessThan(1200);
  });

  it("compares like the full matrix does", () => {
    const cells = (line: string) => line.split("|").slice(1, -1).map((cell) => cell.trim());
    const words: Record<string, string> = { "✅": "**yes**", "🟡": "partly", "➖": "–", "n/a": "n/a" };
    const matrix = read("docs/comparison.md").split("\n").filter((line) => /^\| .*\| (✅|🟡|➖) \|/u.test(line)).map(cells);
    const full = new Map(matrix.map(([name, ...rest]) => [name.replace(/\*\*/g, ""), rest.map((cell) => words[cell])]));
    const longer: Record<string, string> = {
      "Zep, Graphiti": "Zep and Graphiti", "Built-in memory": "Built-in assistant memory", "`CLAUDE.md`, `AGENTS.md`": "Instruction files (`CLAUDE.md`, `AGENTS.md`)",
    };
    const [names, , ...rows] = readme.slice(readme.indexOf("| | BAB |")).split("\n\n")[0].split("\n").map(cells);
    expect(full.size).toBe(10);
    expect(names.length).toBe(9);
    names.slice(1).forEach((name, i) => expect(rows.map((row) => row[i + 1]), name).toEqual(full.get(longer[name] ?? name)));
  });

  it("names every MCP tool and describes each picture", () => {
    for (const tool of ["search", "learn", "react", "identify", "send", "inbox", "remind", "people", "files", "kv", "tasks", "feedback", "link_session"]) {
      expect(readme).toContain(`\`bab_${tool}\``);
    }
    for (const [tag] of readme.matchAll(/<img [^>]*>/g)) expect(tag, tag.slice(0, 80)).toMatch(/ alt="/);
  });
});
