# bench10: BAB and three rivals on 10 open-source repos

Run 2026-11-27 on one machine. No rival was installed outside a throwaway container.

## What the data shows

All figures are means over the 10 repos unless marked. "BAB default" and the rivals' "full" configuration get the same information (title, body, tags, aliases), so they are the fair pair. Full tables with n per cell are at the end.

| | BAB default | BAB supersede (upper bound) | BAB hint | mem0 raw full | MemPalace full | mcp-memory-service full |
|---|---|---|---|---|---|---|
| Direct questions, hit@5 | 99% | 100% | 98% | 100% | 100% | 99% |
| Direct questions, hit@1 | 90% | 91% | 89% | 93% | 92% | 91% |
| Situational questions, hit@5 | 96% | 97% | 95% | 98% | 97% | 98% |
| Situational questions, hit@1 | 80% | 81% | 80% | 84% | 82% | 82% |
| Look-alike questions, hit@5 (n=53) | 95% | 95% | 100% | 100% | 100% | 91% |
| Changed facts: new one served first (n=72) | 30% | 100% | 65% | 51% | 44% | 17% |
| Pooled store (640 memories), situational hit@5 | 93% | 93% | 91% | 96% | 95% | 95% |
| Search latency, median ms | 25 | 24 | 26 | 37 | 137 | 66 |

1. **Finding the right memory: no measurable gap.** On direct and situational questions BAB default is within 0 to 2 points of every rival on hit@5, and every paired 95% interval includes 0. All four systems are near the ceiling (96 to 100%), so this dataset cannot separate them on hit@5.
2. **Ranking it first: BAB is slightly behind.** On hit@1 BAB default trails by 1 to 4 points. Only one difference is outside noise: situational hit@1 against mem0 (minus 4, interval minus 7 to 0). On MRR BAB default is never first in any of the 10 repos among the four same-information systems; mem0 is first in 5, MemPalace in 3, mcp-memory-service in 2.
3. **Changed facts are where the systems differ most.**
   - BAB supersede: 100% in all 10 repos. No rival configuration comes close (best 51%). This is an upper bound: it assumes the agent passes `supersedes` on every update.
   - BAB default: 30%, behind mem0 (51%, difference minus 21, interval minus 35 to minus 6) and MemPalace (44%), ahead of mcp-memory-service (17%).
   - The reason for 30%: BAB refused 25 of the 72 update memories as duplicates (HTTP 409), so the new fact was never stored. In all 25 the first candidate BAB named was exactly the memory being replaced.
   - BAB hint (retry the 409 with `supersedes` = first candidate): 65%. It fixes those 25. The other 47 updates were stored as plain new memories without a refusal, and there the old memory often still ranks first.
4. **The hint retry has a cost.** BAB also refused 6 look-alike memories as duplicates of their partner (for example "Mid-level reaches Senior within 2 years" against "Junior reaches Senior within 4 years"). In default those 6 valid memories are simply missing (look-alike hit@5 95%). In hint they are saved, but the partner, a different and still valid fact, is archived: 6 wrong supersedes in 640 writes. Direct hit@5 in basecamp/handbook falls from 100% to 92% for that reason.
5. **Tags and aliases matter to BAB more than to the rivals.** With title and body only, BAB drops 5 points on situational hit@5 (96% to 91%, interval 3 to 7) and is then 4 to 6 points behind each rival's text-only run (all intervals exclude 0). The vector systems lose 1 to 3 points without tags and aliases.
6. **Wording.** In the third of questions that share the fewest words with their memory, BAB default scores 94% hit@5 against 95 to 96% for the rivals. For the 52 questions with under 20% word overlap: BAB default 83%, mem0 85%, MemPalace 85%, mcp-memory-service 90%; BAB text-only 67%. Only 7 of 1,005 questions share no content word with their memory.
7. **Business against code repos:** no pattern. BAB default scores 97% (business) and 96% (code) on situational hit@5; the rivals are within 2 points of that in both groups.
8. **One store with all 10 repos (640 memories):** the order does not change. Situational hit@5: BAB default 93%, rivals 95 to 96%; hit@1: BAB 75%, rivals 77 to 79%. Update pass: BAB default 29%, supersede 100%.
9. **Speed:** BAB is the fastest on both write (median 28 ms) and search (25 ms), although it is called over HTTP into a container and the rivals in-process. mem0 37 ms, mcp-memory-service 66 ms, MemPalace 137 ms per search.
10. **Other write behaviour.** BAB replaced an email address in two titles with "[redacted email]" (the security contact addresses of two repos); bodies were unchanged. No question returned an empty result in any BAB run. mcp-memory-service refused more writes than BAB with its own semantic dedup: 54 of 640 (45 update memories, 8 look-alikes, 1 other), which is why it is last on changed facts and look-alikes. mem0 and MemPalace refused nothing.

Against the first run (one small dataset written by a competitor): there BAB found 68% in the top 5 and 20% on reworded questions. On these 10 repos the same BAB version finds 96 to 99%, level with the vector systems. The first run's wide paraphrase gap does not appear here; the two things that do repeat are the low default score on changed facts and the 100% score when updates are superseded.

## Method

- **Repos.** Drawn with seed 20261127 from a verified pool (the pool file is not published): 5 business (handbooks, policy, governance) and 5 code. One change: `meilisearch/meilisearch` was replaced by the first code reserve `grafana/k6` before any question or score existed, because its maintainers ask agents not to engage with the repo (`../selection_changes.md`).

| Repo | Group | Commit | Memories stored | Base facts | Update pairs | Look-alike pairs | Questions direct / situational / look-alike / update |
|---|---|---|---|---|---|---|---|
| astral-sh/ruff | code | c05df9647f | 64 | 50 | 7 | 5 | 45 / 45 / 5 / 7 |
| basecamp/handbook | business | c9536061f2 | 60 | 46 | 7 | 6 | 40 / 40 / 3 / 7 |
| cncf/foundation | business | 181a1d2ae9 | 64 | 50 | 7 | 6 | 44 / 44 / 6 / 7 |
| denoland/deno | code | ddbb500486 | 66 | 50 | 8 | 5 | 45 / 45 / 5 / 8 |
| dotnet/aspnetcore | code | ba2a258497 | 62 | 50 | 6 | 5 | 45 / 45 / 5 / 6 |
| grafana/k6 | code | 14c4018eb6 | 66 | 50 | 8 | 5 | 45 / 45 / 5 / 8 |
| mozilla/inclusion | business | 5e612f24d5 | 64 | 50 | 7 | 6 | 44 / 44 / 6 / 7 |
| rust-lang/rfcs | business | 34360006f3 | 64 | 50 | 7 | 6 | 44 / 44 / 6 / 7 |
| sourcegraph/handbook | business | 5752928b21 | 64 | 50 | 7 | 6 | 44 / 44 / 6 / 7 |
| vitejs/vite | code | 7d0c054f41 | 66 | 50 | 8 | 6 | 44 / 44 / 6 / 8 |

  Total: 640 memories, 1,005 questions (440 direct, 440 situational, 53 look-alike, 72 update). Full shas: `../datasets/head_shas.txt`.
- **Two-author protocol.** Author A wrote the memories from specific passages (title, body, tags, aliases, and the passage as source). Update pairs are real changes found in git history, the old half checked with `git show` at an old commit. A script (`make_sources.py`, not published) then wrote a file per repo holding only id, kind, path, lines and commit. Author B, a separate session that was told never to open the memories, read those passages and wrote the questions: per base fact one direct and one situational question, one per update (asking for the state today), one per look-alike. Both files were checked by `validate.py` (not published). Median word overlap between a question and its memory: direct 0.67, situational 0.38.
- **Systems.** BAB 2.45.2, `ghcr.io/enhesa/big-agentic-brain@sha256:1c79dc58f42a02a047ca0876dead14258fd0d3de475c1206636df055cc85dc72`, REST API. mcp-memory-service 12.4.0 (sqlite-vec 0.1.9), MemPalace 3.11.0 (chromadb 1.5.9), mem0 2.2.1 raw, no LLM (fastembed 0.9.1, qdrant-client 1.20.0), each from PyPI with defaults inside `python@sha256:61e01f72680f86a5279ad510818ab7b2ee9f049822589d4e34e33e044360356c` (3.11-slim), onnxruntime 1.32.0. All three rivals embed with all-MiniLM-L6-v2. Full package lists come from `pip freeze` in each run.
- **Runs.** 110: every system and configuration on each of the 10 datasets and on the pooled one, fresh store each time, memories written in session order, k=5, the question as written, scored by memory id. The mapping was fixed in `../MAPPING.md` before the first scored run and was not changed afterwards.
- **Added after the first scoring pass** (analysis only, no run or metric changed): the head-to-head table of the four same-information configurations, the paired-difference tables, the refused-writes table, and the under-20%-overlap figures in point 6.
- **Scripts:** `tools/` (pool_datasets, run_bab10, run_rival10, run_rivals.sh, run_bab_all.sh, score10). The raw result files are not in the repository. Tables: `tables-10-repos.md`. The scripts that wrote and checked the datasets (validate, make_sources, assemble) are not published.

## Limits

- Memories and questions were written by the same model family (Claude). The memory authors ran on Fable 5.2 (after a first few minutes on Sonnet 5.5, restarted when the session model was switched), the question authors on Sonnet 5.5.
- Blindness of the question author is by instruction, not enforced. Both question authors report they never opened the memories.
- Update pairs are few per repo (6 to 8, 72 in all), and look-alike questions fewer (53). Per-repo figures for those two types move by 12 to 17 points per question.
- Some update memories name the change in their text ("now", "raised from 30"), and a few update questions hint that something changed. That helps every system alike.
- Stores are small: 60 to 66 memories per repo and 640 pooled. hit@5 is near 100% for everyone, so the dataset separates the systems only on hit@1, on changed facts and on duplicates. It says nothing about a store of tens of thousands of memories.
- Each configuration was run once. Intervals are bootstraps over questions, not over repeated runs or other repos.
- mem0 was run raw, without its LLM extraction step, which is not how it is marketed. MemPalace and mcp-memory-service were driven through the functions behind their MCP tools, not over MCP.
- 3 look-alike items in basecamp/handbook have no question: both halves cite the same passage, so the question author could not tell them apart.
- dotnet/aspnetcore contradicts itself on where to report security issues (two files disagree at HEAD); the update pair follows `SECURITY.md`.
- Latency: BAB over HTTP on localhost into a Docker container; rivals in-process inside a container whose work directory is a Windows mount (stores themselves on tmpfs). Same machine, 32 vCPU, other jobs running.

## Tables

### Type: direct (mean over the 10 repo runs; bootstrap over questions)

| system:config | repos | n questions | hit@5 mean of repos | min | max | 95% CI (questions) | hit@1 mean | MRR mean |
|---|---|---|---|---|---|---|---|---|
| bab:default | 10 | 440 | 99% | 98% | 100% | 98% to 100% | 90% | 0.94 |
| bab:hint | 10 | 440 | 98% | 92% | 100% | 96% to 99% | 89% | 0.93 |
| bab:supersede | 10 | 440 | 100% | 98% | 100% | 99% to 100% | 91% | 0.95 |
| bab:text_only | 10 | 440 | 99% | 96% | 100% | 98% to 100% | 88% | 0.93 |
| mem0:full | 10 | 440 | 100% | 98% | 100% | 99% to 100% | 93% | 0.96 |
| mem0:text_only | 10 | 440 | 99% | 98% | 100% | 99% to 100% | 91% | 0.95 |
| mempalace:full | 10 | 440 | 100% | 98% | 100% | 99% to 100% | 92% | 0.96 |
| mempalace:text_only | 10 | 440 | 99% | 98% | 100% | 98% to 100% | 90% | 0.94 |
| mms:full | 10 | 440 | 99% | 98% | 100% | 98% to 100% | 91% | 0.95 |
| mms:text_only | 10 | 440 | 99% | 98% | 100% | 98% to 100% | 87% | 0.92 |

### Type: situational (mean over the 10 repo runs; bootstrap over questions)

| system:config | repos | n questions | hit@5 mean of repos | min | max | 95% CI (questions) | hit@1 mean | MRR mean |
|---|---|---|---|---|---|---|---|---|
| bab:default | 10 | 440 | 96% | 93% | 100% | 95% to 98% | 80% | 0.87 |
| bab:hint | 10 | 440 | 95% | 91% | 100% | 93% to 97% | 80% | 0.86 |
| bab:supersede | 10 | 440 | 97% | 93% | 100% | 95% to 98% | 81% | 0.87 |
| bab:text_only | 10 | 440 | 91% | 84% | 100% | 88% to 94% | 72% | 0.80 |
| mem0:full | 10 | 440 | 98% | 91% | 100% | 96% to 99% | 84% | 0.90 |
| mem0:text_only | 10 | 440 | 95% | 89% | 100% | 93% to 97% | 79% | 0.86 |
| mempalace:full | 10 | 440 | 97% | 89% | 100% | 95% to 98% | 82% | 0.88 |
| mempalace:text_only | 10 | 440 | 96% | 89% | 100% | 93% to 97% | 76% | 0.84 |
| mms:full | 10 | 440 | 98% | 93% | 100% | 96% to 99% | 82% | 0.89 |
| mms:text_only | 10 | 440 | 97% | 93% | 100% | 95% to 98% | 80% | 0.87 |

### Type: lookalike (mean over the 10 repo runs; bootstrap over questions)

| system:config | repos | n questions | hit@5 mean of repos | min | max | 95% CI (questions) | hit@1 mean | MRR mean |
|---|---|---|---|---|---|---|---|---|
| bab:default | 10 | 53 | 95% | 83% | 100% | 87% to 100% | 91% | 0.93 |
| bab:hint | 10 | 53 | 100% | 100% | 100% | 100% to 100% | 96% | 0.98 |
| bab:supersede | 10 | 53 | 95% | 83% | 100% | 87% to 100% | 91% | 0.93 |
| bab:text_only | 10 | 53 | 97% | 83% | 100% | 91% to 100% | 90% | 0.93 |
| mem0:full | 10 | 53 | 100% | 100% | 100% | 100% to 100% | 91% | 0.96 |
| mem0:text_only | 10 | 53 | 100% | 100% | 100% | 100% to 100% | 89% | 0.95 |
| mempalace:full | 10 | 53 | 100% | 100% | 100% | 100% to 100% | 95% | 0.97 |
| mempalace:text_only | 10 | 53 | 100% | 100% | 100% | 100% to 100% | 91% | 0.96 |
| mms:full | 10 | 53 | 91% | 80% | 100% | 83% to 98% | 83% | 0.87 |
| mms:text_only | 10 | 53 | 93% | 80% | 100% | 85% to 98% | 83% | 0.88 |

### Type: update (mean over the 10 repo runs; bootstrap over questions)

| system:config | repos | n questions | update pass, mean of repos | min | max | 95% CI (questions) |
|---|---|---|---|---|---|---|
| bab:default | 10 | 72 | 30% | 17% | 57% | 21% to 42% |
| bab:hint | 10 | 72 | 65% | 50% | 86% | 54% to 76% |
| bab:supersede | 10 | 72 | 100% | 100% | 100% | 100% to 100% |
| bab:text_only | 10 | 72 | 34% | 12% | 62% | 25% to 46% |
| mem0:full | 10 | 72 | 51% | 17% | 71% | 40% to 62% |
| mem0:text_only | 10 | 72 | 51% | 17% | 75% | 39% to 64% |
| mempalace:full | 10 | 72 | 44% | 0% | 86% | 33% to 56% |
| mempalace:text_only | 10 | 72 | 37% | 14% | 62% | 28% to 49% |
| mms:full | 10 | 72 | 17% | 0% | 29% | 8% to 25% |
| mms:text_only | 10 | 72 | 21% | 0% | 33% | 12% to 31% |

### Per repo, direct hit@5

| system:config | astral-sh__ruff | basecamp__handbook | cncf__foundation | denoland__deno | dotnet__aspnetcore | grafana__k6 | mozilla__inclusion | rust-lang__rfcs | sourcegraph__handbook | vitejs__vite |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 100% (n=45) | 100% (n=40) | 100% (n=44) | 98% (n=45) | 98% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 98% (n=44) |
| bab:hint | 100% (n=45) | 92% (n=40) | 98% (n=44) | 98% (n=45) | 98% (n=45) | 100% (n=45) | 98% (n=44) | 98% (n=44) | 100% (n=44) | 98% (n=44) |
| bab:supersede | 100% (n=45) | 100% (n=40) | 100% (n=44) | 98% (n=45) | 98% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 100% (n=44) |
| bab:text_only | 100% (n=45) | 98% (n=40) | 98% (n=44) | 96% (n=45) | 98% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 98% (n=44) |
| mem0:full | 100% (n=45) | 100% (n=40) | 100% (n=44) | 98% (n=45) | 98% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 100% (n=44) |
| mem0:text_only | 100% (n=45) | 100% (n=40) | 98% (n=44) | 98% (n=45) | 98% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 100% (n=44) |
| mempalace:full | 100% (n=45) | 100% (n=40) | 98% (n=44) | 98% (n=45) | 100% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 100% (n=44) |
| mempalace:text_only | 100% (n=45) | 98% (n=40) | 98% (n=44) | 98% (n=45) | 100% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 100% (n=44) |
| mms:full | 98% (n=45) | 100% (n=40) | 98% (n=44) | 98% (n=45) | 100% (n=45) | 100% (n=45) | 100% (n=44) | 100% (n=44) | 100% (n=44) | 100% (n=44) |
| mms:text_only | 100% (n=45) | 100% (n=40) | 98% (n=44) | 98% (n=45) | 100% (n=45) | 100% (n=45) | 100% (n=44) | 98% (n=44) | 100% (n=44) | 100% (n=44) |

### Per repo, situational hit@5

| system:config | astral-sh__ruff | basecamp__handbook | cncf__foundation | denoland__deno | dotnet__aspnetcore | grafana__k6 | mozilla__inclusion | rust-lang__rfcs | sourcegraph__handbook | vitejs__vite |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 98% (n=45) | 100% (n=40) | 100% (n=44) | 93% (n=45) | 96% (n=45) | 93% (n=45) | 98% (n=44) | 93% (n=44) | 93% (n=44) | 100% (n=44) |
| bab:hint | 98% (n=45) | 92% (n=40) | 98% (n=44) | 93% (n=45) | 96% (n=45) | 93% (n=45) | 95% (n=44) | 91% (n=44) | 95% (n=44) | 100% (n=44) |
| bab:supersede | 100% (n=45) | 100% (n=40) | 100% (n=44) | 93% (n=45) | 96% (n=45) | 93% (n=45) | 100% (n=44) | 93% (n=44) | 95% (n=44) | 100% (n=44) |
| bab:text_only | 93% (n=45) | 90% (n=40) | 95% (n=44) | 89% (n=45) | 91% (n=45) | 91% (n=45) | 91% (n=44) | 84% (n=44) | 86% (n=44) | 100% (n=44) |
| mem0:full | 98% (n=45) | 100% (n=40) | 100% (n=44) | 98% (n=45) | 93% (n=45) | 100% (n=45) | 98% (n=44) | 98% (n=44) | 91% (n=44) | 100% (n=44) |
| mem0:text_only | 96% (n=45) | 98% (n=40) | 100% (n=44) | 93% (n=45) | 91% (n=45) | 100% (n=45) | 95% (n=44) | 93% (n=44) | 89% (n=44) | 98% (n=44) |
| mempalace:full | 96% (n=45) | 100% (n=40) | 98% (n=44) | 93% (n=45) | 89% (n=45) | 100% (n=45) | 100% (n=44) | 95% (n=44) | 98% (n=44) | 100% (n=44) |
| mempalace:text_only | 96% (n=45) | 100% (n=40) | 95% (n=44) | 91% (n=45) | 93% (n=45) | 98% (n=45) | 100% (n=44) | 93% (n=44) | 89% (n=44) | 100% (n=44) |
| mms:full | 96% (n=45) | 100% (n=40) | 100% (n=44) | 93% (n=45) | 96% (n=45) | 98% (n=45) | 98% (n=44) | 98% (n=44) | 98% (n=44) | 100% (n=44) |
| mms:text_only | 98% (n=45) | 98% (n=40) | 98% (n=44) | 93% (n=45) | 98% (n=45) | 98% (n=45) | 98% (n=44) | 93% (n=44) | 95% (n=44) | 100% (n=44) |

### Per repo, lookalike hit@5

| system:config | astral-sh__ruff | basecamp__handbook | cncf__foundation | denoland__deno | dotnet__aspnetcore | grafana__k6 | mozilla__inclusion | rust-lang__rfcs | sourcegraph__handbook | vitejs__vite |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 100% (n=5) | 100% (n=3) | 83% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 83% (n=6) | 83% (n=6) | 100% (n=6) | 100% (n=6) |
| bab:hint | 100% (n=5) | 100% (n=3) | 100% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 100% (n=6) | 100% (n=6) | 100% (n=6) | 100% (n=6) |
| bab:supersede | 100% (n=5) | 100% (n=3) | 83% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 83% (n=6) | 83% (n=6) | 100% (n=6) | 100% (n=6) |
| bab:text_only | 100% (n=5) | 100% (n=3) | 83% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 100% (n=6) | 83% (n=6) | 100% (n=6) | 100% (n=6) |
| mem0:full | 100% (n=5) | 100% (n=3) | 100% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 100% (n=6) | 100% (n=6) | 100% (n=6) | 100% (n=6) |
| mem0:text_only | 100% (n=5) | 100% (n=3) | 100% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 100% (n=6) | 100% (n=6) | 100% (n=6) | 100% (n=6) |
| mempalace:full | 100% (n=5) | 100% (n=3) | 100% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 100% (n=6) | 100% (n=6) | 100% (n=6) | 100% (n=6) |
| mempalace:text_only | 100% (n=5) | 100% (n=3) | 100% (n=6) | 100% (n=5) | 100% (n=5) | 100% (n=5) | 100% (n=6) | 100% (n=6) | 100% (n=6) | 100% (n=6) |
| mms:full | 100% (n=5) | 100% (n=3) | 83% (n=6) | 100% (n=5) | 80% (n=5) | 100% (n=5) | 83% (n=6) | 83% (n=6) | 100% (n=6) | 83% (n=6) |
| mms:text_only | 100% (n=5) | 100% (n=3) | 83% (n=6) | 100% (n=5) | 80% (n=5) | 100% (n=5) | 83% (n=6) | 83% (n=6) | 100% (n=6) | 100% (n=6) |

### Per repo, update update pass

| system:config | astral-sh__ruff | basecamp__handbook | cncf__foundation | denoland__deno | dotnet__aspnetcore | grafana__k6 | mozilla__inclusion | rust-lang__rfcs | sourcegraph__handbook | vitejs__vite |
|---|---|---|---|---|---|---|---|---|---|---|
| bab:default | 29% (n=7) | 29% (n=7) | 29% (n=7) | 25% (n=8) | 17% (n=6) | 38% (n=8) | 57% (n=7) | 29% (n=7) | 29% (n=7) | 25% (n=8) |
| bab:hint | 57% (n=7) | 57% (n=7) | 57% (n=7) | 62% (n=8) | 67% (n=6) | 50% (n=8) | 86% (n=7) | 57% (n=7) | 86% (n=7) | 75% (n=8) |
| bab:supersede | 100% (n=7) | 100% (n=7) | 100% (n=7) | 100% (n=8) | 100% (n=6) | 100% (n=8) | 100% (n=7) | 100% (n=7) | 100% (n=7) | 100% (n=8) |
| bab:text_only | 29% (n=7) | 29% (n=7) | 43% (n=7) | 50% (n=8) | 17% (n=6) | 62% (n=8) | 29% (n=7) | 43% (n=7) | 29% (n=7) | 12% (n=8) |
| mem0:full | 71% (n=7) | 57% (n=7) | 43% (n=7) | 50% (n=8) | 17% (n=6) | 62% (n=8) | 43% (n=7) | 71% (n=7) | 71% (n=7) | 25% (n=8) |
| mem0:text_only | 57% (n=7) | 57% (n=7) | 29% (n=7) | 62% (n=8) | 17% (n=6) | 75% (n=8) | 43% (n=7) | 57% (n=7) | 71% (n=7) | 38% (n=8) |
| mempalace:full | 86% (n=7) | 29% (n=7) | 14% (n=7) | 62% (n=8) | 17% (n=6) | 62% (n=8) | 43% (n=7) | 57% (n=7) | 71% (n=7) | 0% (n=8) |
| mempalace:text_only | 57% (n=7) | 14% (n=7) | 14% (n=7) | 62% (n=8) | 17% (n=6) | 50% (n=8) | 43% (n=7) | 43% (n=7) | 43% (n=7) | 25% (n=8) |
| mms:full | 29% (n=7) | 14% (n=7) | 14% (n=7) | 12% (n=8) | 17% (n=6) | 0% (n=8) | 29% (n=7) | 29% (n=7) | 29% (n=7) | 0% (n=8) |
| mms:text_only | 29% (n=7) | 29% (n=7) | 0% (n=7) | 12% (n=8) | 33% (n=6) | 12% (n=8) | 29% (n=7) | 29% (n=7) | 29% (n=7) | 12% (n=8) |

### Pooled store (all 10 repos in one store): hit@1 / hit@5 / MRR; update = pass share

| system:config | direct | situational | lookalike | update |
|---|---|---|---|---|
| bab:default | 90% / 99% / 0.94 (n=440) | 75% / 93% / 0.82 (n=440) | 89% / 94% / 0.91 (n=53) | 29% (n=72) |
| bab:hint | 89% / 98% / 0.93 (n=440) | 74% / 91% / 0.81 (n=440) | 94% / 100% / 0.97 (n=53) | 64% (n=72) |
| bab:supersede | 90% / 99% / 0.94 (n=440) | 76% / 93% / 0.83 (n=440) | 89% / 94% / 0.91 (n=53) | 100% (n=72) |
| bab:text_only | 85% / 97% / 0.90 (n=440) | 65% / 87% / 0.74 (n=440) | 83% / 96% / 0.89 (n=53) | 36% (n=72) |
| mem0:full | 90% / 99% / 0.94 (n=440) | 79% / 96% / 0.86 (n=440) | 91% / 100% / 0.95 (n=53) | 51% (n=72) |
| mem0:text_only | 85% / 99% / 0.91 (n=440) | 75% / 92% / 0.82 (n=440) | 85% / 100% / 0.92 (n=53) | 50% (n=72) |
| mempalace:full | 90% / 99% / 0.94 (n=440) | 79% / 95% / 0.85 (n=440) | 94% / 100% / 0.97 (n=53) | 43% (n=72) |
| mempalace:text_only | 88% / 99% / 0.93 (n=440) | 72% / 93% / 0.81 (n=440) | 91% / 100% / 0.95 (n=53) | 36% (n=72) |
| mms:full | 89% / 99% / 0.93 (n=440) | 77% / 95% / 0.85 (n=440) | 81% / 91% / 0.86 (n=53) | 15% (n=72) |
| mms:text_only | 82% / 98% / 0.89 (n=440) | 73% / 93% / 0.81 (n=440) | 79% / 92% / 0.86 (n=53) | 19% (n=72) |

### Repos where each system ranks first (ties count for all tied); all configurations compete

| metric | first place in N repos | BAB default's rank by repo (repo order below) |
|---|---|---|
| hit@1 | bab:default 2; bab:hint 2; bab:supersede 2; mem0:full 6; mem0:text_only 1; mempalace:full 4; mms:full 2; mms:text_only 1 | BAB default rank per repo (1 = best, ties share): 3, 7, 3, 8, 1, 7, 2, 4, 6, 1 |
| hit@5 | bab:default 1; bab:supersede 3; mem0:full 6; mem0:text_only 1; mempalace:full 5; mempalace:text_only 2; mms:full 2; mms:text_only 2 | BAB default rank per repo (1 = best, ties share): 2, 1, 2, 2, 2, 7, 5, 6, 6, 6 |
| MRR | mem0:full 5; mem0:text_only 1; mempalace:full 3; mms:text_only 1 | BAB default rank per repo (1 = best, ties share): 5, 8, 2, 9, 3, 7, 3, 6, 6, 4 |
| update | bab:supersede 10 | BAB default rank per repo (1 = best, ties share): 7, 5, 5, 8, 4, 8, 3, 8, 7, 4 |

Repo order: astral-sh__ruff, basecamp__handbook, cncf__foundation, denoland__deno, dotnet__aspnetcore, grafana__k6, mozilla__inclusion, rust-lang__rfcs, sourcegraph__handbook, vitejs__vite

### Business vs code (hit@5; update = pass), mean of repos

| system:config | business direct | business situational | business lookalike | business update | code direct | code situational | code lookalike | code update |
|---|---|---|---|---|---|---|---|---|
| bab:default | 100% | 97% | 90% | 34% | 99% | 96% | 100% | 27% |
| bab:hint | 97% | 94% | 100% | 69% | 99% | 96% | 100% | 62% |
| bab:supersede | 100% | 98% | 90% | 100% | 99% | 96% | 100% | 100% |
| bab:text_only | 99% | 89% | 93% | 34% | 98% | 93% | 100% | 34% |
| mem0:full | 100% | 97% | 100% | 57% | 99% | 98% | 100% | 45% |
| mem0:text_only | 100% | 95% | 100% | 51% | 99% | 96% | 100% | 50% |
| mempalace:full | 100% | 98% | 100% | 43% | 100% | 96% | 100% | 45% |
| mempalace:text_only | 99% | 95% | 100% | 31% | 100% | 96% | 100% | 42% |
| mms:full | 100% | 99% | 90% | 23% | 99% | 96% | 93% | 12% |
| mms:text_only | 99% | 96% | 90% | 23% | 100% | 97% | 96% | 20% |

Overlap cut points (share of question content words found in the gold memory): low < 0.43 <= middle < 0.62 <= high

### hit@5 by word overlap, direct+situational+lookalike pooled over the 10 repos

| system:config | low | middle | high |
|---|---|---|---|
| bab:default | 94% (n=310) | 100% (n=296) | 99% (n=327) |
| bab:hint | 94% (n=310) | 98% (n=296) | 98% (n=327) |
| bab:supersede | 95% (n=310) | 100% (n=296) | 99% (n=327) |
| bab:text_only | 88% (n=310) | 98% (n=296) | 99% (n=327) |
| mem0:full | 96% (n=310) | 100% (n=296) | 100% (n=327) |
| mem0:text_only | 93% (n=310) | 99% (n=296) | 100% (n=327) |
| mempalace:full | 95% (n=310) | 100% (n=296) | 100% (n=327) |
| mempalace:text_only | 94% (n=310) | 99% (n=296) | 100% (n=327) |
| mms:full | 96% (n=310) | 99% (n=296) | 99% (n=327) |
| mms:text_only | 96% (n=310) | 99% (n=296) | 99% (n=327) |

### Latency ms, median / p95, over the 10 repo runs. BAB is called over HTTP (localhost, Docker); rivals in-process in a container.

| system:config | write | search | writes | searches |
|---|---|---|---|---|
| bab:default | 27.6 / 60.3 | 24.9 / 42.2 | 640 | 1005 |
| bab:hint | 29.7 / 68.9 | 25.7 / 44.0 | 640 | 1005 |
| bab:supersede | 28.9 / 60.8 | 24.2 / 41.4 | 640 | 1005 |
| bab:text_only | 27.2 / 59.3 | 25.4 / 43.4 | 640 | 1005 |
| mem0:full | 47.4 / 102.7 | 37.2 / 69.9 | 640 | 1005 |
| mem0:text_only | 54.0 / 129.6 | 37.2 / 79.8 | 640 | 1005 |
| mempalace:full | 156.6 / 277.2 | 137.1 / 236.4 | 640 | 1005 |
| mempalace:text_only | 156.2 / 245.6 | 128.7 / 184.2 | 640 | 1005 |
| mms:full | 66.8 / 161.7 | 66.4 / 135.3 | 640 | 1005 |
| mms:text_only | 68.8 / 153.8 | 69.2 / 130.2 | 640 | 1005 |

### BAB writes, summed over the 11 runs per config (10 repos + pooled)

| config | memories sent | stored | 409 refused | 409 whose first candidate is the memory being replaced | hint retries that superseded the wrong memory | other write errors | altered on read-back | questions with no results | 429 retries |
|---|---|---|---|---|---|---|---|---|---|
| bab:default | 1280 | 1218 | 62 | 50 | 0 | 0 | 4 | 0 | 0 |
| bab:hint | 1280 | 1280 | 62 | 50 | 12 | 0 | 4 | 0 | 0 |
| bab:supersede | 1280 | 1268 | 12 | 0 | 0 | 0 | 4 | 0 | 0 |
| bab:text_only | 1280 | 1246 | 34 | 26 | 0 | 0 | 4 | 0 | 3 |

### Head to head, the 4 same-information configurations only (BAB default vs each rival full). hit@1, hit@5, MRR over direct+situational+lookalike

| metric | first or tied first in N of 10 repos (alone first) | BAB default rank per repo, 1 to 4 |
|---|---|---|
| hit@1 | bab:default 2 (alone 0); mem0:full 6 (alone 4); mempalace:full 4 (alone 3); mms:full 2 (alone 1) | 3, 4, 3, 3, 1, 4, 2, 3, 4, 1 |
| hit@5 | bab:default 3 (alone 0); mem0:full 7 (alone 3); mempalace:full 5 (alone 1); mms:full 3 (alone 0) | 1, 1, 2, 2, 1, 4, 3, 4, 3, 3 |
| MRR | bab:default 0 (alone 0); mem0:full 5 (alone 5); mempalace:full 3 (alone 3); mms:full 2 (alone 2) | 3, 4, 2, 4, 2, 4, 2, 4, 4, 3 |
| update | bab:default 3 (alone 1); mem0:full 7 (alone 3); mempalace:full 5 (alone 2); mms:full 1 (alone 0) | 3, 2, 2, 3, 1, 3, 1, 3, 3, 1 |

### BAB default minus rival full, percentage points, paired bootstrap 95% interval over questions (an interval that includes 0 = no measurable difference)

| rival | direct hit@1 | direct hit@5 | situational hit@1 | situational hit@5 | lookalike hit@1 | update pass |
|---|---|---|---|---|---|---|
| mem0:full | -2 (-6 to +1) | -0 (-1 to +0) | -4 (-7 to -0) | -1 (-3 to +0) | +0 (-11 to +11) | -21 (-35 to -6) |
| mempalace:full | -2 (-5 to +0) | -0 (-1 to +0) | -2 (-5 to +2) | -0 (-2 to +1) | -4 (-13 to +8) | -14 (-26 to -1) |
| mms:full | -1 (-4 to +2) | +0 (-1 to +1) | -2 (-6 to +2) | -1 (-3 to +1) | +9 (+0 to +21) | +14 (+3 to +26) |

### Other paired differences, percentage points (95% interval)

| pair | direct hit@1 | direct hit@5 | situational hit@1 | situational hit@5 | lookalike hit@1 | update pass |
|---|---|---|---|---|---|---|
| bab:text_only minus mem0:text_only | -3 (-6 to -0) | -1 (-2 to +0) | -7 (-10 to -3) | -4 (-6 to -2) | +0 (-11 to +13) | -17 (-29 to -4) |
| bab:text_only minus mempalace:text_only | -2 (-5 to +1) | -1 (-2 to +0) | -4 (-8 to -0) | -4 (-7 to -2) | -2 (-15 to +9) | -3 (-12 to +8) |
| bab:text_only minus mms:text_only | +2 (-2 to +5) | -1 (-2 to +0) | -7 (-12 to -3) | -6 (-8 to -3) | +8 (-4 to +19) | +14 (+1 to +26) |
| bab:default minus bab:text_only | +2 (+0 to +5) | +1 (-0 to +2) | +8 (+5 to +11) | +5 (+3 to +7) | +2 (+0 to +6) | -4 (-15 to +6) |
| bab:supersede minus bab:default | +1 (+0 to +2) | +0 (+0 to +1) | +1 (+0 to +2) | +1 (+0 to +2) | +0 (+0 to +0) | +69 (+60 to +81) |
| bab:hint minus bab:default | -1 (-2 to +0) | -1 (-2 to -0) | -0 (-2 to +1) | -1 (-2 to +0) | +6 (+0 to +13) | +35 (+24 to +46) |

### Writes refused as duplicates, 10 repo runs (640 memories: 72 new halves of update pairs, 56 look-alike second halves). In bab:hint every refusal is retried with supersedes, so nothing stays refused

| system:config | refused | of which update memories | look-alike memories | other |
|---|---|---|---|---|
| bab:default | 31 | 25 | 6 | 0 |
| bab:hint | 31 | 25 | 6 | 0 |
| bab:supersede | 6 | 0 | 6 | 0 |
| bab:text_only | 17 | 13 | 4 | 0 |
| mem0:full | 0 | 0 | 0 | 0 |
| mem0:text_only | 0 | 0 | 0 | 0 |
| mempalace:full | 0 | 0 | 0 | 0 |
| mempalace:text_only | 0 | 0 | 0 | 0 |
| mms:full | 54 | 45 | 8 | 1 |
| mms:text_only | 45 | 38 | 7 | 0 |
