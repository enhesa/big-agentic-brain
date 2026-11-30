# Comparison harness

This folder holds what you need to rerun the numbers on [How BAB compares, in detail](../../docs/comparison-detailed.md): BAB against mem0, MemPalace and mcp-memory-service. It has the datasets, the scripts, the method that was fixed before the first scored run, and the scored tables.

The BAB maintainers built the datasets, wrote the scripts and ran them. Read the results as the maintainers' own measurements, not as an independent benchmark. Rerun them, and tell us where you get something different.

## What is here

| Path | What it is |
|---|---|
| `MAPPING.md` | The method, written before the first scored run. Later changes are listed in it. |
| `selection_changes.md` | The one change to the repo selection, made before any question or score existed. |
| `datasets/` | The 10 datasets (`<owner>__<repo>.json`), the source passages (`sources/`), the commits (`head_shas.txt`) and `CHANGES.md`. |
| `tools/` | The runners and scorers. |
| `images/` | Dockerfiles for the rival containers. |
| `results/` | The scored tables as Markdown. |

Each dataset file holds the memories (title, body, tags, aliases) and the questions (type, gold memory, word overlap). A second model wrote the questions from the same passages without seeing the memories. `datasets/sources/` names, for each memory, the file, the lines and the commit it was written from, and nothing else.

The published dataset copies differ from the run copies only by the replacements listed in `datasets/CHANGES.md`: three role mailbox addresses and one pair of first names.

## Which figure comes from which part

| Figure on the comparison page | Script | Data | Table |
|---|---|---|---|
| Finding a saved memory, 10 repos; look-alikes; speed | `run_bab_all.sh`, `run_rivals.sh`, `score10.py` | `datasets/` and the pooled store | `results/tables-10-repos.md`, `results/RESULTS.md` |
| Large stores, 2,000 to 50,000 memories | `make_big_datasets.sh`, `build_images.sh`, `big_run_*.sh`, `big_score.py` | built by the generator | `results/tables-large-stores.md` |
| When a fact changes (real agent) | `run_agent_all.sh`, `run_agent_rivals.sh`, `score_agent.py`, `score_agent_rival.py` | `datasets/` | `results/changed-facts-agent.md` |
| Aliases on save (agent writer) | `aliases_sample.py`, `aliases_all.sh`, `aliases_driver.sh`, `aliases_score.py`, `aliases_extra.py` | `datasets/` | Not published (see below) |

The 10-repo table also holds the BAB modes `default`, `hint`, `supersede` and `text_only` and the per-repo, per-type and paired-interval tables.

## What each run needs

- Docker. BAB runs from its published image, `ghcr.io/enhesa/big-agentic-brain`. The rivals run in `python:3.11-slim` containers with the pinned packages.
- Python 3.11 on the host. The host scripts use the standard library only. Run them with `python -I -X utf8`.
- Bash, curl and git. The scripts run on Linux and macOS. They have not been run on other systems.
- A model only for the agent runs (changed facts, aliases). They call the `claude` command line in headless mode. The model comes from the command line or the `AGENT_MODEL` variable. Put your key in the environment the CLI already reads. The scripts never hold a key.
- Rough model cost in November 2026: about 10 US dollars for one BAB changed-facts run over the 10 repos (128 agent sessions) and about 10 for each rival. The aliases runs took about 15 in total. Set `BENCH_CAP_USD` (rival agent runs) or `ALIASES_CAP` to stop at a limit. The default is no limit.

### Folders

Scripts take their folders from `COMPARISON_WORK`, default `evals/comparison/.work` (git-ignored). Inside it:

- `data/`: the run copies of the datasets, built by `pool_datasets.py`
- `results/`: results of the 10-repo runs
- `big/data` and `big/results`: the large stores and their results
- `repos/`: the source repos, cloned by `make_big_datasets.sh`

`score10.py` also reads `COMPARISON_RESULTS` and writes to `COMPARISON_OUT` when you set them.

## How to rerun

Run every command from `evals/comparison`.

### 1. The 10 repos

```bash
python -I -X utf8 tools/pool_datasets.py
BAB_NAMES="astral-sh__ruff basecamp__handbook cncf__foundation denoland__deno dotnet__aspnetcore grafana__k6 mozilla__inclusion rust-lang__rfcs sourcegraph__handbook vitejs__vite pooled"
bash tools/run_bab_all.sh $BAB_NAMES
for r in mms mempalace mem0; do bash tools/run_rivals.sh $r $BAB_NAMES; done
python -I -X utf8 tools/score10.py
```

`run_bab_all.sh` starts one fresh BAB container per dataset and mode. `run_rivals.sh` starts one throwaway container per rival, installs the pinned package inside it and runs every dataset and both text forms (`full`, `text_only`). The scorer writes `tables.md` and `summary.json` to `.work/out`. Compare `tables.md` with `results/tables-10-repos.md`.

### 2. Large stores

```bash
bash tools/build_images.sh
bash tools/make_big_datasets.sh
export BAB_IMAGE=ghcr.io/enhesa/big-agentic-brain:2.48.1
bash tools/big_run_bab.sh big2k default 44001
bash tools/big_run_rival.sh mem0 big2k full
python -I -X utf8 tools/big_score.py .work/big/results .work/big/data
```

- `make_big_datasets.sh` clones the 10 repos at the commits in `datasets/head_shas.txt`, cuts one memory from each markdown section or comment block, and adds them to the 640 target memories. The distractors have a title and a body only. The generated memories are cut from other projects' text, so they are not published. The generator and the commit list are.
- `big_run_bab.sh` loads a store through BAB's HTTP API. This is the path in the published table. `big_run_bab_bulk.sh` inserts the rows directly into BAB's database inside the container. It skips the duplicate guard. It was used for the checks in the run notes and for the 10,000 and 50,000 stores of the first pass. Loading 50,000 memories through the API takes about 84 minutes.
- `big_run_mempalace_bulk.sh` loads MemPalace in batches with the same ids and chunking as its own save call. It was used for the 50,000 store.
- Sizes: `big2k`, `big5k`, `big10k`, `big50k`. Pass the size and, for BAB, a free port.

### 3. Changed facts, with a real agent

```bash
bash tools/run_agent_all.sh <image> <label> .work/agent 5
bash tools/run_agent_rivals.sh mms main 5
python -I -X utf8 tools/score_agent.py . .work/agent <label>
python -I -X utf8 tools/score_agent_rival.py . .work/rivals-agent/results/main mms
```

Each update and look-alike memory is written by one headless agent session that has only the product's MCP server. The task says the fact is correct and current. It does not say that it replaces anything. The rival run needs the `bab-rivalagent-*` images from `build_images.sh` and the rival data in `.work/rivals-agent/mnt/data` (copy the files from `.work/data`). Set `AGENT_MODEL` and `AGENT_EFFORT` to change the writer. The runs on the comparison page used Claude Sonnet 5.5 at medium effort, and a smaller model for the extra BAB runs.

mem0's own MCP server needs a hosted account or a model key. `tools/mem0_mcp_wrapper.py` is our thin wrapper over the library's add, search, get, update and delete. It is not the vendor's server.

### 4. Aliases

```bash
python -I -X utf8 tools/aliases_sample.py .work/data .work/aliases/sample.json
CUR=ghcr.io/enhesa/big-agentic-brain:2.47.0 A=<image a> B=<image b> bash tools/aliases_driver.sh scripts
```

The first run compared the released 2.47.0 save tool with two candidate builds. The candidate builds are not published. The change that closed the gap shipped in 2.48.0, so a rerun today compares 2.47.0 with the current release.

## Versions

| Product | Version | Notes |
|---|---|---|
| BAB | 2.45.2 (10 repos), 2.46.0 and 2.48.1 (large stores), 2.46 and 2.47.0 (agent runs) | Image digests are in `results/RESULTS.md` and in each raw result file. |
| mem0 | 2.2.1 | Raw mode, no model call. fastembed 0.9.1, qdrant-client 1.20.0, Qdrant local mode. |
| MemPalace | 3.11.0 | chromadb 1.5.9. |
| mcp-memory-service | 12.4.0 | sqlite-vec 0.1.9, its semantic duplicate check left on. |
| Embedder of all three | all-MiniLM-L6-v2 | onnxruntime 1.32.0. |
| Base image | `python:3.11-slim` | Digest in `results/RESULTS.md`. |

## Safety when you run third-party code

- Every rival runs in a throwaway container with no host environment and no keys.
- The large-store rival runs use `--network none`, mount the dataset read-only, the runner read-only and one output folder, and keep the store on tmpfs. The embedding model is baked into the image at build time, so they need no network.
- The 10-repo rival runs mount only the work folder, and the container has network access while it installs the pinned package. Run them behind a firewall if you want no network at all after the install.
- The agent runs for rivals start a container that holds the rival and its store, and a host process that starts the `claude` command line against it through `docker exec`. The container has no published ports and no host mount other than the data folder. It is not network-isolated.
- BAB runs from its published image with its port bound to 127.0.0.1 and `/data` on tmpfs.
- Rival code never sees your key. Only the host process calls the model.

## Where BAB is behind

These are the limits on the comparison page, plus what the full results add.

- **Questions that share no word with the memory.** 19% against mem0's 50% on questions written blind, and 20% against 56 to 84% on reworded one-sentence memories. BAB has no vector search. Aliases close part of it: 31% on the blind questions.
- **First place on small stores.** 1 to 4 points behind on the 10 repos. Only one difference is outside noise: situational first place against mem0 (minus 4, interval minus 7 to 0). On mean reciprocal rank BAB default is first in none of the 10 repos among the four same-information systems.
- **Changed facts without the supersede call.** Saved as plain new memories, BAB default puts the new fact first in 30% of the 72 changes, behind mem0 (51%) and MemPalace (44%). BAB refused 25 of the 72 new memories as duplicates, so the new fact was never stored. In all 25 the first candidate BAB named was the memory being replaced. With `supersedes` on every update it reaches 100%. That is an upper bound.
- **The retry hint has a cost.** On a duplicate refusal, retrying with `supersedes` set to the first candidate fixes those 25. It also archived the partner of 6 look-alike memories, valid facts that differ in scope or value. In one repo, direct hit@5 fell from 100% to 92% for that reason.
- **Memories saved without tags or aliases.** BAB then loses 5 points in the top 5 and 8 on first place on the 10 repos. The loss grows with the store: 4 points at 2,000 memories, 6 at 10,000, 9 at 50,000. The vector systems lose 1 to 3 points. Since 2.48.0 the save tool asks for aliases.
- **A save gets slower as the store grows.** 30 ms on an empty store and about 140 ms between 25,000 and 50,000. mem0 stayed near 88 ms. In the first large-store pass a BAB save reached about 1.2 seconds around 2,500 to 5,000 memories on a busy machine, and a 10,000 load through the API was stopped.
- **The duplicate guard refuses more on a large store.** 5% of saves at 2,000 and 17% at 50,000. How many of those were real duplicates was not checked.
- **A BAB save refused 6 look-alikes as duplicates** of their partner on the 10 repos, so those 6 valid memories are missing in the default mode (look-alike top 5: 95% against 100% for mem0 and MemPalace).
- **BAB replaced an email address in two titles** with "[redacted email]". Bodies were unchanged.
- **No capture without the agent choosing to,** outside the Claude Code hooks.
- **One replica.** No managed cloud, and Postgres is on the roadmap.

## Limits

- **Not independent.** The BAB maintainers built the datasets, wrote the harness and ran it.
- **Three other products were run, not all.** The rest of the matrix rests on public docs, not on a test.
- **mem0 ran without its model step,** which is not its best case. MemPalace and mcp-memory-service were driven through the functions behind their MCP tools, not over MCP, except in the agent runs.
- **Both dataset authors are Claude models.** Shared vocabulary between memories and questions could favour keyword search. The memory authors ran on one model, the question authors on another. A question author was told not to open the memories. That is by instruction, not enforced.
- **One run per cell.** Intervals are bootstraps over questions, not over repeated runs or other repos.
- **Small counts.** 72 changed facts and 53 look-alike questions. Per-repo figures for those two move by 12 to 17 points per question. Some update memories name the change in their text, which helps every system alike.
- **One agent model for the changed facts.** Another model or another vendor's agent may act differently.
- **Timing.** The speed table comes from one machine and one run. BAB was called over HTTP and the rivals in-process, which favours the rivals. The large-store runs ran several containers at once on one machine, so their timings are indications only.
- **Distractors.** A large-store distractor can hold the answer to a question by chance. That counts against every system alike. Distractors are raw sections and comment blocks, longer than the hand-written targets.
- **MemPalace** splits long texts into chunks, so a hit on a chunk of a distractor cannot be mapped back and is scored as not a target.
- **Retrieval, not task success.** None of these tests asks whether the agent then does the work.
- **One question, sent once.** Every search test sends the question as written and scores the first answer. An agent that rewords the question or searches again was not measured, for any system. So the figures for questions that share no word with the memory show the search alone, not an agent using it.
- **Two oddities in the data.** One repo's security policy differs between two files at the recorded commit. The update pair follows one file. Three look-alike items in one handbook have no question, because both halves cite the same passage.

## Left out, and why

- **The competitor's benchmark and the LongMemEval sample.** The first rests on that project's own harness code, which we do not republish. Both ran through scripts that are tied to those harnesses. The figures on the comparison page for them are not reproducible from this folder.
- **Raw result files** (about 160 MB). They are over the size this repository should hold. The scored tables are here. Result files from the agent runs hold the agents' full session notes and the spend per session.
- **Scored output of the aliases runs and of the earlier agent runs.** Those tables mix several builds and candidate images that are not published. The scored output of the agent run on the comparison page is in `results/changed-facts-agent.md`.
- **The generated large-store memories.** They are cut from other projects' text. `make_big_datasets.sh` regenerates them.
- **Authoring scripts** (`assemble.py`, `make_sources.py`, `validate.py`) and the analysis scripts for runs after the merge (`score_post.py`, `losses.py`). They need the unpublished memory and question files, and no figure on the page rests on them.
- **The unused repo.** One repo was dropped before any question existed (`selection_changes.md`). Its memories are in no dataset.
