# bench10 mapping (fixed 2026-11-27, before the first scored run)

Written before any question file existed for the code group and before any system was run on real data. The runners were smoke-tested on a 5-memory fake dataset only (since deleted).

## Data

- 10 repos (`head_shas.txt`), one dataset each, plus one pooled dataset with all memories in one store (ids prefixed with the repo).
- Memories are written in session order (session, then id; pooled: session, repo, id). Old halves of update pairs are written like any other memory, in their earlier session.
- k = 5. Search = the question as written, nothing added. Scoring is by memory id, never by text.
- A fresh store for every (system, configuration, dataset).

## BAB 2.45.2 (`ghcr.io/enhesa/big-agentic-brain:2.45.2`), REST API over HTTP on localhost

- Write: `POST /api/learnings` with `title`, `body`, `tags`, `aliases` in BAB's own fields. No project, repo or other field.
- Search: `GET /api/learnings?q=<question>&limit=5`.
- `default`: updates saved as plain new memories. A 409 duplicate refusal stands (the memory is not stored).
- `hint`: as default, but on a 409 retry once with `supersedes` = the first candidate BAB names.
- `supersede`: update memories are saved with `supersedes` = the old memory, as the dataset records. Upper bound: assumes the agent supersedes every update.
- `text_only`: `title` and `body` only; updates as in default.
- HTTP 429 answers are retried with a pause (rate limit, not a result); the count is reported.

## Rivals (in-process inside a `python:3.11-slim` container, defaults, no tuning, no model key)

- mcp-memory-service 12.4.0 (`[sqlite]` extra): `MemoryService.store_memory(content)` / `retrieve_memories(query, n_results=5)`, sqlite-vec backend, its default ONNX all-MiniLM-L6-v2 embedder, its semantic dedup left on (a refused write stands, as BAB's 409 does).
- MemPalace 3.11.0: `tool_add_drawer(wing="team", room="notes", content)` / `tool_search(query, limit=5)`.
- mem0 2.2.1 raw: `Memory.add(text, infer=False)` / `search(query, top_k=5)`, FastEmbed all-MiniLM-L6-v2, Qdrant local mode. No LLM is called.
- `full`: memory text = title, body, aliases joined with "; ", tags joined with ", ", as paragraphs. `text_only`: title and body. So `full` matches BAB `default` in information, and `text_only` matches BAB `text_only`.
- Updates are saved as plain new memories (the rivals have no supersede call in the path used).
- Hits are mapped back to ids by exact text.
- One process and one fresh store per (dataset, configuration). This differs from the scripts of the earlier competitor-benchmark run: the smoke test showed MemPalace reusing a stale store when two configurations ran in one process. The embedding model cache is shared between runs; stores are not.

## Scores

- `direct`, `situational`, `lookalike`: hit@1, hit@5, MRR (1/rank within the top 5, 0 if absent) for the gold memory.
- `update`: pass when the new memory is in the top 5 and ranked above the old one, or the old one is absent from the top 5.
- Word overlap of a question = share of its content words (lowercased, stop words removed) that occur in the gold memory's title, body, tags or aliases. Thirds are cut on the pooled distribution of non-update questions.
- Bootstrap: 1000 resamples of questions, seed 20261127.

## Changes after seeing scores

None so far. Anything changed later is listed here with the reason.
