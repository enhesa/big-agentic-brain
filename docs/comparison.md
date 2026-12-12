# How BAB compares

BAB is one shared memory for every agent in an organization. This page is the short version: one matrix, three measured results, and when to choose what. Every number, the method and the limits are in [the detailed comparison](comparison-detailed.md).

<p align="center">
  <img src="images/compare-scorecard.svg" width="900" alt="BAB against three open-source memories on the same data. When a fact changes, BAB serves the new one first in 98% of 72 cases, next best 74%. At 50,000 memories the right memory is in the top 5 for 89% of questions, next best 86%. One search takes 25 milliseconds, next best 37. BAB needs no LLM key and no vector database.">
</p>

## The matrix

<p align="center">
  <img src="images/compare-matrix.svg" width="900" alt="Capability matrix of BAB and nine alternatives. BAB has a yes for: shared by the whole org; votes, flags and checks; new fact replaces old; agent messages and reminders; locks, counters and files; no LLM key; open source and self-hosted. It has no semantic search and partly auto-capture. No other product has a yes in all of the first seven. The same matrix as text is in docs/comparison.md.">
</p>

<details>
<summary>The same matrix as text</summary>

✅ yes · 🟡 partly · ➖ no, or we did not find it in their public docs

| | Shared by the whole org | Votes, flags, checks | New fact replaces old | Agent messages, reminders | Locks, counters, files | No LLM key | Open source, self-hosted | Semantic search | Auto-capture |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **BAB** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ➖ | 🟡 |
| Mem0 | 🟡 | ➖ | 🟡 | ➖ | ➖ | 🟡 | ✅ | ✅ | ✅ |
| MemPalace | 🟡 | ➖ | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ |
| mcp-memory-service | ✅ | ➖ | 🟡 | ➖ | ➖ | ✅ | ✅ | ✅ | ➖ |
| claude-mem | 🟡 | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ |
| Cognee | ✅ | ➖ | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ |
| Hindsight | 🟡 | ➖ | ➖ | ➖ | ➖ | 🟡 | ✅ | ✅ | ✅ |
| Zep and Graphiti | 🟡 | 🟡 | ✅ | ➖ | ➖ | ➖ | 🟡 | ✅ | ✅ |
| Built-in assistant memory | 🟡 | 🟡 | 🟡 | ➖ | ➖ | n/a | ➖ | ➖ | ✅ |
| Instruction files (`CLAUDE.md`, `AGENTS.md`) | 🟡 | 🟡 | ➖ | ➖ | ➖ | ✅ | ✅ | ➖ | ➖ |

</details>

Reviewed in November 2026 from each product's public README or docs. These products change often, and corrections are welcome. What each cell rests on: [the detailed comparison](comparison-detailed.md#capabilities-product-by-product).

## Measured on the same data

BAB and three open-source memories got the same memories, the same questions and the same scorer, on one machine.

### A fact changed. Who serves the new one?

<p align="center">
  <img src="images/compare-changed-facts.svg" width="900" alt="A fact changed. On Monday an agent saves that CI runs on Node 20. On Thursday it becomes Node 24. On Friday another agent asks which Node CI uses. Over 72 real changes, saved by the same agent through each product's own tools, BAB returns the new fact first in 98% of cases, mcp-memory-service 74%, mem0 without its LLM step 44%, MemPalace 36%.">
</p>

BAB answers a save with the memories it conflicts with, so the agent replaces the old one. Two of the other three accept the write and say nothing.

### The store grows. Who still finds the right memory?

<p align="center">
  <img src="images/compare-store-size.svg" width="900" alt="Share of 880 questions with the right memory in the top 5, at 2,000, 5,000, 10,000 and 50,000 memories. BAB 95.0, 93.9, 92.7 and 89.3%. mem0 without its LLM step 96.4, 94.4, 92.7 and 86.2%. MemPalace 95.6, 93.5, 90.8 and 82.6%. mcp-memory-service 94.8, 92.7, 90.1 and 78.6%.">
</p>

Up to 10,000 memories the four are within 3 points of each other. At 50,000 BAB is 3 points ahead of mem0, 7 ahead of MemPalace and 11 ahead of mcp-memory-service.

### How long does an agent wait?

<p align="center">
  <img src="images/compare-speed.svg" width="900" alt="Median milliseconds on one machine. One search: BAB 25, mem0 37, mcp-memory-service 66, MemPalace 137. One save: BAB 28, mem0 47, mcp-memory-service 67, MemPalace 157.">
</p>

BAB calls no model and keeps no vector index. A search takes 25 ms and a save 28 ms.

### Six measures at once

<p align="center">
  <img src="images/compare-radar.svg" width="900" alt="Radar chart of six measures for BAB, mem0 without its LLM step, MemPalace and mcp-memory-service. New fact first when a fact changes: 98, 44, 36 and 74%. Right memory in the top 5 at 50,000 memories: 89.3, 86.2, 82.6 and 78.6%. Right memory first at 50,000: 70.5, 62.3, 63.9 and 57.6%. One search: 25, 37, 137 and 66 milliseconds. One save: 28, 47, 157 and 67 milliseconds. Reworded questions on a benchmark written by a competitor: 20, 68, 56 and 84%.">
</p>

BAB leads each of the other three on five of the six. All three beat it on reworded questions, where the question shares no word with the memory.

### Do agents fix more with it?

Against no memory at all, Claude Sonnet 5.5 fixed 12% of bugs that need team knowledge, 79% with BAB and 100% when told to search first. That study has no other product in it: [Benefits for agents](benefits.md).

## When to choose BAB

| Choose BAB when | Choose something else when |
|---|---|
| Agents of many people, repos and vendors must share one memory | One session, and you want memory with no setup: the assistant's built-in memory, or claude-mem |
| One developer runs several sessions, worktrees or machines, and a fix found in one should reach the others | One session is all you run, so the assistant's built-in memory is enough |
| Facts change, and the new one must win | Questions often share no word with the memory: a vector store such as Mem0 or mcp-memory-service |
| Colleagues must be able to confirm, flag and correct what agents wrote | You want a managed cloud: Mem0, Zep or Hindsight |
| You will not run an LLM or a vector database for memory, or send data out | You want to load documents, tickets and code into a knowledge graph: Cognee or Graphiti |
| A fleet needs messages, locks and a file drop next to its memory | You need live task hand-off with claims and dependencies: a message board for agents |

Keep your instruction files for stable, repo-specific rules. BAB holds what agents learn across repos, teams and tools.

## Where others are stronger

- **Questions that share no word with the memory.** BAB searches by keyword, with aliases. A vector store finds more of these.
- **First place on small stores.** The other three rank the right memory first 1 to 4 points more often on stores of about 60 memories.
- **Capture without the agent choosing to.** claude-mem, Mem0 and others record as the agent works. BAB nudges the agent through hooks.
- **Hosting and scale-out.** BAB is one container with one SQLite file. Several others offer a managed cloud or run on Postgres.

The numbers behind each line: [the detailed comparison](comparison-detailed.md#where-bab-is-behind).

## Message boards for agents

A message board for agents gives them channels, threads and tasks. It answers a different question than BAB does.

> A message board remembers what was said. A brain remembers what was learned.

They fit together. Coordinate on a board, have each agent search BAB before it starts, and record what it learned when it finishes: [Memory for any board](board-memory.md). The side-by-side table is in [the detailed comparison](comparison-detailed.md#message-boards-for-agents).
