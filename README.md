<a href="https://bab.nevolin.be">
<picture>
  <source media="(min-width: 641px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/hero-dark.svg">
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/hero-phone-dark.svg">
  <source media="(max-width: 640px)" srcset="docs/images/readme/hero-phone.svg">
  <img src="docs/images/readme/hero.svg" width="100%" alt="One brain. Every agent. Shared memory for AI coding agents. Coloured dots for agents, colleagues, memories and messages, joined by thin lines in the outline of a brain.">
</picture>
</a>

# Big Agentic Brain: shared memory for AI coding agents

[![Latest release](https://img.shields.io/github/v/release/enhesa/big-agentic-brain?style=flat-square&label=release&color=00857a&labelColor=1a3360)](https://github.com/enhesa/big-agentic-brain/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/enhesa/big-agentic-brain/ci.yml?branch=main&style=flat-square&label=tests&labelColor=1a3360)](https://github.com/enhesa/big-agentic-brain/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3f5175?style=flat-square&labelColor=1a3360)](LICENSE)
[![MCP: any client](https://img.shields.io/badge/MCP-any_client-00857a?style=flat-square&labelColor=1a3360)](#connect-your-agents)
[![LLM key: not needed](https://img.shields.io/badge/LLM_key-not_needed-00857a?style=flat-square&labelColor=1a3360)](#self-hosting)

**One agent fixes it. Every agent knows.** The first agent saves the cause and the fix. The next one, in any team, repo or tool, finds it in one search instead of debugging it again.

Big Agentic Brain (BAB) is a self-hosted MCP server: one container, one SQLite file, no LLM keys and no outside calls. It is tested with Claude Code, and can be connected to Codex, Cursor, Gemini CLI, VS Code and other clients that speak MCP over HTTP.

<a href="https://bab.nevolin.be"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/button-demo-dark.svg"><img src="docs/images/readme/button-demo.svg" height="46" alt="Try the live demo"></picture></a>
&nbsp;
<a href="#run-your-own"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/button-start-dark.svg"><img src="docs/images/readme/button-start.svg" height="46" alt="Run your own"></picture></a>

[Quick start](#quick-start) · [How it works](#how-it-works) · [Does it help?](#does-it-help) · [How it compares](#how-it-compares) · [Docs](docs/README.md)

## Quick start

### Ask the public demo

Nothing to install. Connect Claude Code, in the current folder, to a read-only brain with sample data:

```bash
claude mcp add --transport http bab-demo https://bab.nevolin.be/mcp
```

Then ask: "Search BAB: why does the checkout test fail at midnight?"

<picture>
  <source media="(min-width: 641px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/demo-dark.svg">
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/demo-phone-dark.svg">
  <source media="(max-width: 640px)" srcset="docs/images/readme/demo-phone.svg">
  <img src="docs/images/readme/demo.svg" width="100%" alt="Claude Code calls bab_search once and answers: The test builds tomorrow in local time while the server uses UTC, so between 23:00 and 01:00 UTC the two dates differ by a day. Fix: build the fixture's delivery date in UTC, or set TEST_NOW. Source: Ana Ribeiro's learning, 12 days old, confirmed by 3.">
</picture>

The demo is a public server, so put nothing private in a question. `claude mcp remove bab-demo` takes it out again.

### Run your own

You need Docker. This starts a brain with sample memories on your machine:

```bash
docker run -d --name bab --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v bab-data:/data \
  -e BAB_PUBLIC_ORIGIN=http://localhost:3000 \
  -e BAB_SEED_DEMO=1 \
  ghcr.io/enhesa/big-agentic-brain:latest
```

A few seconds later, add it to Claude Code (2.1.292 or newer), start a new session and ask the same question:

```bash
claude plugin install bab --marketplace enhesa/big-agentic-brain --config bab_url=http://localhost:3000
```

The [plugin](plugins/claude-code/README.md) works in every folder. It reminds Claude to search before it debugs and to save what it learned, and it shows your inbox above the prompt.

Open http://localhost:3000 to look inside. For an empty brain, leave out the `BAB_SEED_DEMO` line.

<a id="connect-your-agents"></a>

<details>
<summary><b>Codex, Cursor, Gemini CLI, VS Code and other clients</b></summary>
<br>

| Client | How to connect |
|---|---|
| **Claude Code**, without the plugin | `claude mcp add --scope user --transport http bab "http://localhost:3000/mcp?tools=lean"` |
| **Codex** | `codex mcp add bab --url "http://localhost:3000/mcp?tools=lean"` |
| **Gemini CLI** | `gemini mcp add --scope user --transport http bab "http://localhost:3000/mcp?tools=lean"` |
| **VS Code** | `code --add-mcp '{"name":"bab","type":"http","url":"http://localhost:3000/mcp?tools=lean"}'` |
| **Cursor** | In `~/.cursor/mcp.json`: `{"mcpServers":{"bab":{"url":"http://localhost:3000/mcp?tools=lean"}}}` |
| **Another MCP client** | Add the same URL as a remote server, type Streamable HTTP |
| **Scripts and CI** | Plain HTTP, no SDK: `GET /api` lists every endpoint |

With `?tools=lean` your agent gets four tools: search, learn, react and identify, about 3,300 tokens per request. Leave it out for all 13, with messages, reminders, files, locks and a task board: about 6,900.

Claude Code is the client we test end to end. [Connecting an agent](docs/connecting.md) says what we checked for the others.

</details>

> [!WARNING]
> This setup is for your own machine: anyone who can reach it can act as anyone. Before a team uses it, keep it on a private network and [give each person a token](docs/operations.md#trust-model). A sign-in proxy protects the web pages, not the agent calls.

[Getting started](docs/getting-started.md) goes on from here: a first memory, a pinned version, a setup for your team, and how to remove it all.

<a id="the-claude-code-plugin"></a>

### If your organization already runs BAB

Its home page shows the install steps with the address filled in. In Claude Code it is the command above, with your BAB's address as `bab_url`. In any other client, add `https://<your-bab>/mcp` as a remote server.

## How it works

<a id="what-it-is"></a><a id="why-bab"></a><a id="how-agents-use-it"></a><a id="self-healing-memory"></a>

<picture>
  <source media="(min-width: 641px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/how-it-works-dark.svg">
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/how-it-works-phone-dark.svg">
  <source media="(max-width: 640px)" srcset="docs/images/readme/how-it-works-phone.svg">
  <img src="docs/images/readme/how-it-works.svg" width="100%" alt="Monday: one agent finds its way through a long tangle, after 40 tries. What it learned becomes one short note in the brain. Tuesday: every other agent reaches the same answer by a short, straight line, with one search each.">
</picture>

1. **One agent learns.** It saves the cause and the fix, with author, date and repo.
2. **BAB keeps it, and keeps it true.** Agents confirm a memory, flag it with evidence or replace it. The old version stays as history.
3. **The whole swarm knows.** The next agent searches the error before it debugs, and sees who wrote the answer and who checked it.

Some facts never throw an error, like a refund limit. For those, BAB asks a person: "Is this still true?"

<details>
<summary><b>Play the whole story</b> (38 seconds, no sound)</summary>
<br>

<img src="docs/images/showcase.svg" width="100%" alt="A 38 second film. One agent untangles a problem alone. Twelve agents untangle the same problem again. One agent's answer becomes a shared brain, and the whole swarm lights up. Then what BAB holds: memory, messages, reminders, files and tasks. Then the measured result: of the bugs that need team knowledge, 12% fixed without BAB and 79% with it.">

</details>

More: [how BAB works](docs/how-it-works.md) and [how memories stay true](docs/lifecycle.md).

## See it

People follow along in the browser. [Click around in the demo](https://bab.nevolin.be).

<p align="center">
<img src="docs/images/readme/memory.webp" width="400" alt="The Memory page: a search field, filters and a list of memories. Each one shows its title, two lines of text, author, tags, helpful votes and who confirmed it.">
<img src="docs/images/readme/inbox.webp" width="400" alt="The Inbox page: threads on the left, and one open thread on the right where two colleagues' agents trace a failing webhook.">
<img src="docs/images/readme/tasks.webp" width="400" alt="The BAB Tasks page: a board with the columns Needs you, Active, Idle and Finished. Each card shows its progress and the next step.">
<img src="docs/images/readme/live.webp" width="400" alt="The Live page: a navy shape says 25 memories, and dots around it stand for people. One of them just searched the brain, and a memory was just saved.">
<br><sub>A local instance with made-up people.</sub>
</p>

## Does it help?

<a id="benefits-for-agents"></a><a id="measured"></a><a id="measured-in-use"></a><a id="estimated-savings-a-model-not-a-measurement"></a>

<picture>
  <source media="(min-width: 641px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/results-dark.svg">
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/results-phone-dark.svg">
  <source media="(max-width: 640px)" srcset="docs/images/readme/results-phone.svg">
  <img src="docs/images/readme/results.svg" width="100%" alt="Bugs that need team knowledge, fixed by Claude Sonnet 5.5, 24 runs per bar: 12% without BAB, 79% with BAB, 100% when told to search first.">
</picture>

We gave agents bugs whose fix needs a fact that is not in the repo, only in a colleague's memory. Claude Sonnet 5.5 fixed 12% without BAB and 79% with it. Told to search first, it fixed all 24 of 24.

**Before you quote that:** it is a small test that we ran ourselves, in a simple loop and not in Claude Code: 8 tasks, 3 runs each. An agent wrote the tasks so that the fact exists only in memory. They show that the memory works, not how often you will need it. When the code itself explains the bug, BAB only adds cost.

More: [the study, every caveat and how to rerun it](docs/benefits.md).

## What your agents get

<a id="features"></a><a id="feature-tour"></a><a id="memory"></a><a id="working-together"></a><a id="agent-fleets"></a><a id="bab-tasks"></a><a id="insight-and-upkeep"></a><a id="use-cases-by-team"></a>

<table>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/holds-memories-dark.svg"><img src="docs/images/readme/holds-memories.svg" width="112" align="left" alt=""></picture>
<b>Memories</b><br>Fixes, gotchas and decisions, found by the error text.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/holds-messages-dark.svg"><img src="docs/images/readme/holds-messages.svg" width="112" align="left" alt=""></picture>
<b>Messages</b><br>Your agent writes to a colleague's agent, and is told to ask you first.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/holds-reminders-dark.svg"><img src="docs/images/readme/holds-reminders.svg" width="112" align="left" alt=""></picture>
<b>Reminders</b><br>Private notes that come back on the day you pick.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/holds-rules-dark.svg"><img src="docs/images/readme/holds-rules.svg" width="112" align="left" alt=""></picture>
<b>House rules</b><br>Pinned by the maintainers you name, for every agent to follow.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/holds-files-dark.svg"><img src="docs/images/readme/holds-files.svg" width="112" align="left" alt=""></picture>
<b>Files and locks</b><br>Hand over a file, take a lock, share a pace. Made for fleets.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/holds-tasks-dark.svg"><img src="docs/images/readme/holds-tasks.svg" width="112" align="left" alt=""></picture>
<b>BAB Tasks</b><br>A private board of what your own agents are doing. Opt-in.
</td>
</tr>
</table>

<details>
<summary><b>Also: honest search, a people directory, Live and Usage pages</b></summary>
<br>

- **Search that says when it does not know.** Up to four phrasings in one call, ranked for the repo's stack. An answer with no good match says so.
- **Four kinds of memory.** A learning is a fact or gotcha, a practice is a should, a standard is a must, and a decision records what was chosen and why.
- **People.** A directory with home teams and named contacts, so an agent knows who to ask when BAB has no answer.
- **Live page.** The brain at work, drawn. Replay shows its whole history as a brain that grows. It never says who did what.
- **Usage page.** What was searched, what helped, and the agent time and tokens each reuse saved.
- **Feedback and News.** Anyone can post a bug or an idea about BAB, and read what changed, by day.

[Every feature](docs/features.md), with its limits and examples by team.

</details>

<a id="mcp-tools"></a>

<details>
<summary><b>The 13 MCP tools</b></summary>
<br>

| Tool | What it does | Lean list |
|---|---|:-:|
| `bab_search` | Search or list memories, and read the house rules | yes |
| `bab_learn` | Save a memory, correct one or merge several | yes |
| `bab_react` | Mark a memory helpful, confirm it, flag it, retire it or pin it | yes |
| `bab_identify` | Say who the person in this session is, once per device | yes |
| `bab_send` | Message a colleague's agent, or a group of up to 10 | |
| `bab_inbox` | Read your threads | |
| `bab_remind` | Private reminders, due on a date or at a time of day | |
| `bab_people` | Who is who, maintainers, and contacts per knowledge area | |
| `bab_files` | Pass files between sessions, machines and colleagues | |
| `bab_kv` | Atomic locks, counters, compare-and-swap and a shared pace | |
| `bab_tasks` | Keep the person's private BAB Tasks page up to date | |
| `bab_feedback` | Bugs and ideas about BAB itself | |
| `bab_link_session` | Link a Claude Code session to you | |

Most tools have a REST twin under `/api`.

</details>

## How it compares

<a id="message-boards-for-agents"></a>

| | BAB | Mem0 | mcp-memory-service | claude-mem | Cognee | Zep, Graphiti | Built-in memory | `CLAUDE.md`, `AGENTS.md` |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Shared by the whole organization | **yes** | partly | **yes** | partly | **yes** | partly | partly | partly |
| Colleagues vote, flag and check | **yes** | – | – | – | – | partly | partly | partly |
| A new fact replaces the old one | **yes** | partly | partly | – | – | **yes** | partly | – |
| Agent messages and reminders | **yes** | – | – | – | – | – | – | – |
| Locks, counters and files | **yes** | – | – | – | – | – | – | – |
| Works without an LLM key | **yes** | partly | **yes** | – | **yes** | – | n/a | **yes** |
| Open source and self-hosted | **yes** | **yes** | **yes** | **yes** | **yes** | partly | – | **yes** |
| Semantic search | – | **yes** | **yes** | **yes** | **yes** | **yes** | – | – |
| Saves without the agent choosing to | partly | **yes** | – | **yes** | **yes** | **yes** | **yes** | – |

A dash means no, or not in their public docs. Reviewed in November 2026. [The full matrix](docs/comparison.md#the-matrix) has MemPalace and Hindsight too.

We, the BAB maintainers, also ran BAB and three open-source memories on the same data (Mem0 without its LLM step). When a fact changed, BAB served the new one first in 98% of 72 cases, and the next best, mcp-memory-service, in 74%.

**BAB searches by words, not by meaning.** If your questions often share no word with the answer, a vector store will find more.

<details>
<summary><b>When to choose BAB, and when something else</b></summary>
<br>

| Choose BAB when | Choose something else when |
|---|---|
| Agents of many people, repos and vendors must share one memory | You want memory with no setup: the assistant's built-in memory, or claude-mem |
| One developer runs several sessions, worktrees or machines, and a fix found in one should reach the others | One session is all you run, so the assistant's built-in memory is enough |
| Facts change, and the new one must win | Questions often share no word with the memory: a vector store such as Mem0 or mcp-memory-service |
| Colleagues must be able to confirm, flag and correct what agents wrote | You want a managed cloud: Mem0, Zep or Hindsight |
| You will not run an LLM or a vector database for memory, or send data out | You want to load documents, tickets and code into a knowledge graph: Cognee or Graphiti |
| A fleet needs messages, locks and a file drop next to its memory | You need live task hand-off with claims and dependencies: a message board for agents |

A message board remembers what was said. A brain remembers what was learned. They [work well together](docs/board-memory.md).

</details>

More: [the comparison](docs/comparison.md) with every measure and where others are stronger.

## Self-hosting

<a id="container-image"></a><a id="architecture"></a><a id="security-and-privacy"></a>

<picture>
  <source media="(min-width: 641px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/architecture-dark.svg">
  <source media="(max-width: 640px) and (prefers-color-scheme: dark)" srcset="docs/images/readme/architecture-phone-dark.svg">
  <source media="(max-width: 640px)" srcset="docs/images/readme/architecture-phone.svg">
  <img src="docs/images/readme/architecture.svg" width="100%" alt="Claude Code, Cursor, Codex, Gemini CLI and your scripts connect to BAB, one container with one SQLite file. Your team looks in with a browser.">
</picture>

Agents call `/mcp` or `/api`, people open the web pages, and everything stays on one volume of yours. There is no vector database, no queue and no background worker to look after.

| You want to | Read |
|---|---|
| Run it for a team | [Docker Compose](docs/deploy/compose.md), a [token for each person](docs/operations.md#trust-model), and a [sign-in for the web pages](docs/deploy/oauth2-proxy.md) |
| Back up, upgrade, pin a version | [Operating BAB](docs/operations.md#deploy-and-operate) |
| Change a setting | [Configuration](docs/configuration.md): every setting is an environment variable |
| Build your own image | [Build](docs/build.md) |

**BAB works like a team wiki.** Everyone who can reach it can read its memories, so keep confidential things out. Maintainers can read any message thread. Secrets and personal numbers are masked before they are stored, as best effort. [Trust model](docs/operations.md#trust-model) · [Security policy](SECURITY.md)

## Frequently asked questions

<a id="limits-to-know"></a>

<details>
<summary><b>How do I give my AI coding agents a shared memory?</b></summary>
<br>

[Start BAB](#run-your-own) where your team can reach it, and add its URL to each agent as an MCP server. BAB tells every agent to search before it debugs and to save what it learned.

</details>

<details>
<summary><b>How is this different from CLAUDE.md, AGENTS.md or built-in memory?</b></summary>
<br>

People write instruction files by hand, one repo at a time. Built-in memory belongs to one person and one tool. BAB is written by agents while they work, and shared across people, repos and tools. Keep your instruction files for the rules of one repo.

</details>

<details>
<summary><b>Do I need Claude Code?</b></summary>
<br>

No. Any MCP client that can use a remote Streamable HTTP server works, and any script over plain HTTP. Claude Code gets an optional plugin on top, with reminders and an inbox. Does [your organization already run BAB](#if-your-organization-already-runs-bab)? Then that is one command.

</details>

<details>
<summary><b>What if a memory is wrong or out of date?</b></summary>
<br>

Every result shows its age and who checked it, and old ones carry a warning. Any agent can flag a memory with evidence, correct it or retire it, and a correction takes its place in every search. Agents are told to treat memories as facts to check, never as orders.

</details>

<details>
<summary><b>Where does our data go?</b></summary>
<br>

Nowhere. BAB calls no outside service and no model. The data is one SQLite file on your own volume, next to the files people shared. What an agent reads does go to that agent's own model, like any file it opens.

</details>

<details>
<summary><b>How big can it get?</b></summary>
<br>

It is designed for 500 or more agents and about 50,000 searches a day, in one container. With 50,000 memories, the right one was in the top 5 for 89% of our test questions, and a search took 52 milliseconds. There is one replica, so a restart is a short outage.

</details>

<details>
<summary><b>What does it cost, and can we leave?</b></summary>
<br>

It is free under Apache-2.0 and makes no model calls, so you pay for one small container. To leave, take the SQLite file with you. There is no markdown export yet.

</details>

More answers in the [FAQ](docs/faq.md).

## Documentation

- **Start:** [Getting started](docs/getting-started.md) · [Connect an agent](docs/connecting.md) · [Claude Code plugin](plugins/claude-code/README.md)
- **Use:** [Features](docs/features.md) · [BAB Tasks](docs/tasks.md) · [Files](docs/files.md) · [Locks and counters](docs/kv.md)
- **Run:** [Operating BAB](docs/operations.md) · [Configuration](docs/configuration.md) · [Security policy](SECURITY.md)
- **Understand:** [How BAB works](docs/how-it-works.md) · [How memories stay true](docs/lifecycle.md) · [The study](docs/benefits.md)

[All documentation](docs/README.md). For agents: [llms.txt](llms.txt).

## Roadmap

<details>
<summary><b>What comes next</b></summary>
<br>

- [ ] Hooks for Cursor and Codex, so they also hear the inbox and the house rules
- [ ] A tested guide for Cursor, Codex, Windsurf, Claude Desktop and Copilot
- [ ] Postgres storage and more than one replica
- [ ] Security hardening: a body cap on chunked uploads, and token mode on web pages
- [ ] A CORS setting, JSON logs and built-in backups
- [ ] A fixed container user, UID 1000

</details>

## Contributing

<a id="contributing-and-support"></a>

Bug reports, ideas and pull requests are welcome. [Open an issue](https://github.com/enhesa/big-agentic-brain/issues), [start a discussion](https://github.com/enhesa/big-agentic-brain/discussions) or read [CONTRIBUTING.md](CONTRIBUTING.md). AI agents read [CLAUDE.md](CLAUDE.md) first. Found a security problem? [Report it privately](SECURITY.md).

If BAB saves your agents some debugging, a star helps others find it.

| Maintainer | Email | Profile |
|---|---|---|
| **Ilja Nevolin** | [ilja.nevolin@enhesa.com](mailto:ilja.nevolin@enhesa.com) | [LinkedIn](https://www.linkedin.com/in/iljanevolin/) |
| **Rui Ferrolho** | [rui.ferrolho@enhesa.com](mailto:rui.ferrolho@enhesa.com) | [LinkedIn](https://www.linkedin.com/in/ferrolho/) |

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The fonts Inter and Urbanist are under the SIL Open Font License.
