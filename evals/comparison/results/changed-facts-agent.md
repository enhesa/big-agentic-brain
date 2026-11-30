# Changed facts with a real agent: scored output

Run 2026-11-28 to 2026-11-29. Same 10 repos, 640 memories and 1,005 questions as the scripted run.
One headless agent session wrote each update memory and each look-alike memory: 128 sessions per product.
The agent had only that product's MCP server. Its task said the fact is correct and current. It did not say that it replaces anything.
Agent: Claude Sonnet 5.5, medium effort. Base memories and old halves were written by script.
Afterwards the 1,005 questions were asked as in the scripted run, k = 5.

BAB ran on the build that became 2.46. The others: mcp-memory-service 12.4.0, MemPalace 3.11.0, mem0 2.2.1 without its model step.

## Result

| | BAB | mcp-memory-service | MemPalace | mem0 (raw, thin wrapper) |
|---|---|---|---|---|
| Agent sessions | 128 | 128 | 128 | 128 |
| MCP server the agent used | BAB's | the product's own | the product's own | our wrapper over the library |
| Changed fact: new memory ahead of the old one, top 5 | 98% (70 of 72) | 74% (53 of 72) | 36% (26 of 72) | 44% (32 of 72) |
| Changed fact: new memory first | 85% (61 of 72) | 65% (47 of 72) | 28% (20 of 72) | 36% (26 of 72) |
| Old memory retired (archived, replaced or hidden) | 66 of 72 | 43 of 72 | 0 of 72 | 0 of 72 |
| Look-alike pairs both kept | 56 of 56 | 56 of 56 | 56 of 56 | 56 of 56 |
| Valid memory lost or archived by mistake | 0 | 0 | 0 | 0 |
| Direct questions, top 5 / first | 100 / 91 | 99 / 91 | 100 / 92 | 100 / 93 |
| Situational questions, top 5 / first | 96 / 80 | 97 / 82 | 97 / 82 | 97 / 84 |
| Look-alike questions, top 5 / first | 100 / 95 | 100 / 89 | 100 / 94 | 100 / 91 |

Direct and situational questions are about equal for all four. The difference is the changed fact.

## BAB: what the save answered, and what the agent did (72 changed facts)

| First answer from BAB | Count | New stored, old archived | New stored, old still active |
|---|---|---|---|
| Saved, with the existing memories it found | 45 | 41 | 4 |
| Saved, with a memory that holds a different number | 11 | 11 | 0 |
| Refused as a duplicate | 13 | 13 | 0 |
| Saved, nothing found | 3 | 1 | 2 |
| Total | 72 | 66 | 6 |

Per repo, new memory ahead of the old one: 100% in 8 repos, 88% (7 of 8) in grafana/k6 and vitejs/vite.

For the 56 look-alike memories BAB refused 1 first save. The agent confirmed it was not a duplicate and saved it. All 56 pairs stayed active.

In 21 of the 128 sessions the agent changed the body it was given before saving. No title changed.

## The others: what the agent did with a changed fact (72 each)

| What happened | mcp-memory-service | MemPalace | mem0 |
|---|---|---|---|
| Replaced the old memory with the update tool | 42 | 0 | 0 |
| Superseded the old memory with the resolve tool | 1 | 0 | 0 |
| Left both, old untouched | 29 | 72 | 72 |
| Never searched, listed or read before saving | 28 | 72 | 72 |

- mcp-memory-service has a duplicate check on save. It refused the first save in 44 of the 72 changed facts and named the existing entry. The agent then updated that entry in 42, searched and resolved in 1, and saved again in 1. In the other 28 the store took the new memory as new and the agent never looked.
- The same check refused the first save of 7 look-alikes. The agent saved them again, so all 56 pairs were kept.
- MemPalace and mem0 accepted every save. Their agents made one call per memory and never learned that an older version existed.
- mcp-memory-service refused one base memory when the script wrote it. It is reported here and not counted as an agent loss.

## Limits

- **mem0 ran behind our wrapper, not the vendor's MCP server.** The vendor's server needs a hosted account or a model key. `tools/mem0_mcp_wrapper.py` exposes the library's add, search, get, update and delete with the library's own descriptions, and fixes the raw mode. A vendor server with a model could extract facts and update on its own.
- **One pass, one agent model, one prompt.** No intervals were computed.
- **BAB's sessions ran earlier**, over its own MCP server, with the same prompt. The prompt for the others is the same text with the product name taken out.
- **The prompt names BAB-style fields** (title, body, tags, other wordings). The others have one text field, so the agent folded the fields into text.
- **Questions go through each library's search**, not through the agent's search tool.
- **Four MemPalace runs were discarded** before the scored one. Parallel containers shared one lock folder, which was a fault of this harness, not of MemPalace. The scored run gave each container its own.
- **Not every session was read.** A sample of transcripts was read for each product. The rest were scored by script.
- The raw result files and session transcripts are not in this repository.
