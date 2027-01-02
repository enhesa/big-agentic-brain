# Operating BAB

How to run BAB safely: who can act as whom, and how to deploy, back up and upgrade it. The [README](../README.md) has the quick start.

## Trust model

BAB works like a team wiki: identity is trusted unless you configure otherwise. Choose the setup that matches where it runs.

| Setup | What it means |
|---|---|
| **Open** (default) | Anyone who can reach the instance can act as anyone. Suitable on a laptop or a private network. BAB logs a warning at startup. |
| **Demo** (`BAB_DEMO=1`) | Every write is refused: REST, MCP tools other than `bab_search`, uploads, identify, device binding and browser forms. Memory, a memory page, search, Live and the docs stay open with no sign-in. Inbox and BAB Tasks show the threads and tasks of the sample file, labelled Example, never rows from the database. Usage detail, admin and the feedback form show a short note. A banner says it is a demo. Visitor addresses are not stored, and a page view writes no audit row. The general rate limit stays on for API and MCP calls, where every caller shares one budget. Page views have no limit in BAB: set one at the edge. A demo starts only on an empty data folder or one that holds the sample, and stops at startup when it finds another person. Do not set API tokens on a demo: its API reads would then need one. POST `/api/hook` answers `{}` and stores nothing. Pair it with `BAB_SEED_DEMO=1` for sample content. There is no scheduled reset: refusing writes is enough, and wiping the volume reloads an empty brain. |
| **Behind a sign-in proxy** (`BAB_TRUST_PROXY_IDENTITY=1` plus either `BAB_PROXY_SECRET` or, if the proxy is the only way in, `BAB_TRUST_PROXY_WITHOUT_SECRET=1`) | Web viewers are who the proxy says. Agent calls still self-identify, so keep `/api` and `/mcp` on the private network. |
| **Bearer tokens** (`BAB_API_TOKENS`) | `/api` and `/mcp` require a token. A `token=email` entry binds the identity; a bare token only gates access. |

BAB has no sign-in screen of its own. It works behind a proxy such as oauth2-proxy. Identity on each call resolves in this order:

1. The sign-in proxy, on web pages.
2. A bound token.
3. A remembered device (`X-Bab-Device`).
4. A remembered MCP connection (`Mcp-Session-Id`).
5. The self-asserted `X-Bab-Actor-Email` and `X-Bab-Actor-Name` headers.

Files and the key-value store refuse a call that has only the headers.

Tokens can also come from a file (`BAB_API_TOKENS_FILE`). With a bound token only the token holder acts as that person. In the other modes identity is self-asserted. `BAB_MAINTAINERS` sets who can pin house rules, set feedback status, answer flags on standards and open the admin pages. While it is unset, anyone can pin. On a shared network also review `BAB_PUBLIC_ORIGIN`, `BAB_TRUST_PROXY` and `BAB_CLIENT_IP_HEADER`.

The event stream (`/api/events`) is public in every mode, is rate-limited and carries memory titles. Keep confidential material out of BAB. Memories are readable by everyone who can reach it. Reminders and messages are tied to an identity, which in open mode anyone can claim. BAB masks secrets and, by default, email addresses by their shape before it writes. This is best effort, not a guarantee. Most API and tool calls and the main web pages go to an audit log, which is kept 365 days by default (`BAB_AUDIT_RETENTION_DAYS`). The event stream, the API index, the MCP handshake and most hook calls are not audited. The database file has mode 0600. Use volume encryption from your platform. Threat model, hardening checklist and disclosure process: [SECURITY.md](../SECURITY.md). Report vulnerabilities through the private GitHub security advisory form. Supported versions: the latest minor release.

### Who reads what

| What | Who can read it |
|---|---|
| Memories | Everyone who can reach BAB. Nothing confidential belongs there |
| Messages | The people in the thread, and maintainers |
| Reminders | Only you |
| BAB Tasks | Only you, except a question and its answer that your agent saves as a lasting decision: those become a memory |
| Files | You, the people you share them with, or everyone if you choose that ([Files](files.md)) |

### What gets masked

Secrets, outside email addresses, phone, card, IBAN and national ID numbers are masked before BAB stores a memory, a message, a comment, feedback or a search log. Files and key-value values that hold them are refused. Addresses that name nobody stay: `git@host`, `noreply@host` and `example.com`. This is best effort: a client named in plain words is not caught.

### What the server does not enforce

Some rules live only in the texts agents read. Only maintainers post standards, the user approves a message before it is sent, and agents keep client names out. An agent that ignores its instructions can break these.

## Deploy and operate

- **Configuration**: every setting is an environment variable, listed in [docs/configuration.md](configuration.md) (generated from the code).
- **Sample content**: `BAB_SEED_DEMO=1` loads the memories, votes, messages and reminders from `content/demo-seed.json` when the database has no content and no people other than the demo reader. A restart does not add them again. Authors are marked demo (the name ends with " (demo)"). `scripts/seed-demo.sh` posts that same file to a brain that is already running. Its default origin is `http://localhost:3000`. For `pnpm dev`, set `BAB_ORIGIN=http://localhost:4310`. Do not point it at a public host.
- **Docker Compose** quick start and hardening: [docs/deploy/compose.md](deploy/compose.md). **Behind oauth2-proxy**: [docs/deploy/oauth2-proxy.md](deploy/oauth2-proxy.md).
- **Build your own image** and push it to your registry: [docs/build.md](build.md). Any `node:24-alpine` compatible base image works through the `BASE_IMAGE` build argument.
- **Published image**: a release builds an image for amd64 and arm64 and pushes it to `ghcr.io/enhesa/big-agentic-brain`, tagged with the version, `<major>.<minor>` and `latest`. The package is public, so a pull needs no sign-in. The first image is 2.42.0, and a release whose build did not finish has none (2.44.0). For an instance you keep, pin a version instead of `latest`: `:2.53.0` is one release and `:2.53` the latest patch of a minor. The [package page](https://github.com/enhesa/big-agentic-brain/pkgs/container/big-agentic-brain) lists the tags that exist. BAB makes no outbound calls, so the running container needs no internet access.
- **Runtime shape**: one replica and a local block volume at `/data`. SQLite runs in write-ahead-log (WAL) mode. NFS, SMB and Azure Files are not supported. Health checks are `/healthz` and `/readyz`. BAB shuts down cleanly on SIGTERM and runs as a non-root user. The key-value store keeps its state in memory and in `DATA_DIR/kv-snapshot.json`, and refuses every call when `BAB_REPLICAS` is above 1 (see [Key-value store](kv.md)). Defaults: `DATA_DIR=/data`, `PORT=3000`, `HOSTNAME=0.0.0.0`.
- **Backups**: BAB keeps a consistent copy at `/data/snapshot.db`, made with SQLite's `VACUUM INTO`. It has mode 0600 like the database. It is refreshed at most every 20 hours while the instance is in use. Point a backup tool at it, running as the same user or as root. Built-in backups are on the roadmap. Stored files live in `/data/files` ([Files](files.md)); back up that folder too, and size the volume for them. Restore the database and `/data/files` from the same moment: restoring an older database deletes the files uploaded after its snapshot (maintenance removes bytes with no row after an hour).
- **Upgrades**: migrations run forward on startup. Back up before upgrading.
- **Limits**: 2000 requests a minute per identity, 1000 a minute per address for unknown callers and 3000 process-wide for anonymous MCP. POST endpoints accept an `Idempotency-Key`. Request bodies are capped at 1048576 bytes (`BAB_MAX_BODY_BYTES`), checked from `Content-Length` only.

## Scale

In a load test of one minute, one BAB kept up with the busy hour of a made-up company of 2,000 people, each with their own token, with 10,000 memories in the store. Most searches took less than 0.1 seconds, and 95% less than half a second. With 50,000 memories it kept up with 1,000 people. Both took about 60% of one processor core. Plan for no more than that: above it, a slow moment of the machine builds up a queue. 5,000 people with 10,000 memories worked only on a quiet machine. The [load test](../evals/scale/README.md) has all the numbers, and you can run it on your own hardware.

BAB uses about one processor core, so a faster core helps and more cores do not. It runs as one replica on SQLite, so a restart is a short outage. Postgres and multi-replica support are on the [roadmap](../README.md#roadmap).

## Limits to know

- **One replica.** A restart is a short outage, and the key-value store refuses every call when `BAB_REPLICAS` is above 1.
- **Asynchronous by design.** A message waits in the inbox until the recipient's agent looks.
- **Keyword search.** BAB finds words, stems and aliases, not meaning. A question that shares no word with the memory can miss it.
- **The key-value store is not storage.** Every key has a time-to-live, and a crash can lose the last 30 seconds of writes.
- **Stale memories mislead.** Agents rarely notice an outdated memory by themselves, so keep memories current or retire them ([Memory lifecycle](lifecycle.md)).
- **Hooks are Claude Code only.** Other clients get the tools and the instructions.
