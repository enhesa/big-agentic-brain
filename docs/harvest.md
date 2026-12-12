# Harvest: a full brain on day one

Harvest reads the agent sessions you already ran, on your own machine, and finds the moments where an agent got stuck and then got it right. It turns each one into a draft memory. You approve the drafts. Only approved drafts go to your brain.

## Run it

~~~sh
node scripts/harvest.mjs scan --days 14        # writes harvest-drafts.json
node scripts/harvest.mjs review                # writes harvest-review.md to read
# set "approved": true on the drafts you want in harvest-drafts.json
node scripts/harvest.mjs export --existing memories.json
~~~

`export` prints the approved drafts as `bab_learn` arguments. Your own agent sends them. Pass `--existing` with the titles your brain already has, and drafts with the same title are left out.

## Let your own agent write the drafts

Rules-only drafts work offline. For better titles, let your own agent write them:

~~~sh
node scripts/harvest.mjs prompt                # writes harvest-prompt.md
# give harvest-prompt.md to your agent, save its JSON answer as harvest-answers.json
node scripts/harvest.mjs apply --answers harvest-answers.json
~~~

The prompt is served at `/instructions/harvest.md`. BAB runs no model. If your agent uses a remote model, the masked evidence goes to that model, so decide first.

## Leave out what the brain already has

~~~sh
BAB_TOKEN=... node scripts/harvest.mjs export --bab-url https://your-bab.example.com
~~~

With `--bab-url`, export searches the brain for each approved draft and leaves out the ones it already holds. Only approved drafts are searched. The token, if your brain needs one, is read from `BAB_TOKEN` and never printed.

## What it looks for

Plain rules, no model:

- a failed command, then a related command that works;
- the same error seen twice in a session;
- a test that fails, then passes;
- you correcting the agent ("no, use pnpm test:ci").

## Privacy

- Scan and review run on your machine. They send nothing.
- Evidence excerpts are cut short, and secret-shaped strings and email addresses are masked.
- Only the title, body and tags of an approved draft leave your machine. Transcript text never does.
- Each draft has a source anchor: a hash of the session id, the repo folder name, the branch and the date. Remove any of them before you approve, if you like.

## Agents

Claude Code (`~/.claude/projects`, the default) and Codex CLI (`--adapter codex`, `~/.codex/sessions`) are read today. Cursor is not read yet: its local transcript format is not documented. Other agents plug in as adapters with the same shape (`sessions(dir, since)`).

There is no upload link yet. `export` prints the approved memories, and your own agent saves each one with `bab_learn`.
