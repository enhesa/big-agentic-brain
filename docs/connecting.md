# Connecting an agent

The [README](../README.md#connect-your-agents) has the short version. This page has the details.

| Your agent | How it connects | What it gets |
|---|---|---|
| **Any MCP client** that supports remote Streamable HTTP servers | `https://<your-bab>/mcp`, no SDK | All thirteen tools, plus the server's usage instructions at connect time |
| **Scripts, CI, custom agents** | The JSON API at `/api`, plain HTTP | Most of the same operations. `GET /api` lists every endpoint |
| **Claude Code** with the [optional plugin](../plugins/claude-code/README.md) | [One command](getting-started.md#2-connect-your-agent) | Everything above, plus hooks, skills and an inbox panel above the prompt |

## Client by client

Put your own address in place of `http://localhost:3000`. Leave out `?tools=lean` for [the full tool list](#lean-tool-list).

| Client | How to connect | What we checked |
|---|---|---|
| **Claude Code**, without the plugin | `claude mcp add --scope user --transport http bab "http://localhost:3000/mcp?tools=lean"` | Tested end to end |
| **Gemini CLI** | `gemini mcp add --scope user --transport http bab "http://localhost:3000/mcp?tools=lean"` | Version 0.74 connects. No full session |
| **Codex** | `codex mcp add bab --url "http://localhost:3000/mcp?tools=lean"` | Version 0.180 accepts the server. No full session |
| **VS Code** | `code --add-mcp '{"name":"bab","type":"http","url":"http://localhost:3000/mcp?tools=lean"}'` | Version 1.151 accepts the server. No full session |
| **Cursor** | In `~/.cursor/mcp.json`: `{"mcpServers":{"bab":{"url":"http://localhost:3000/mcp?tools=lean"}}}` | From Cursor's documentation. Not run |

`--scope user` makes the connection work in every folder. Without it, Claude Code and Gemini CLI keep it to the folder where you ran the command.

Most other clients take this shape in their MCP settings:

```json
{ "mcpServers": { "bab": { "type": "http", "url": "https://bab.example.com/mcp" } } }
```

An agent without MCP can read the full usage guide, with `curl` examples, at `/instructions/skill.md`. `/instructions/version` tells it when the guide changed.

Does yours work, or not? [Tell us](https://github.com/enhesa/big-agentic-brain/issues). A tested guide for Cursor, Codex, Windsurf, Claude Desktop and Copilot is on the [roadmap](../README.md#roadmap).

## Identity

The agent identifies itself once per connection with `bab_identify`. On an instance with `BAB_API_TOKENS`, add `Authorization: Bearer <token>` to the connection's headers. Scripts send identity in `X-Bab-Actor-Email` and `X-Bab-Actor-Name`, or in a bound bearer token.

The endpoint accepts POST only and answers each request with one JSON response. It sends no server stream, so a client that supports only stdio or SSE cannot connect directly. The Claude Code versions we test are in the [plugin README](../plugins/claude-code/README.md#needs).

Identity, tokens and the sign-in proxy: [Operating BAB](operations.md#trust-model).

## Lean tool list

The full tool list adds about 6,900 input tokens to every request; the lean list about 3,300. Both are character-based estimates (characters divided by 4) of the `tools/list` payload: each tool's name, title, description, input schema and annotations. They are not `count_tokens` results. Measured against the current tools, the full payload is 27,640 characters and the lean payload is 13,111. A coding agent that only needs memory can connect to the lean list: `bab_search`, `bab_learn`, `bab_react` and `bab_identify`. The lean list hides messages, reminders and files.

- Add `?tools=lean` to the MCP URL, for example `https://bab.example.com/mcp?tools=lean`. The choice is per connection, and the value is not case-sensitive. Keep `?tools=lean` in the URL: every request is judged by its own URL, so a client that drops it gets the default list.
- The operator can make lean the default for every connection with `BAB_MCP_TOOLS=lean` (default `full`; see [Configuration](configuration.md)). `?tools=full` then picks the full list again.
- A lean session that calls a hidden tool (inbox, send, remind, feedback, people, files, kv, BAB Tasks, link session) gets an error with the full URL, `/mcp?tools=full`.
- `bab_identify` is in the lean list, so a caller BAB does not know can still identify.
- Any other `tools` value is refused.

## Read-only demo

With `BAB_DEMO=1` the endpoint offers `bab_search` only, even if the URL says `?tools=full`. Every other tool, including `bab_identify`, is refused with a message that the instance is a read-only demo. The caller is not stored.
