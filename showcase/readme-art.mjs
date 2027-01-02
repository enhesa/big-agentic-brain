/**
 * The README's pictures, in the style of BAB's landing page: paper, ink, the tangle and the short way through it.
 * Run `node showcase/readme-art.mjs` to write them to docs/images/readme/.
 *
 * The colours and shapes come from the landing film (lib/film-story.mjs), so the two cannot drift apart.
 * Every picture is drawn for day and for night (GitHub's light and dark themes), and some for a phone as well.
 * Each is complete without its animation, and holds still for people who ask for less motion.
 * A loop starts in its finished state (a negative delay), so nobody meets an empty picture: it rests, then plays.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COLORS, TANGLE, blobPoints } from "../lib/film-story.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const OUT = join(here, "..", "docs", "images", "readme");

const DAY = { ...COLORS, sheet: "#ffffff", edge: "#e2e3dc", line: "#b9c1cf", deep: "#006b61" };
const NIGHT = { ...COLORS, paper: "#15294d", sand: "#1b335e", sheet: "#1e3867", edge: "#2f4a7a", line: "#56709e", ink: "#fafaf7", steel: "#b8c4da", sage: "#2d6f78", deep: "#5fd6ca" };

const HEAD = "Urbanist,'Segoe UI',Helvetica,Arial,sans-serif";
const BODY = "Inter,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";
const font = (family, weight, file) => `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(join(here, "fonts", file)).toString("base64")}) format("woff2")}`;

// ---------------------------------------------------------------- shapes

const n = (v) => String(Math.round(v * 10) / 10);

/** A line through the points: straight pieces, close together. */
const through = (points, map, step = 2) => `M${points.filter((_, i) => i % step === 0 || i === points.length - 1).map(([x, y]) => map(x, y).map(n).join(" ")).join("L")}`;

/** A paper cut-out, as in the film: smooth curves through the midpoints of uneven corners. */
function blob(cx, cy, rx, ry, seed, amount = 0.07, corners = 10) {
  const pts = blobPoints(cx, cy, rx, ry, seed, 0, amount, corners);
  const mid = (a, b) => `${n((a[0] + b[0]) / 2)} ${n((a[1] + b[1]) / 2)}`;
  return `M${mid(pts[corners - 1], pts[0])}${pts.map((p, i) => `Q${n(p[0])} ${n(p[1])} ${mid(p, pts[(i + 1) % corners])}`).join("")}Z`;
}

/** The sand shape behind the landing page's graph: a rectangle whose corners are all curve. */
function egg(x, y, w, h) {
  const arc = (a, b, toX, toY) => `A${n(a * w)} ${n(b * h)} 0 0 1 ${n(x + toX * w)} ${n(y + toY * h)}`;
  return `M${n(x + 0.47 * w)} ${n(y)}${arc(0.53, 0.44, 1, 0.44)}${arc(0.56, 0.56, 0.44, 1)}${arc(0.44, 0.5, 0, 0.5)}${arc(0.47, 0.5, 0.47, 0)}Z`;
}

// ---------------------------------------------------------------- text and frame

const say = (x, y, size, fill, words, more = "") => `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}"${more && ` ${more}`}>${words}</text>`;
const plain = (x, y, size, fill, words, more = "") => say(x, y, size, fill, words, `class="i"${more && ` ${more}`}`);

/** One file: a sheet of paper with a hairline edge and two sand shapes in its corners. */
function picture(c, { w, h, title, desc, css = "", body, corners = true, inter = true }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t d" fill="none" stroke-linecap="round" stroke-linejoin="round">
<title id="t">${title}</title>
<desc id="d">${desc}</desc>
<style>${font("Urbanist", "500 800", "urbanist-readme.woff2")}${inter ? font("Inter", "400", "inter-readme.woff2") : ""}
text{font-family:${HEAD};font-weight:800}.i{font-family:${BODY};font-weight:400}.m{font-family:${MONO};font-weight:400}.b{font-weight:600}
${css}</style>
<clipPath id="sheet"><rect width="${w}" height="${h}" rx="28"/></clipPath>
<g clip-path="url(#sheet)"><rect width="${w}" height="${h}" fill="${c.paper}"/>${corners ? `<path d="${blob(110, 30, 250, 170, 5, 0.14, 8)}${blob(w - 150, h - 20, 330, 220, 3, 0.12, 9)}" fill="${c.sand}" fill-opacity=".6"/>` : ""}</g>
<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="27" stroke="${c.edge}" stroke-width="2"/>
${body}
</svg>
`;
}

const still = (names) => `@media (prefers-reduced-motion:reduce){${names}{animation:none}}`;
/** A moment of a loop, as the percentage that @keyframes wants. */
const moment = (loop) => (seconds) => `${Math.round((seconds / loop) * 1000) / 10}%`;

// ---------------------------------------------------------------- hero

/**
 * The landing page's graph: agents and what they share, in the outline of a brain.
 * Each dot: place, radius, colour and, for most, a word with the side it stands on. No line may run through a word.
 */
const NODES = [
  [150, 74, 11, "ink", "memory", "above"], [216, 58, 6, "amber"], [286, 66, 8, "coral", "flag", "above"], [346, 96, 6, "teal", "agent", "right"], [384, 148, 7, "amber"], [372, 204, 6, "ink", "repo", "right"],
  [318, 240, 7, "amber"], [252, 258, 9, "teal", "colleague", "below"], [186, 268, 6, "teal", "search", "above"], [150, 300, 6, "ink"], [142, 340, 7, "coral", "vote", "below"], [84, 286, 8, "ink", "team", "below"],
  [62, 222, 6, "coral"], [78, 142, 7, "teal", "agent", "above", -1.1], [160, 140, 12, "ink", "message", "below", -1.6], [232, 118, 13, "teal", "you", "above"], [300, 152, 9, "amber", "reminder", "below", 1.6], [238, 196, 6, "teal", "agent", "below"],
];
/** Where the word of a dot stands: its side, and a shift sideways in letter sizes. */
const beside = (x, y, r, size, side, shift = 0) => ({
  above: [x + shift * size, y - r - 9, "middle"],
  below: [x + shift * size, y + r + size + 1, "middle"],
  right: [x + r + 9, y + size * 0.35, "start"],
})[side];
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9], [9, 10], [9, 11], [11, 12], [12, 13], [13, 0], [13, 14], [14, 15], [15, 16], [16, 4], [14, 17], [17, 16], [8, 11]];
/** Which edges carry a moving dot: edge, colour, seconds for one trip, seconds it has been under way. */
const TRIPS = [[2, "teal", 4.6, 0], [6, "amber", 5.4, 2], [11, "teal", 4, 2.6], [14, "amber", 5, 0.8], [18, "teal", 4.8, 3.6]];
/** The order in which dots light up, spread out so the eye wanders. */
const SPOTLIGHT = [15, 7, 0, 11, 16, 2, 14, 4, 12];

function hero(c, phone) {
  const s = phone ? 1.08 : 1.18;
  const [w, h] = phone ? [640, 800] : [1280, 560];
  const [mx, my] = phone ? [324, 572] : [980, 280];
  const at = ([x, y]) => [mx + (x - 223) * s, my + (y - 205) * s];
  const size = phone ? 22 : 21;
  const named = phone ? new Set([0, 2, 5, 7, 11, 14, 15]) : new Set(NODES.keys());
  const edge = ([a, b]) => `M${at(NODES[a]).map(n).join(" ")}L${at(NODES[b]).map(n).join(" ")}`;
  const dots = NODES.map((node, i) => {
    const [x, y] = at(node);
    const [lx, ly, anchor] = node[4] && named.has(i) ? beside(x, y, node[2] * s, size, node[5], node[6]) : [];
    const label = anchor ? plain(lx, ly, size, c.ink, node[4], `text-anchor="${anchor}" fill-opacity=".8"`) : "";
    return `<circle cx="${n(x)}" cy="${n(y)}" r="${n(node[2] * s)}" fill="${c[node[3]]}"/>${label}`;
  });
  const trips = TRIPS.map(([e, color, seconds, ahead]) => `<path class="go" pathLength="100" style="animation-duration:${seconds}s;animation-delay:-${ahead}s" d="${edge(EDGES[e])}" stroke="${c[color]}" stroke-width="8"/>`);
  const glows = SPOTLIGHT.map((k, i) => `<circle class="glow" style="animation-delay:${i * 2}s" cx="${n(at(NODES[k])[0])}" cy="${n(at(NODES[k])[1])}" r="${n((NODES[k][2] + 9) * s)}" fill="${c[NODES[k][3]]}"/>`);
  const graph = `<path d="${phone ? egg(70, 366, 508, 410) : egg(726, 34, 512, 490)}" fill="${c.sand}"/>
<path d="${EDGES.map(edge).join("")}" stroke="${c.steel}" stroke-opacity=".34" stroke-width="1.6"/>
${trips.join("")}${glows.join("")}
${dots.join("\n")}`;
  const k = (phone ? 100 : 112) / 118;
  const [x, y, top] = phone ? [44, 186, 70] : [88, 252, 116];
  const swoosh = `<path class="draw" pathLength="1" transform="translate(${n(x + 230 * k)} ${n(y + 5 * k)}) scale(${n(1.4 * k)} ${n(1.6 * k)})" d="M4 13.5c32-7 71-9.5 118-7 25 1.3 47 3.6 74 7.5" stroke="${c.teal}" stroke-width="7"/>`;
  const words = `${say(x, top, 32, c.ink, "BAB")}<circle cx="${x + 69}" cy="${top - 4}" r="5" fill="${c.teal}"/><path d="M${x + 92} ${top - 28}v36" stroke="${c.line}" stroke-width="2"/>${say(x + 112, top - 1, 26, c.ink, "Big Agentic Brain", 'class="b"')}
${say(x - 4, y, n(118 * k), c.ink, "One brain.", `letter-spacing="${n(-3.5 * k)}"`)}${swoosh}
${say(x - 4, y + 118 * k, n(118 * k), c.ink, "Every agent.", `letter-spacing="${n(-3.5 * k)}"`)}
${plain(x, y + (phone ? 160 : 190), phone ? 28 : 32, c.steel, "Shared memory for distributed AI agents.")}`;
  const css = `.go{stroke-dasharray:0 200;animation:go 5s linear infinite}.glow{opacity:0;animation:glow 18s ease-in-out infinite both}.draw{stroke-dasharray:1 2;animation:draw 18s ease-out infinite both}
@keyframes go{0%{stroke-dashoffset:0;opacity:.2}50%{opacity:1}to{stroke-dashoffset:-100;opacity:.2}}@keyframes glow{0%,11%,to{opacity:0}4%,7%{opacity:.2}}@keyframes draw{0%,90%{stroke-dashoffset:0;opacity:1}93%{stroke-dashoffset:0;opacity:0}93.1%{stroke-dashoffset:1;opacity:0}94%{stroke-dashoffset:1;opacity:1}to{stroke-dashoffset:0;opacity:1}}
@media (prefers-reduced-motion:reduce){.go{display:none}.glow,.draw{animation:none}}`;
  return picture(c, {
    w, h, css, corners: false, body: `${graph}\n${words}`,
    title: "Big Agentic Brain. One brain. Every agent.",
    desc: "The words One brain. Every agent. Shared memory for distributed AI agents. Next to them, coloured dots joined by thin lines draw the outline of a brain: agents, colleagues, memories, messages and reminders. Small dots travel along the lines.",
  });
}

// ---------------------------------------------------------------- one memory for a whole company

/** Where the agents run: a name, then the middle and the number of agents on a wide picture and on a phone. The name stands below, unless a line runs there. */
const PLACES = [
  ["Engineering", [206, 336, 130], [166, 398, 92, "above"]],
  ["Build servers", [440, 236, 36], [478, 382, 42, "above"]],
  ["Support", [420, 478, 46], [126, 664, 44]],
  ["Sales", [846, 214, 32], [214, 880, 32]],
  ["Night jobs", [862, 474, 44], [436, 894, 42]],
  ["Cloud agents", [1074, 336, 122], [506, 650, 78]],
];
/** Who finds something first: the place and the seed. */
const FINDER = [2, 31];
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** A group of agents, packed like the seeds of a sunflower. */
const seeds = (cx, cy, count, gap) => Array.from({ length: count }, (_, i) => [cx + Math.cos(i * GOLDEN) * gap * Math.sqrt(i + 0.5), cy + Math.sin(i * GOLDEN) * gap * Math.sqrt(i + 0.5)]);
/** Many dots as one path: a stroke with round ends and next to no length. */
const specks = (points) => points.map(([x, y]) => `M${n(x)} ${n(y)}h.1`).join("");

function company(c, phone) {
  const [w, h] = phone ? [640, 1010] : [1280, 600];
  const [hx, hy, size] = phone ? [322, 592, 66] : [640, 348, 78];
  const gap = phone ? 9 : 9.2;
  const places = PLACES.map(([name, wide, narrow]) => {
    const [cx, cy, count, side] = phone ? narrow : wide;
    const agents = seeds(cx, cy, count, gap);
    const near = [...agents].sort((a, b) => Math.hypot(a[0] - hx, a[1] - hy) - Math.hypot(b[0] - hx, b[1] - hy));
    const part = Math.ceil(count / 4);
    const r = gap * Math.sqrt(count);
    return { name, cx, cy, r, nameY: side === "above" ? cy - r - 32 : cy + r + 36, agents, waves: [0, 1, 2, 3].map((k) => near.slice(k * part, (k + 1) * part)) };
  });
  const rays = places.map(({ cx, cy, r }) => {
    const a = Math.atan2(cy - hy, cx - hx);
    const far = Math.hypot(cx - hx, cy - hy) - r - 14;
    return `M${n(hx + Math.cos(a) * (size + 16))} ${n(hy + Math.sin(a) * (size + 16))}L${n(hx + Math.cos(a) * far)} ${n(hy + Math.sin(a) * far)}`;
  });
  const first = places[FINDER[0]].agents[FINDER[1]];
  const ground = places.map(({ cx, cy, r }, i) => blob(cx, cy, r + 26, r + 23, 31 + i * 7, 0.09, 9)).join("");
  const late = (k) => `style="animation-delay:${n(k * 0.2 - 7)}s"`;
  const words = phone
    ? `${say(42, 88, 43, c.ink, "One memory for", 'letter-spacing="-.8"')}${say(42, 138, 43, c.ink, "the whole company.", 'letter-spacing="-.8"')}${plain(44, 186, 24, c.steel, "Each dot is an agent. What one of them")}${plain(44, 220, 24, c.steel, "saves, all of them can find.")}`
    : `${say(62, 92, 46, c.ink, "One memory for the whole company.", 'letter-spacing="-.9"')}${plain(64, 134, 25, c.steel, "Each dot is an agent. What one of them saves, all of them can find.")}`;
  const waves = places.flatMap((place, i) => place.waves.map((wave, k) => ({ id: `p${i}${k}`, k, wave })));
  const body = `<defs>${waves.map(({ id, wave }) => `<path id="${id}" d="${specks(wave)}"/>`).join("")}</defs>
<path d="${ground}" fill="${c.sand}"/>
<g stroke="${c.ink}" stroke-width="9.6">${waves.map(({ id }) => `<use href="#${id}"/>`).join("")}</g>
${rays.map((d, i) => `<path d="${d}" stroke="${c.line}" stroke-width="2"/><path class="ray" pathLength="1" d="${d}" stroke="${c.teal}" stroke-width="3.5"/>`).join("")}
<g stroke="${c.teal}" stroke-width="10">${waves.map(({ id, k }) => `<use class="lit" ${late(k)} href="#${id}"/>`).join("")}</g>
<circle class="first" cx="${n(first[0])}" cy="${n(first[1])}" r="9" fill="${c.coral}" stroke="${c.paper}" stroke-width="3"/>
<path class="in" pathLength="1" d="M${first.map(n).join(" ")}L${hx} ${hy}" stroke="${c.coral}" stroke-width="13"/>
<path class="hub" d="${blob(hx, hy, size, size, 11)}" fill="${c.teal}"/>
${[0.94, 0.72, 0.44].map((long, i) => `<path class="note n${i}" pathLength="1" d="M${n(hx - size * 0.47)} ${n(hy + size * 0.28 * (i - 1))}h${n(long * size)}" stroke="#fafaf7" stroke-width="${n(size * 0.1)}"/>`).join("")}
${places.map(({ name, cx, nameY }) => plain(cx, nameY, 23, c.ink, name, 'text-anchor="middle"')).join("")}
${words}`;
  // A loop of 16 seconds: found at 1.2, saved by 3.3, known everywhere by 5, then a rest to look at it.
  const at = moment(16);
  const css = `.ray,.lit,.first,.in,.hub,.note{animation:16s ease-in-out -7s infinite both}.ray,.note{stroke-dasharray:1 2}.in{stroke-dasharray:0 2;opacity:0}
.first{transform-origin:${n(first[0])}px ${n(first[1])}px;animation-name:first}.in{animation-name:in}.hub{transform-origin:${hx}px ${hy}px;animation-name:hub}.note{animation-name:note}.n1{animation-delay:-6.8s}.n2{animation-delay:-6.6s}.ray{animation-name:ray}.lit{animation-name:lit}
@keyframes first{0%,${at(0.7)}{transform:scale(0)}${at(1)}{transform:scale(1.5)}${at(1.3)},${at(15.2)}{transform:none}${at(15.7)},to{transform:scale(0)}}
@keyframes in{0%,${at(1.5)}{stroke-dashoffset:0;opacity:0}${at(1.55)}{stroke-dashoffset:0;opacity:1}${at(2.4)}{stroke-dashoffset:-1;opacity:1}${at(2.45)},to{stroke-dashoffset:-1;opacity:0}}
@keyframes hub{0%,${at(2.4)},${at(3.4)},to{transform:none}${at(2.8)}{transform:scale(1.08)}}
@keyframes note{0%,${at(2.5)}{stroke-dashoffset:1;opacity:0}${at(2.52)}{stroke-dashoffset:1;opacity:1}${at(3.1)},${at(15.2)}{stroke-dashoffset:0;opacity:1}${at(15.7)},to{stroke-dashoffset:0;opacity:0}}
@keyframes ray{0%,${at(3.4)}{stroke-dashoffset:1;opacity:0}${at(3.42)}{stroke-dashoffset:1;opacity:1}${at(4.1)},${at(15.2)}{stroke-dashoffset:0;opacity:1}${at(15.7)},to{stroke-dashoffset:0;opacity:0}}
@keyframes lit{0%,${at(4)}{opacity:0}${at(4.4)},${at(15)}{opacity:1}${at(15.5)},to{opacity:0}}
${still(".ray,.lit,.first,.in,.hub,.note")}`;
  return picture(c, {
    w, h, css, body, corners: false,
    title: "One memory for the whole company",
    desc: "Six groups of dots stand around one shared memory: engineering, build servers, support, sales, night jobs and cloud agents. Each dot is an agent. One agent in support saves what it learned. After that, every agent in every group can find it.",
  });
}

// ---------------------------------------------------------------- how it works

const STEPS = [["One agent", "learns"], ["BAB", "keeps it"], ["Every agent", "can use it"]];
const STORY = ["Monday: 40 tries.", "One short note.", "Tuesday: one search each."];

function howItWorks(c, phone) {
  const [w, h] = phone ? [640, 930] : [1280, 456];
  const hub = phone ? [456, 462] : [640, 196];
  const from = phone ? [456, 50] : [92, 196];
  // On a phone the same tangle runs downwards.
  const way = through(TANGLE, phone ? (px, py) => [from[0] - py * 320, from[1] + px * 300] : (px, py) => [from[0] + px * 424, from[1] + py * 330]);
  const end = phone ? [456, 350] : [516, 196];
  const size = phone ? 80 : 92;
  const swarm = phone
    ? [[333, 620], [314, 782], [374, 884], [465, 722], [563, 837], [591, 696], [597, 589]]
    : [[826, 50], [948, 56], [1138, 66], [1010, 138], [1196, 186], [962, 230], [1130, 288], [930, 312], [806, 314]];
  const rays = swarm.map(([px, py]) => {
    const a = Math.atan2(py - hub[1], px - hub[0]);
    return `M${n(hub[0] + Math.cos(a) * (size + 20))} ${n(hub[1] + Math.sin(a) * (size + 20))}L${px} ${py}`;
  });
  const captions = phone
    ? [150, 440, 720].map((y, i) => `${say(44, y, 30, c.deep, `0${i + 1}`)}${STEPS[i].map((words, k) => say(44, y + 44 + k * 38, 35, c.ink, words, 'letter-spacing="-.4"')).join("")}${plain(44, y + 120, 23, c.steel, STORY[i])}`)
    : [92, 540, 818].map((x, i) => `${say(x, 388, 28, c.deep, `0${i + 1}`)}${say(x + 46, 388, 30, c.ink, STEPS[i].join(" "))}${plain(x + 46, 422, 23, c.steel, STORY[i])}`);
  const late = (i) => `style="animation-delay:${n(i * 0.14 - 10)}s"`;
  const body = `<path class="way" pathLength="1" d="${way}" stroke="${c.ink}" stroke-width="5"/>
<path class="dot" pathLength="1" d="${way}" stroke="${c.coral}" stroke-width="28"/>
<circle class="end" cx="${end[0]}" cy="${end[1]}" r="14" fill="${c.coral}"/>
<path class="hub" d="${blob(hub[0], hub[1], size, size, 11)}" fill="${c.teal}"/>
${[86, 66, 40].map((length, i) => `<path class="note n${i}" pathLength="1" d="M${hub[0] - 43} ${hub[1] - 26 + i * 26}h${length}" stroke="#fafaf7" stroke-width="9"/>`).join("")}
${rays.map((d, i) => `<path class="ray" pathLength="1" ${late(i)} d="${d}" stroke="${c.teal}" stroke-width="3.5"/>`).join("")}
${swarm.map(([px, py], i) => `<circle cx="${px}" cy="${py}" r="14" fill="${c.ink}"/><circle class="lit" ${late(i)} cx="${px}" cy="${py}" r="14.5" fill="${c.amber}"/>`).join("")}
${captions.join("")}`;
  // A loop of 20 seconds: the long way for 4.8, the note by 6, the short way for everybody by 7.7, then a rest to look at it.
  const at = moment(20);
  const css = `.way,.dot,.end,.hub,.note,.ray,.lit{animation:20s ease-in-out -10s infinite both}.way,.note,.ray{stroke-dasharray:1 2}.dot{stroke-dasharray:0 2;opacity:0}.hub{transform-origin:${hub[0]}px ${hub[1]}px;animation-name:hub}
.way{animation-name:way}.dot{animation-name:dot}.end{animation-name:end}.note{animation-name:note}.n1{animation-delay:-9.75s}.n2{animation-delay:-9.5s}.ray{animation-name:ray}.lit{animation-name:lit}
@keyframes way{0%,${at(0.4)}{stroke-dashoffset:1;opacity:1}${at(4.8)},${at(19)}{stroke-dashoffset:0;opacity:1}${at(19.8)}{stroke-dashoffset:0;opacity:0}to{stroke-dashoffset:1;opacity:0}}
@keyframes dot{0%{stroke-dashoffset:0;opacity:0}${at(0.3)},${at(0.4)}{stroke-dashoffset:0;opacity:1}${at(4.8)}{stroke-dashoffset:-1;opacity:1}${at(4.82)},to{stroke-dashoffset:-1;opacity:0}}
@keyframes end{0%,${at(4.78)}{opacity:0}${at(4.8)},${at(19)}{opacity:1}${at(19.8)},to{opacity:0}}
@keyframes hub{0%,${at(4.8)},${at(6.2)},to{transform:none}${at(5.4)}{transform:scale(1.07)}}
@keyframes note{0%,${at(5.2)}{stroke-dashoffset:1;opacity:0}${at(5.22)}{opacity:1;stroke-dashoffset:1}${at(6)},${at(19)}{stroke-dashoffset:0;opacity:1}${at(19.8)},to{stroke-dashoffset:0;opacity:0}}
@keyframes ray{0%,${at(6.7)}{stroke-dashoffset:1;opacity:0}${at(6.72)}{stroke-dashoffset:1;opacity:1}${at(7.4)},${at(19)}{stroke-dashoffset:0;opacity:1}${at(19.8)},to{stroke-dashoffset:0;opacity:0}}
@keyframes lit{0%,${at(7.3)}{opacity:0}${at(7.7)},${at(19)}{opacity:1}${at(19.8)},to{opacity:0}}
${still(".way,.dot,.end,.hub,.note,.ray,.lit")}`;
  return picture(c, {
    w, h, css, body,
    title: "How BAB works",
    desc: "1. One agent learns. Monday, 40 tries: a coral dot finds its way through a long tangle. 2. BAB keeps it: what the agent learned becomes one short note in the shared brain. 3. Every agent can use it. Tuesday, one search each: every other agent reaches the same answer by a short, straight line.",
  });
}

// ---------------------------------------------------------------- the demo, asked from a terminal

/** What Claude Code answered with only the public demo connected, recorded on 2 January 2027 and shortened. */
const TALK = {
  wide: { ask: ["Search BAB: why does the checkout test fail at midnight?"], call: ['bab_search "checkout test fails at midnight"'], why: ["The test builds \u201ctomorrow\u201d in local time while the server uses UTC,", "so between 23:00 and 01:00 UTC the two dates differ by a day."], fix: ["Fix: build the fixture\u2019s delivery date in UTC, or set TEST_NOW."], source: ["Source: Ana Ribeiro\u2019s learning, 12 days old, confirmed by 3."] },
  phone: { ask: ["Search BAB: why does the", "checkout test fail at midnight?"], call: ["bab_search", '"checkout test fails at midnight"'], why: ["The test builds \u201ctomorrow\u201d in", "local time while the server uses", "UTC, so between 23:00 and 01:00", "UTC the two dates differ by a day."], fix: ["Fix: build the fixture\u2019s delivery", "date in UTC, or set TEST_NOW."], source: ["Source: Ana Ribeiro\u2019s learning,", "12 days old, confirmed by 3."] },
};

function demo(c, phone) {
  const talk = phone ? TALK.phone : TALK.wide;
  const w = phone ? 640 : 1280;
  const [left, size, cell, row] = phone ? [92, 24, 14.4, 38] : [144, 24, 14.4, 40];
  const frame = phone ? [24, 24, 592] : [56, 44, 1168];
  // textLength pins every letter to the same cell, whichever fixed-width font the reader has.
  const code = (x, y, fill, words, letters = [...words].length) => `<text class="m" x="${x}" y="${y}" font-size="${size}" fill="${fill}" textLength="${n(letters * cell)}">${words}</text>`;
  let y = phone ? 84 : 106;
  const block = (lines, fill, name, gap) => {
    const out = lines.map((words, i) => code(left, y + i * row, fill, words.replace(/^Fix:/, '<tspan font-weight="700">Fix:</tspan>'), [...words].length)).join("");
    const top = y;
    y += lines.length * row + gap;
    return { top, svg: `<g class="in ${name}">${out}</g>` };
  };
  const gap = phone ? 22 : 24;
  const ask = talk.ask.map((words, i) => {
    const wide = [...words].length * cell + 4;
    const svg = `<clipPath id="k${i}"><rect class="type t${i}" x="${left}" y="${y + i * row - 30}" width="${n(wide)}" height="42" style="transform-origin:${left}px 0;animation-timing-function:steps(${[...words].length})"/></clipPath><g clip-path="url(#k${i})">${code(left, y + i * row, c.ink, words)}</g>`;
    return svg;
  }).join("");
  const mark = `<text class="m" x="${left - 32}" y="${y}" font-size="${size}" font-weight="700" fill="${c.deep}">&gt;</text>`;
  y += talk.ask.length * row + gap;
  const call = block(talk.call, c.steel, "call", gap);
  const why = block(talk.why, c.ink, "why", gap - 6);
  const fix = block(talk.fix, c.ink, "fix", gap);
  const source = block(talk.source, c.steel, "source", 0);
  const spot = (top, color, name) => `<circle class="in ${name}" cx="${left - 25}" cy="${top - 8}" r="7" fill="${color}"/>`;
  const under = phone ? [left, fix.top + row + 10, 11 * cell] : [left + 5 * cell, fix.top + 11, 40 * cell];
  const bottom = y - row + (phone ? 40 : 44);
  const h = bottom + (phone ? 76 : 84);
  const swoosh = `<path class="in draw" pathLength="1" d="M${n(under[0])} ${n(under[1] + 3)}q${n(under[2] * 0.45)}-7 ${n(under[2])} 1" stroke="${c.teal}" stroke-width="4"/>`;
  const body = `<rect x="${frame[0]}" y="${frame[1]}" width="${frame[2]}" height="${bottom - frame[1]}" rx="26" fill="${c.sheet}" stroke="${c.edge}" stroke-width="2"/>
${mark}${ask}
${spot(call.top, c.teal, "call")}${call.svg}
${why.svg}
${swoosh}${fix.svg}
${spot(source.top, c.amber, "source")}${source.svg}
${plain(w / 2, h - (phone ? 30 : 34), phone ? 21 : 22, c.steel, phone ? "Claude Code on the public demo. Shortened." : "Claude Code, connected to the public demo. A recorded answer, shortened.", 'text-anchor="middle"')}`;
  // A loop of 32 seconds: typed in 2.5, searched at 3, answered by 7. It starts answered and stays so for 23 seconds: time to read it.
  const at = moment(32);
  const appear = (name, from) => `.${name}{animation-name:${name}}@keyframes ${name}{0%,${at(from)}{opacity:0;transform:translateY(8px)}${at(from + 0.5)},${at(31)}{opacity:1;transform:none}${at(31.5)},to{opacity:0;transform:none}}`;
  const typed = (name, from, to) => `.${name}{animation-name:${name}}@keyframes ${name}{0%,${at(from)}{transform:scaleX(0)}${at(to)},to{transform:none}}`;
  const css = `.type{animation:32s -8s infinite both}.in{animation:32s ease-out -8s infinite both}.draw{stroke-dasharray:1 2}
${talk.ask.length > 1 ? typed("t0", 0.4, 1.4) + typed("t1", 1.4, 2.7) : typed("t0", 0.4, 2.5)}
${appear("call", 3)}${appear("why", 4.3)}${appear("fix", 5.4)}${appear("source", 6.5)}
.draw{animation-name:draw}@keyframes draw{0%,${at(6.1)}{stroke-dashoffset:1;opacity:0}${at(6.12)}{stroke-dashoffset:1;opacity:1}${at(7)},${at(31)}{stroke-dashoffset:0;opacity:1}${at(31.5)},to{stroke-dashoffset:0;opacity:0}}
${still(".type,.in")}`;
  return picture(c, {
    w, h, css, body,
    title: "Asking the public demo from Claude Code",
    desc: "Question: why does the checkout test fail at midnight? Claude Code calls bab_search once and answers: the test builds tomorrow in local time while the server uses UTC, so between 23:00 and 01:00 UTC the two dates differ by a day. Fix: build the fixture's delivery date in UTC, or set TEST_NOW. Source: a colleague's learning, 12 days old, confirmed by 3.",
  });
}

// ---------------------------------------------------------------- results

const RUNS = [["without BAB", 12, "steel"], ["with BAB", 79, "teal"], ["told to search first", 100, "teal"]];

function results(c, phone) {
  const [w, h] = phone ? [640, 820] : [1280, 520];
  const [x0, step, wide, base, full] = phone ? [52, 186, 164, 760, 330] : [684, 184, 146, 424, 300];
  const size = phone ? 52 : 62;
  const bars = RUNS.map(([label, share, color], i) => {
    const [x, tall] = [x0 + i * step, (share / 100) * full];
    const middle = x + wide / 2;
    const bar = `d="M${x} ${base}v${n(14 - tall)}q0-14 14-14h${wide - 28}q14 0 14 14v${n(tall - 14)}z" fill="${c[color]}"`;
    return `<path ${bar} fill-opacity=".3"/><path class="bar" style="animation-delay:${n(i * 0.3 - 3)}s" ${bar}/>
${say(middle, base - tall - 18, phone ? 58 : 64, c.ink, `${share}%`, 'text-anchor="middle" letter-spacing="-1"')}${plain(middle, base + 38, phone ? 21 : 23, c.steel, label, 'text-anchor="middle"')}`;
  });
  const [x, y] = phone ? [44, 74] : [92, 156];
  const words = `${say(x, y, 20, c.deep, "MEASURED", 'letter-spacing="3.2"')}
${["Bugs that need", "team knowledge,", "fixed."].map((line, i) => say(x - 2, y + 66 + i * (size + 6), size, c.ink, line, 'letter-spacing="-1"')).join("")}
${["Claude Sonnet 5.5, 24 runs per bar.", "Hidden tests graded every run."].map((line, i) => plain(x, y + (phone ? 232 : 258) + i * 33, phone ? 24 : 23, c.steel, line)).join("")}`;
  // Full bars for 15 seconds, then they grow once more.
  const at = moment(18);
  const css = `.bar{transform-box:fill-box;transform-origin:50% 100%;animation:grow 18s cubic-bezier(.2,.7,.2,1) infinite both}@keyframes grow{0%{transform:scaleY(0)}${at(1.6)},${at(17.5)}{transform:none}to{transform:scaleY(0)}}
${still(".bar")}`;
  return picture(c, {
    w, h, css, body: `${words}\n<path d="M${x0 - 24} ${base}h${step * 2 + wide + 48}" stroke="${c.ink}" stroke-width="3"/>\n${bars.join("\n")}`,
    title: "Bugs that need team knowledge, fixed",
    desc: "Share of bugs fixed by Claude Sonnet 5.5 when the fix needs a fact only a colleague knows, 24 runs per bar. Without BAB 12%. With BAB 79%. With BAB and told to search first 100%.",
  });
}

// ---------------------------------------------------------------- what runs where

const CLIENTS = [["Claude Code", "ink"], ["Cursor", "teal"], ["Codex", "amber"], ["Gemini CLI", "coral"], ["your scripts", "ink"]];

function architecture(c, phone) {
  const [w, h] = phone ? [640, 900] : [1280, 470];
  const [cx, cy] = phone ? [320, 446] : [640, 235];
  const spots = phone ? [[92, 84], [208, 172], [326, 84], [444, 172], [556, 84]] : [[300, 72], [212, 154], [308, 236], [204, 318], [300, 398]];
  const sheet = [380, 300];
  const [sx, sy] = [cx - sheet[0] / 2, cy - sheet[1] / 2];
  const lines = spots.map(([x, y], i) => (phone ? `M${x} ${y}L${cx - 120 + i * 60} ${sy + 20}` : `M${x} ${y}L${sx + 20} ${cy - 84 + i * 42}`));
  const team = phone ? [320, 764] : [1010, cy];
  const view = phone ? `M${cx} ${sy + sheet[1] - 20}L${team[0]} ${team[1]}` : `M${sx + sheet[0] - 20} ${cy}L${team[0]} ${cy}`;
  const named = spots.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === 0 ? 17 : 14}" fill="${c[CLIENTS[i][1]]}"/>${phone ? plain(x, y - 28, 24, c.ink, CLIENTS[i][0], 'text-anchor="middle"') : plain(x - 30, y + 8, 25, c.ink, CLIENTS[i][0], 'text-anchor="end"')}`);
  const mark = `<g transform="translate(${sx + 74} ${sy + 84})"><path d="M0-27L-27 21H27Z" stroke="${c.teal}" stroke-width="9"/><circle cy="-27" r="13" fill="${c.teal}"/><circle cx="-27" cy="21" r="13" fill="${c.teal}"/><circle cx="27" cy="21" r="13" fill="${c.teal}"/></g>`;
  const disk = `<g transform="translate(${sx + 74} ${sy + 222})"><path d="M-27-18v36c0 7 12 12 27 12s27-5 27-12v-36" fill="${c.sand}" stroke="${c.ink}" stroke-width="3.5"/><path d="M-27 0c0 7 12 12 27 12s27-5 27-12" stroke="${c.ink}" stroke-width="3.5"/><ellipse cy="-18" rx="27" ry="12" fill="${c.sand}" stroke="${c.ink}" stroke-width="3.5"/></g>`;
  const box = `<rect x="${sx}" y="${sy}" width="${sheet[0]}" height="${sheet[1]}" rx="26" fill="${c.sheet}" stroke="${c.edge}" stroke-width="2"/>
${mark}${say(sx + 136, sy + 82, 44, c.ink, "BAB")}${plain(sx + 136, sy + 116, 24, c.steel, "one container")}
<path d="M${sx + 34} ${sy + 158}h${sheet[0] - 68}" stroke="${c.edge}" stroke-width="2"/>
${disk}${say(sx + 136, sy + 218, 30, c.ink, "your data", 'letter-spacing="-.5"')}${plain(sx + 136, sy + 250, 24, c.steel, "on your own disk")}`;
  const people = `<circle cx="${team[0]}" cy="${team[1]}" r="17" fill="${c.teal}"/>${phone ? `${say(team[0], team[1] + 58, 30, c.ink, "your team", 'text-anchor="middle"')}${plain(team[0], team[1] + 92, 24, c.steel, "in a browser", 'text-anchor="middle"')}` : `${say(team[0] + 36, team[1] - 2, 30, c.ink, "your team")}${plain(team[0] + 36, team[1] + 30, 24, c.steel, "in a browser")}`}`;
  const trip = (d, color, seconds, ahead) => `<path class="go" pathLength="100" style="animation-duration:${seconds}s;animation-delay:-${ahead}s" d="${d}" stroke="${c[color]}" stroke-width="10"/>`;
  const body = `<path d="${lines.join("")}${view}" stroke="${c.steel}" stroke-opacity=".45" stroke-width="2"/>
${trip(lines[0], "teal", 3.6, 0)}${trip(lines[2], "amber", 4.2, 1.5)}${trip(lines[3], "teal", 3.9, 2.4)}${trip(view, "amber", 3.4, 1)}
${named.join("")}
${box}
${people}`;
  const css = `.go{stroke-dasharray:0 200;animation:go 4s linear infinite}@keyframes go{0%{stroke-dashoffset:0;opacity:.2}50%{opacity:1}to{stroke-dashoffset:-100;opacity:.2}}
@media (prefers-reduced-motion:reduce){.go{display:none}}`;
  return picture(c, {
    w, h, css, body,
    title: "What runs where",
    desc: "Claude Code, Cursor, Codex, Gemini CLI and your scripts connect to BAB: one container, with your data on your own disk. Your team looks in with a browser.",
  });
}

// ---------------------------------------------------------------- what BAB holds: the film's small machines

/** One small drawing, 150 by 124, that plays for a moment and then rests. */
function glyph(title, turn, css, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-75 -62 150 124" role="img" aria-labelledby="t" fill="none" stroke-linecap="round" stroke-linejoin="round">
<title id="t">${title}</title>
<style>.a{animation:8s ease-in-out ${n(-7 + turn * 0.55)}s infinite both}
${css}
@media (prefers-reduced-motion:reduce){.a{animation:none}.once{display:none}}</style>
${body}
</svg>
`;
}
const write = (i, from) => `.w${i}{animation-name:w${i}}@keyframes w${i}{0%,${from}%{stroke-dashoffset:1;opacity:0}${from + 0.1}%{stroke-dashoffset:1;opacity:1}${from + 7}%,95%{stroke-dashoffset:0;opacity:1}99%,to{stroke-dashoffset:0;opacity:0}}`;
const lines = (x, y, gap, lengths, color, width) => lengths.map((length, i) => `<path class="a w${i}" pathLength="1" stroke-dasharray="1 2" d="M${x} ${y + i * gap}h${length}" stroke="${color}" stroke-width="${width}"/>`).join("");
const WRITE = [0, 1, 2].map((i) => write(i, 6 + i * 5)).join("");

const GLYPHS = {
  memories: (c) => glyph("Memories", 0, WRITE, `<path d="${blob(0, 0, 50, 46, 21, 0.08, 9)}" fill="${c.teal}"/>${lines(-22, -14, 14, [44, 34, 22], "#fafaf7", 5)}`),
  messages: (c) => {
    const [there, back] = ["M-40 6C-20-52 20-52 40 6", "M40 6C20 50-20 50-40 6"];
    const path = (d, color, name) => `<path class="a ${name}" pathLength="1" stroke-dasharray="1 2" d="${d}" stroke="${color}" stroke-width="3.5"/>`;
    const ride = (d, color, name) => `<path class="a once ${name}" pathLength="1" stroke-dasharray="0 2" d="${d}" stroke="${color}" stroke-width="12"/>`;
    return glyph("Messages", 1, `${write(3, 6)}${write(4, 22)}.r1{animation-name:r1}.r2{animation-name:r2}@keyframes r1{0%,6%{stroke-dashoffset:0;opacity:0}6.1%{stroke-dashoffset:0;opacity:1}13%{stroke-dashoffset:-1;opacity:1}13.1%,to{opacity:0}}@keyframes r2{0%,22%{stroke-dashoffset:0;opacity:0}22.1%{stroke-dashoffset:0;opacity:1}29%{stroke-dashoffset:-1;opacity:1}29.1%,to{opacity:0}}`,
      `${path(there, c.ink, "w3")}${path(back, c.coral, "w4")}<circle cx="-40" cy="6" r="14" fill="${c.ink}"/><circle cx="40" cy="6" r="14" fill="${c.coral}"/>${ride(there, c.ink, "r1")}${ride(back, c.coral, "r2")}`);
  },
  reminders: (c) => glyph("Reminders", 2, ".h{animation-name:h}.d{animation-name:d;transform-origin:36px -38px}@keyframes h{0%,6%{transform:none}30%,to{transform:rotate(360deg)}}@keyframes d{0%,29%{transform:scale(0)}33%{transform:scale(1.15)}36%,95%{transform:none}99%,to{transform:scale(0)}}",
    `<circle r="42" stroke="${c.amber}" stroke-width="9"/><path class="a h" d="M0 0v-26" stroke="${c.ink}" stroke-width="6"/><circle r="6" fill="${c.ink}"/><circle class="a d" cx="36" cy="-38" r="11" fill="${c.coral}"/>`),
  files: (c) => glyph("Files and locks", 4, `${WRITE}.s{animation-name:s}.f{animation-name:f}@keyframes s{0%,3%,99%,to{transform:translate(14px,-8px)}9%,95%{transform:none}}@keyframes f{0%,3%,99%,to{transform:translate(-10px,4px)}9%,95%{transform:none}}`,
    `<rect class="a s" x="-48" y="-34" width="62" height="78" rx="10" fill="${c.sage}"/><g class="a f"><rect x="-18" y="-46" width="62" height="78" rx="10" fill="${c.ink}"/>${lines(-6, -24, 16, [38, 38, 22], c.paper, 4)}</g>`),
  tasks: (c) => glyph("Task board", 5, ".z{animation-name:z}@keyframes z{0%,8%,99%,to{transform:translate(-76px,-28px)}17%,24%{transform:translate(-38px,-14px)}34%,95%{transform:none}}",
    `${[0, 1, 2].map((k) => `<rect x="${-55 + k * 38}" y="-44" width="32" height="88" rx="9" fill="${c.line}" fill-opacity=".38"/>`).join("")}<rect class="a z" x="25" y="-10" width="24" height="24" rx="6" fill="${c.teal}"/><rect x="-51" y="2" width="24" height="14" rx="5" fill="${c.steel}"/><rect x="-13" y="18" width="24" height="14" rx="5" fill="${c.steel}"/>`),
  rules: (c) => glyph("House rules", 3, `${WRITE}.p{animation-name:p}@keyframes p{0%,20%{transform:translateY(-26px);opacity:0}26%{transform:translateY(3px);opacity:1}29%,95%{transform:none;opacity:1}99%,to{transform:none;opacity:0}}`,
    `<g transform="rotate(-4)"><rect x="-40" y="-34" width="80" height="78" rx="8" fill="${c.amber}"/>${lines(-24, -4, 15, [48, 40, 26], "#1a3360", 4.5)}</g><circle class="a p" cx="2" cy="-36" r="12" fill="${c.coral}"/>`),
};

// ---------------------------------------------------------------- buttons

function button(c, words, w, filled) {
  const ink = c === DAY ? "#1a3360" : "#fafaf7";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 52" role="img" aria-labelledby="t"><title id="t">${words}</title><style>${font("Urbanist", "500 800", "urbanist-readme.woff2")}</style><rect x="1" y="1" width="${w - 2}" height="50" rx="25" fill="${filled ? ink : "none"}" stroke="${ink}" stroke-width="1.5"/><text x="${w / 2}" y="32" font-family="${HEAD}" font-weight="700" font-size="17.5" text-anchor="middle" fill="${filled ? (c === DAY ? "#fff" : "#1a3360") : ink}">${words}</text></svg>
`;
}

const both = (name, draw) => [[`${name}.svg`, () => draw(DAY)], [`${name}-dark.svg`, () => draw(NIGHT)]];
const withPhone = (name, draw) => [...both(name, (c) => draw(c, false)), ...both(`${name}-phone`, (c) => draw(c, true))];

export const PICTURES = Object.fromEntries([
  ...withPhone("hero", hero),
  ...withPhone("demo", demo),
  ...withPhone("company", company),
  ...withPhone("how-it-works", howItWorks),
  ...withPhone("results", results),
  ...withPhone("architecture", architecture),
  ...Object.entries(GLYPHS).flatMap(([name, draw]) => both(`holds-${name}`, draw)),
  ...both("button-demo", (c) => button(c, "Try the live demo", 190, true)),
  ...both("button-start", (c) => button(c, "Run your own", 156, false)),
]);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log("== readme-art: draws the README's pictures");
  mkdirSync(OUT, { recursive: true });
  for (const [file, draw] of Object.entries(PICTURES)) {
    const out = draw();
    writeFileSync(join(OUT, file), out);
    console.log(`${file} ${(out.length / 1024).toFixed(0)} KB`);
  }
}
