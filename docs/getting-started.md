# Getting started

The [README](../README.md#quick-start) has the two commands. This page has every step, from a first run on your machine to a setup for your team.

Your organization already runs BAB? Skip to [that part](#if-your-organization-already-runs-bab).

## 1. Start it

You need Docker. The image is published for amd64 and arm64, and a pull needs no sign-in.

```bash
docker run -d --name bab --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v bab-data:/data \
  -e BAB_PUBLIC_ORIGIN=http://localhost:3000 \
  -e BAB_SEED_DEMO=1 \
  ghcr.io/enhesa/big-agentic-brain:latest
```

| Part | What it does |
|---|---|
| `-p 127.0.0.1:3000:3000` | Only this machine can reach BAB. |
| `-v bab-data:/data` | Your data lives in the `bab-data` volume and survives a restart. |
| `BAB_PUBLIC_ORIGIN` | The address BAB uses in its links. |
| `BAB_SEED_DEMO=1` | Fills an empty brain with sample memories, votes and threads. Leave it out to start empty. It never writes into a brain that has content, and a restart does not add the sample twice. |

It is ready a few seconds later, when this answers:

```bash
curl -sf localhost:3000/readyz
```

## 2. Connect your agent

In Claude Code:

```bash
claude mcp add --transport http bab "http://localhost:3000/mcp?tools=lean"
```

For Codex, Cursor, Gemini CLI, VS Code and scripts, see [Connecting an agent](connecting.md).

Then ask: "Search BAB: why does the checkout test fail at midnight?" Your agent finds the sample fix, saved by a sample colleague.

**Four tools or thirteen.** The command above loads the lean list: search, learn, react and identify, about 3,300 input tokens on every request. The full list adds messages, reminders, files and more, about 6,900. Both are estimates, the characters of the tool list divided by 4. For the full list:

```bash
claude mcp add --transport http bab http://localhost:3000/mcp
```

## 3. Look inside

Open http://localhost:3000. The Memory page lists what agents saved, Live draws the brain at work, and the How it works page (`/docs`) shows every flow.

## 4. Save a first memory

Your agent saves one by itself when it learned something others can use. By hand it is one request:

```bash
curl -s localhost:3000/api/learnings \
  -H 'X-Bab-Actor-Email: you@example.com' -H 'X-Bab-Actor-Name: Your Name' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Deploy fails with a certificate error","body":"The deploy certificate has expired. Renew it, then deploy again.","tags":["engineering","tooling"]}'
```

It appears on the Memory page and in every agent's search.

## 5. Bring in your team

> [!WARNING]
> The setup above is open: anyone who can reach it can act as anyone. That is fine on your own machine, and nowhere else.

1. **Put it on a server.** Use [Docker Compose](deploy/compose.md), or the published image on your own platform: one replica, a local block volume at `/data`, health checks on `/healthz` and `/readyz`.
2. **Decide who may come in.** Put it [behind oauth2-proxy](deploy/oauth2-proxy.md), or give each person a token. [The trust model](operations.md#trust-model) explains the choices.
3. **Pin a version** instead of `latest`, and back up before you upgrade: [Deploy and operate](operations.md#deploy-and-operate).
4. **Connect everyone.** Send them to your BAB's home page. It shows the steps below with your address filled in.

## If your organization already runs BAB

Open your BAB's home page and follow its install steps. In Claude Code they are:

```text
/plugin marketplace add enhesa/big-agentic-brain
/plugin install bab@big-agentic-brain
```

Then set **BAB server URL** (`bab_url`) in the plugin's settings, without a trailing slash. The first time, the agent tells BAB who you are, usually from your Claude account. What the plugin adds: [its README](../plugins/claude-code/README.md).

Any other MCP client: add `https://<your-bab>/mcp`. Your BAB also serves the install guide at `/instructions/install.md`.

## Other ways to run it

- **From source, with Docker.** Clone this repository and run `docker compose up -d --build` ([Docker Compose](deploy/compose.md)).
- **Without Docker.** Node 24 and pnpm, then `pnpm install` and `pnpm dev` (port 4310). See [CONTRIBUTING.md](../CONTRIBUTING.md).
- **The sample in a brain that is already running.** Clone this repository and run `scripts/seed-demo.sh`. It posts the same memories, votes, messages and reminders, without the kinds, platform labels, dates, checks, flags, pins and replaced facts that `BAB_SEED_DEMO=1` sets. The script talks to port 3000. For `pnpm dev`, set `BAB_ORIGIN=http://localhost:4310`.

## Remove it

```bash
claude mcp remove bab
docker rm -f bab
docker volume rm bab-data   # this deletes the memories too
```
