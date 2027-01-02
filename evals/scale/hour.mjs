// == scale hour: plays the busy hour of a made-up company against a BAB, or asks it flat out. run.sh calls it.
//   node hour.mjs <warm|busy|flat> <origin> <people> <store> <seconds> <token file>
// In the busy hour each call goes out when it is due, whether or not BAB keeps up, so a queue shows as slow answers.
import { readFileSync } from "node:fs";

const [part, origin, count, store, length, tokenFile] = process.argv.slice(2);
const [people, seconds] = [Number(count), Number(length)];
const questions = JSON.parse(readFileSync(store, "utf8")).questions.map(({ question }) => question);
const tokens = readFileSync(tokenFile, "utf8").split("\n").map((line) => line.split("=")[0]);

/** Calls a second for every 1,000 people, 200 of them with a session open: see README.md. */
const PACE = { search: 3.2, inbox: 13.4, learn: 0.1 };

const any = (n) => Math.floor(Math.random() * n);
const words = (n) => Array.from({ length: n }, () => Math.random().toString(36).slice(2, 10));

/** One call by anyone in the company: how long it took, and whether it worked. */
async function call(name, args) {
  const start = performance.now();
  const answer = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${tokens[any(people)]}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await answer.text();
  return { ms: performance.now() - start, ok: answer.ok && !text.includes('"isError":true') && !text.includes('"error"') };
}

const ASK = {
  search: () => call("bab_search", { query: questions[any(questions.length)] }),
  inbox: () => call("bab_inbox", {}),
  // Made-up words, so that BAB does not refuse the memory as one it already has.
  learn: () => call("bab_learn", { title: words(7).join(" "), body: words(40).join(" "), tags: ["engineering"], aliases: [words(3).join(" "), words(3).join(" ")] }),
};

function report(name, answers, more) {
  const times = answers.filter(({ ok }) => ok).map(({ ms }) => ms).sort((a, b) => a - b);
  const at = (share) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * share))]);
  console.log(JSON.stringify({ call: name, ...more, answered: times.length, failed: answers.length - times.length, medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99) }));
}

const fail = () => ({ ms: 0, ok: false });

async function busy() {
  const start = performance.now();
  await Promise.all(Object.entries(PACE).map(async ([name, pace]) => {
    const rate = (pace * people) / 1000;
    const due = Array.from({ length: Math.round(rate * seconds) }, (_, i) => ((i + Math.random()) / rate) * 1000);
    const answers = await Promise.all(due.map(async (ms) => {
      await new Promise((go) => setTimeout(go, Math.max(0, ms - (performance.now() - start))));
      return ASK[name]().catch(fail);
    }));
    report(name, answers, { perSecond: rate });
  }));
  console.log(`the calls of ${seconds} s were answered in ${((performance.now() - start) / 1000).toFixed(1)} s`);
}

async function flat() {
  const [answers, until] = [[], performance.now() + 15_000];
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (performance.now() < until) answers.push(await ASK.search().catch(fail));
  }));
  report("search, flat out", answers, { perSecond: Math.round(answers.length / 15) });
}

// The first calls start things up, and are not counted.
const warm = async () => { for (const ask of Object.values(ASK)) for (let i = 0; i < 5; i++) await ask().catch(fail); };

await { warm, busy, flat }[part]();
