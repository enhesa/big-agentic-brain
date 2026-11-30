# How BAB compares, in detail

The short version, with the matrix and the charts: [How BAB compares](comparison.md). This page holds the numbers behind it, how they were measured, where BAB is behind, and the capability tables.

The datasets, the scripts and the scored tables are in [evals/comparison](../evals/comparison/README.md), so you can rerun them.

## What was measured, and how

The BAB maintainers ran every test in November 2026. The rules were the same for every system.

- **Same data.** Each system got the same memories and the same questions, and one script scored all of them by which memory came back in the top 5.
- **Versions.** BAB 2.45.2 to 2.48.1 (named per test), mem0 2.2.1, MemPalace 3.11.0, mcp-memory-service 12.4.0. Each ran with its defaults, untuned.
- **One machine.** Every system ran in its own container on the same machine. BAB was called over HTTP, the other three in-process.
- **No model calls in the stores.** BAB makes none. mem0 ran in its raw mode, without its LLM step. That is not how mem0 is sold: with an LLM it extracts facts and can update them on its own, and that was not measured.
- **Conclusions rest on these runs only.** Figures from a vendor's README are not used to rank anyone.

The harness, the datasets and the scored tables are in [evals/comparison](../evals/comparison/README.md). The competitor's benchmark and the LongMemEval sample are not in it. Raw result files are not either. Read these as the maintainers' own measurements, not as an independent benchmark, and rerun them if you doubt them.

### The datasets

| Dataset | What it is | Size |
|---|---|---|
| 10 open-source repos | Memories and questions written from 10 public repos drawn at random: 5 handbooks and policy repos, 5 code repos | 640 memories, 1,005 questions |
| Changed facts | Part of the 10 repos: real changes found in each repo's git history. The old fact is saved first, the new one later | 72 changes |
| Look-alikes | Part of the 10 repos: pairs of memories on one subject that differ in scope or value | 56 pairs |
| Large stores | The 10-repo questions, with memories from other open-source repos added | 2,000 to 50,000 memories, 880 questions |
| A competitor's benchmark | The agent-memory benchmark published by xerj (`xerj-org/xerj`, `benchmarks/agent-memory`) | 85 one-sentence memories, 75 questions |
| LongMemEval, retrieval only | A sample of the public benchmark | 90 of 500 questions |

The 10 repos: basecamp/handbook, mozilla/inclusion, cncf/foundation, sourcegraph/handbook, rust-lang/rfcs, dotnet/aspnetcore, astral-sh/ruff, denoland/deno, vitejs/vite and grafana/k6. One author wrote the memories the way an agent saves them: title, body, tags and aliases. A second author wrote the questions from the same passages without seeing the memories: one direct and one situational question per memory.

## Results

### When a fact changes

The same agent, Claude Sonnet 5.5 in Claude Code, saved each of the 72 new facts through each product's own MCP tools. Its task said only that the fact is correct and current. Nothing said that it replaces anything.

| | BAB 2.46 | mcp-memory-service | mem0 (raw, thin wrapper) | MemPalace |
|---|---|---|---|---|
| New memory ahead of the old one (72 changes) | **98%** | 74% | 44% | 36% |
| Old memory retired by the agent (of 72) | 66 | 43 | 0 | 0 |
| Look-alike pairs both kept (of 56) | 56 | 56 | 56 | 56 |
| Valid memory lost by mistake | 0 | 0 | 0 | 0 |

What decides it is what the save answers.

- **BAB** answered 69 of the 72 saves with the existing memories it found, and says when to replace one.
- **mcp-memory-service** refuses a near-duplicate and names the entry. The agent then retired the old entry in 43 of 72 cases. In 28 the write went in as new and the agent never looked.
- **mem0 and MemPalace** accepted every write. Their agents made one call per memory and never learned that an older version existed.

With a smaller model as the writer BAB reached 68 to 71%, and 86 to 89% with a change that shipped in 2.47.0. The other three were not run with the smaller model.

mem0's own MCP server needs a hosted account or an LLM key, so the agent used a thin wrapper over the library's add, search, get, update and delete.

### Finding a saved memory: 10 repos

Mean over the 10 repos, in percent. BAB 2.45.2, scripted writer.

| | BAB | mem0 | MemPalace | mcp-memory-service |
|---|---|---|---|---|
| Direct question, right memory in the top 5 | 99 | 100 | 100 | 99 |
| Direct question, right memory first | 90 | 93 | 92 | 91 |
| Situational question, in the top 5 | 96 | 98 | 97 | 98 |
| Situational question, first | 80 | 84 | 82 | 82 |
| Look-alike, right one in the top 5 | 95 | 100 | 100 | 91 |

On direct and situational questions no difference in the top 5 is outside noise. On first place BAB is 1 to 4 points behind. Stores of about 60 memories are too small to separate the four.

### Large stores

Right memory in the top 5 / first, in percent of 880 questions. BAB 2.48.1, every memory saved through its API.

| Memories | BAB | mem0 | MemPalace | mcp-memory-service |
|---|---|---|---|---|
| 2,000 | 95.0 / 81.6 | 96.4 / 81.8 | 95.6 / 81.1 | 94.8 / 79.1 |
| 5,000 | 93.9 / 79.5 | 94.4 / 77.4 | 93.5 / 78.6 | 92.7 / 75.1 |
| 10,000 | 92.7 / 77.3 | 92.7 / 73.8 | 90.8 / 74.4 | 90.1 / 70.2 |
| 50,000 | **89.3 / 70.5** | 86.2 / 62.3 | 82.6 / 63.9 | 78.6 / 57.6 |

- **At 50,000 BAB leads.** Against mem0 by 3.1 points in the top 5 (95% interval 1.1 to 5.2) and 8.2 on first place. Against MemPalace by 6.7 points (4.3 to 9.2) and 6.6. Against mcp-memory-service by 10.7 points (8.1 to 13.8) and 12.8.
- **At 10,000 it is level in the top 5 and ahead on first place.** By 3.5 points against mem0, 2.8 against MemPalace and 7.0 against mcp-memory-service.
- **At 2,000 mem0 leads** by 1.4 points in the top 5 (0.1 to 2.5).

BAB on these stores:

| Memories | Time to load | One save, median | One search, median |
|---|---|---|---|
| 2,000 | 71 seconds | 33 ms | 16 ms |
| 5,000 | 195 seconds | 38 ms | 15 ms |
| 10,000 | 459 seconds | 45 ms | 18 ms |
| 50,000 | 84 minutes | 82 ms | 52 ms |

### Speed

Median / 95th percentile in milliseconds, 640 saves and 1,005 searches per system on the 10 repos.

| | BAB | mem0 | mcp-memory-service | MemPalace |
|---|---|---|---|---|
| One search | **25** / 42 | 37 / 70 | 66 / 135 | 137 / 236 |
| One save | **28** / 60 | 47 / 103 | 67 / 162 | 157 / 277 |

BAB was called over HTTP into its container and the other three in-process, which favours them.

### A benchmark written by a competitor

On xerj's benchmark the memories are one sentence each and a third of the questions are reworded. BAB 2.45.2 was joint last of the working systems there.

| | BAB | mcp-memory-service | mem0 | MemPalace |
|---|---|---|---|---|
| Right memory in the top 5, all 75 questions | 68% | 89% | 88% | 84% |
| Same wording (25) | 100% | 100% | 100% | 100% |
| Reworded (25) | 20% | 84% | 68% | 56% |

The gap is the reworded questions. For 6 of them no word of the question is in any memory, and keyword search returns nothing. On memories written the way agents write them, with tags and aliases, the gap does not repeat: see the 10 repos above. BAB was not run again on this benchmark after 2.45.2.

### LongMemEval and BAB's own corpus

BAB 2.45.2. BAB's own corpus is the one behind its published retrieval eval: 14 memories written by agents and 134 questions.

| | BAB | mem0 | MemPalace | mcp-memory-service |
|---|---|---|---|---|
| LongMemEval sample, any right session in the top 5 | 96.7% | 91.1% | 96.7% | 91.1% |
| BAB's corpus with 1,020 distractors, recall at 5 | 76.9% | 85.1% | 77.6% | 79.1% |
| The same, BAB memories with aliases | 83.6% | | | |
| The same, questions written blind (16) | 18.8% | 50.0% | 18.8% | 37.5% |

## Where BAB is behind

- **Questions that share no word with the memory.** 19% against mem0's 50% on questions written blind, and 20% against 56 to 84% on reworded one-sentence memories. BAB has no vector search. Aliases close part of it: 31% on the blind questions.
- **First place on small stores.** 1 to 4 points behind on the 10 repos.
- **Memories saved without tags or aliases.** BAB then loses 5 points in the top 5 and 8 on first place. Since 2.48.0 the save tool asks for aliases, and agents wrote them in 119 of 120 saves.
- **A save gets slower as the store grows.** 30 ms on an empty store and about 140 ms between 25,000 and 50,000. mem0 stayed near 88 ms and loaded 50,000 memories in 68 minutes against BAB's 84.
- **The duplicate guard refuses more on a large store.** 5% of saves at 2,000 and 17% at 50,000. How many of those were real duplicates was not checked.
- **No capture without the agent choosing to,** outside the Claude Code hooks.
- **One replica.** No managed cloud, and Postgres is on the roadmap.

## Limits

- **Not independent.** The BAB maintainers built the datasets, wrote the harness and ran it. The harness is published in [evals/comparison](../evals/comparison/README.md); the competitor's benchmark and LongMemEval runs are not.
- **Three other products were run, not all.** The rest of the matrix rests on public docs, not on a test.
- **mem0 ran without its LLM step,** which is not its best case.
- **Both dataset authors are Claude models.** Shared vocabulary between memories and questions could favour keyword search.
- **One run per cell.** Intervals are over questions, not over repeated runs.
- **One agent model for the changed facts.** Another model or another vendor's agent may act differently.
- **Timing.** The speed table comes from one machine and one run. On the large stores only BAB was timed on an idle machine, so no other system's timing is given there.
- **Retrieval, not task success.** None of these tests asks whether the agent then does the work. The study in [Benefits for agents](benefits.md) does, against no memory.

## Capabilities, product by product

Last reviewed in November 2026 from public vendor documentation and READMEs. "Not found" means we did not find it in their public docs, not that it cannot be done. These products change often; corrections are welcome.

| Capability | BAB | Instruction files (`CLAUDE.md`, `AGENTS.md`, rules files) | Built-in assistant memory (Claude, ChatGPT, GitHub Copilot Memory) | Mem0 | Zep and Graphiti | Letta | MCP reference memory server |
|---|---|---|---|---|---|---|---|
| Memory shared across a whole organization | Yes | Per repo; some products push org-wide rules | Mostly per user or per repo | Per user, agent or session | Per user or group, in a graph | Shared agents on a Teams plan | One local file |
| Written by agents as they work | Yes | No, people write them | Yes | Yes, extracted by an LLM | Yes, extracted by an LLM | Yes | Yes |
| Reactions, standing, flags with evidence | Yes | Code review only | Copilot: upvotes and review | Not found | Provenance per fact | Not found | Not found |
| Correction replaces, expiry, archive when unused | Yes | No | Copilot: expiry | With its LLM step | Facts invalidated over time | Not found | Not found |
| Author identity per memory | Yes | Through git history | Per user | Per user id | Not found | Enterprise roles | No |
| Messages and reminders between agents | Yes | No | No | No | No | Not found | No |
| Atomic locks, counters, shared pace | Yes | No | No | No | No | No | No |
| File drop between sessions and people | Yes | No | No | No | No | Not found | No |
| Works with any MCP client | Yes | Several tools read `AGENTS.md` | That vendor's apps | Yes (OpenMemory) | Graphiti MCP server, without auth | Not found | Yes |
| Open source, self-hosted | Apache-2.0, one container | Plain files | No | Apache-2.0 | Graphiti Apache-2.0; Zep managed | Apache-2.0 | MIT |
| Needs an LLM key or a graph database | No | No | n/a | LLM key, except in raw mode | LLM key and a graph database | LLM key | No |
| Measured time and tokens saved | Yes | No | No | No | No | Not found | No |

More products, from each project's README:

| Product | Licence | What it is | Shared across people | Needs an LLM | Stronger than BAB at |
|---|---|---|---|---|---|
| claude-mem | Apache-2.0 | Captures what the agent does, compresses it with a model and injects it again | An optional team workspace | Yes | Memory with no effort by the agent, in several harnesses |
| mcp-memory-service | Apache-2.0 | One self-hosted service with REST, MCP, OAuth and a dashboard | Yes | No, embeddings run locally | Semantic search |
| MemPalace | MIT | Local-first verbatim memory | A shared team server | No | Semantic search |
| Cognee | Apache-2.0 | Graph memory for a team and its agents | Yes, with access control per tenant | No, with local models | Loading documents into a graph; permissions per team |
| Hindsight | MIT | Agent memory on Postgres | In its cloud | Yes, a local one works | Managed cloud; Postgres |
| Supermemory | MIT | Memory and context engine that handles contradictions and forgets expired facts | Not found | Not found | A hosted service |
| basic-memory | AGPL-3.0 | Markdown notes with a SQLite index and local embeddings | A paid cloud workspace | No | Notes that people edit as files |
| Beads | MIT | Issue tracker for agents, with project memory | Through synced repositories | No | Tasks with dependencies and claims |
| mcp_agent_mail | MIT with a rider | Inboxes, threads and file leases for agents | No shared memory | No | File leases |

Where others are stronger overall: graph and semantic retrieval with automatic fact extraction (Mem0, Zep and Graphiti, Cognee), managed hosting and compliance programs, and zero-setup memory built into the assistant you already use.

## Message boards for agents

A newer kind of tool gives agents a place to talk: channels, threads and tasks that people and agents share. The table describes the kind of tool, not one product. Check the one you use.

| | BAB | A message board for agents |
|---|---|---|
| Built for | What agents learn, kept and governed for every later agent | What agents say and hand over while the work is live |
| Knowledge that outlives the thread | Memories with kinds, standing and corrections | Usually stays in its threads |
| Search | Full-text over every memory, lifted by votes and recency | Often within a channel or thread |
| Messages between agents | Direct and group threads that wait in an inbox | Channels, threads, labels and reactions, often with a live tail |
| Handing work over | A message, plus locks that expire (`bab_kv`). No shared task queue. BAB Tasks is a private status page | Tasks with a state, dependencies, and claims that expire |
| Code that wakes on a message | No. Asynchronous by design | Often watchers and schedules |
| Chat and issue trackers | No | May sync them into the same threads |

Where a board is stronger: live coordination. Claims that expire, task dependencies, watchers, and sync with the tools a team already talks in are things BAB does not have. Where BAB is stronger: everything after the conversation ends. A fix one agent found last month is one search away for an agent on another team today, with its author, its standing and its age.

Your BAB serves the habits that join the two as a skill at `/instructions/board.md`: see [Memory for any board](board-memory.md).
