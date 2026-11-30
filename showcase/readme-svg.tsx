import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import FilmSvg from "../app/components/landing/FilmSvg";
import { FILM } from "../lib/film-story.mjs";

/**
 * The showcase film as one file, docs/images/showcase.svg, for the README.
 *
 * It is the landing page's film (app/components/landing/FilmSvg.tsx) made to stand alone:
 * the page's fonts are inside the file, the page's class names are gone, and the frame has
 * the rounded corners of the other README pictures. It plays without a script, so it also
 * plays where an image may not run one.
 *
 * tests/showcase.test.tsx compares the committed file with this, and writes it when asked.
 */

export const README_FILM = "docs/images/showcase.svg";

const TITLE = "The Big Agentic Brain film";
const STORY =
  "A 45 second film with no sound. One agent untangles a problem alone. Twelve agents untangle the same problem again. " +
  "One agent's answer becomes a shared brain, and the whole swarm lights up. The brain holds memory, messages, reminders, files and tasks. " +
  "Two bars: 12% of bugs fixed without BAB, 79% with it. Then the name: Big Agentic Brain. One brain. Every agent.";

/** The same corner as the README's hero picture, which is drawn 1280 wide too. */
const CORNER = 28;

const FAMILY = {
  "var(--font-head)": "Urbanist,Inter,Segoe UI,Helvetica,Arial,sans-serif",
  "var(--font-body)": "Inter,Segoe UI,Helvetica,Arial,sans-serif",
};

function fontFace(root: string, family: string, file: string) {
  const data = readFileSync(join(root, "public", "fonts", file)).toString("base64");
  return `@font-face{font-family:${family};font-weight:100 900;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
}

export function readmeFilmSvg(root: string): string {
  const film = renderToStaticMarkup(<FilmSvg />);
  const open = film.match(/^<svg\b[^>]*>/)?.[0];
  if (!open) throw new Error("The film did not render as one <svg> element.");

  let body = film.slice(open.length, film.lastIndexOf("</svg>"));
  body = body.replace(/ class="[^"]*"/g, "");
  for (const [from, to] of Object.entries(FAMILY)) body = body.replaceAll(from, to);
  if (body.includes("var(--")) throw new Error("The film uses a page variable this file does not know.");

  const { width, height } = FILM;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t d" fill="none" stroke-linecap="round" stroke-linejoin="round">`,
    `<title id="t">${TITLE}</title>`,
    `<desc id="d">${STORY}</desc>`,
    `<style>${fontFace(root, "Urbanist", "urbanist-latin.woff2")}${fontFace(root, "Inter", "inter-latin.woff2")}</style>`,
    `<defs><clipPath id="frame"><rect width="${width}" height="${height}" rx="${CORNER}"/></clipPath></defs>`,
    `<g clip-path="url(#frame)">${body}</g>`,
    `</svg>`,
    "",
  ].join("\n");
}
