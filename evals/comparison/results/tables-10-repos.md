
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
