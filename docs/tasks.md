# BAB Tasks

BAB Tasks is a Kanban board for your agents: a private page, `/tasks`, where a person sees what their own agent
sessions are doing: initiatives with progress, open questions with their age, the health of
recurring upkeep, links, and a short log of what was worked on. Agents push the state; the page
only shows it. The log is the person's own record of effort per initiative: what each turn did,
with the server's time, which the person can export.

The page has a Tasks item in the navbar, after Reminders, and no footer entry. The
bab-tasks skill also gives the person the link to the card it works on, `/tasks?card=<id>`.

## Audit skill

The optional `bab-tasks-audit` skill (`plugins/bab-tasks/skills/bab-tasks-audit`, also served at
`/instructions/tasks-audit.md`) syncs the page with reality, by hand or as a nightly scheduled task. It checks
every active or parked card against its evidence (PR, ticket, file, doc), marks finished tasks done with the
evidence in `worked`, and flags questions that events already answered. It closes a project when every task is
done, no question or linked PR is open and nobody wrote to it for 7 days. It never asks whether a card is still
active: an open question moves a card to Needs you, and any patch restarts its 14 days on the page. Quiet and
overdue cards are named in one line on the audit's own card instead. A card that already left the page is
patched only to mark a task done, so it does not come back for a flag. It uses `patch` and changes status only: it
removes nothing but its own outdated flags, parks nothing and never messages anyone. It writes a checklist of every card first and may close only when each card is checked or marked "could not verify" with a reason. Health is green when all cards are checked, amber when some evidence is unverifiable, red when cards are left unchecked. It reads an evidence file named in the task prompt when one is given. A scheduled run ends by patching its own recurring card.

## Opt-in is the plugin

- There is no switch in BAB. Installing the optional `bab-tasks` plugin
  (`plugins/bab-tasks`, its skill also served at `/instructions/tasks.md`) is the
  opt-in: agents publish only with that skill, and the first publish creates the person's Command
  Center. The BAB plugin's own skill only names the tool.
- The plugin has two hooks (`plugins/bab-tasks/hooks/hooks.json`). At every session start, also
  after a context compaction, `tasks-rule.sh` prints one fixed line: load the skill when its text
  is not in context, and publish every turn. A compaction can drop the skill text, and agents then
  stop publishing.
- At the end of every turn, `tasks-stop.sh` reads the local transcript. If the turn since the last
  user prompt made tool calls but no `bab_tasks` `publish` or `patch` that succeeded (`list` and
  `export` do not count), it blocks the stop once and asks the agent to publish. It also blocks
  once when 5 or more tool calls came after the last publish or patch, so the card is likely
  stale; calls that only report back (thread sends, send_to_user, PR watch and links, background
  waits, TaskStop) do not count. A turn
  with no tool calls passes, and so does a second stop in the same turn, so it never loops. Tool
  results, meta lines, compaction summaries and background task notifications do not start a
  turn. It stays quiet for the rest of the session once a "did not publish" block was answered
  without any `bab_tasks` call (the tool is missing, or the person said to leave BAB Tasks alone), or once
  `bab_tasks` replied that BAB Tasks is switched off. It needs only `sh` and `awk`, and on any
  error it lets the turn end. `BAB_TASKS_STOP_HOOK=off` turns it off. Tests:
  `sh plugins/bab-tasks/test/run.sh`.
- Neither hook makes a network call.
- The page has no settings. Deleting, exporting and report-app grants are tool actions the agent
  runs on the person's ask, on the person's own data only (see API).
- `BAB_TASKS=false` switches the feature off for the whole deployment.
- Migration: the old per-person switch columns (`tasks_enabled_at`,
  `tasks_disabled_at` on `users`) stay but are no longer read. Nothing is deleted for
  them: a person who had switched off keeps their data until the normal retention rules apply.

## API

One lib (`lib/tasks.ts`) behind one MCP tool and the REST routes.

| MCP `bab_tasks` action | REST |
| --- | --- |
| `publish` (the whole record, optional `worked`, `size` and `expectSeq`) | `PUT /api/tasks/<id>` |
| `patch` (only what changes in an existing record, optional `worked`, `size` and `expectSeq`; see Patch) | `PATCH /api/tasks/<id>` |
| `list` | `GET /api/tasks` |
| `list` with `state` in `record` (`active`, `parked` or `done`: only those) | `GET /api/tasks` has them all |
| `list` with `id` (one record, owner only; 404 for an unknown id) | `GET /api/tasks/<id>` |
| `remove` (`id`) | `POST /api/tasks/<id>/actions` |
| `backfill_link` (a single-use upload link, see Backfill) | `POST /api/tasks/backfill/<token>` takes the upload |
| `delete_all` (records, log and export grants, cannot be undone) | `POST /api/tasks` `{"action":"delete_all","confirm":true}` (MCP: `"record": {"confirm": true}`) |
| `export` (the person's own log and report apps as JSON) | `POST /api/tasks` `{"action":"export"}` |
| `grant_export` (`id` the app, `level` `aggregate` or `entries`; on MCP in `record`) | `POST /api/tasks` `{"action":"grant_export","id":"<app>","level":"aggregate"}` |
| `revoke_export` (`id` the app) | `POST /api/tasks` `{"action":"revoke_export","id":"<app>"}` |

`POST .../actions` and `POST /api/tasks` take an `Idempotency-Key`. A `PUT` is idempotent
by nature, and so is a `PATCH`: the same change twice is `unchanged: true` the second time. Every action acts on the caller's own data only, and refuses unknown fields.

The v2 actions `comment`, `health` and `clear_question` are gone for agents. Each answers a 400
that names the fix: `worked` on the next publish, `health` as a field of the recurring record, and
leaving an answered question out of the next publish.

The MCP tool declares only `action`, `id` and `record`. Agents send the record, with `worked`, as
one object in `record`. `action` and `id` go beside `record`, not inside it. An `action` inside is
ignored, and so is an `id` when there is one beside `record`; without one, the `id` inside counts, and a
publish or patch without any is a 400. A `record` that is not an object is a 400. Some clients send undeclared fields as strings, so on the MCP path only a numeric string `v`
or `expectSeq` and JSON text for `tasks`, `questions`, `options`, `links`, `answers`, `health` and `source`
are read (`null` clears `health`); text that does not parse is a 400 naming the field. REST stays
strict and refuses a `record` field.

Only a bound identity is served: the BAB plugin's device, the sign-in proxy, or an API token bound
to the person. An identity sent only in headers is refused. The owner of every record is the
resolved identity, never a body field. Nobody can read another person's records or log. Only an answer
sent as a `decision` leaves the page, as a memory (see `answers` below).

## The record

The record format, with every limit, is in the skill: `content/instructions/tasks.md`.
In short:

- `v: 1` is required. Unknown fields are refused with the allowed list. Too long is 400; nothing is
  cut short. Text that looks like a secret or personal data is refused and the field is named.
- The skill asks for a task text of at most 120 characters, a question of 500 and a `worked` line of
  200. The server takes 160, 700 and 300: an agent does not count characters, and a near miss should
  not cost a refused call.
- The MCP tool reads a call by its meaning when only the words differ, because a refused call is
  written again in full. An `id` sent only inside `record` counts, a publish without `v` is
  version 1, and `get` is `list`. An initiative's `status` is its `state`; a task's `title` is its
  `text` and its `state` its `status`; `todo` and `open` are `pending`, `doing` and `active` are
  `in_progress`, `completed` is `done`. A health may be a bare level, checked now (so sending it
  again is a new check, not a replay). Tasks and questions copied from a `list` answer can go back:
  the times on them are ignored and a cleared question stays cleared. The answer as a whole cannot:
  its `seq` may be old. A word that could mean two things, such as `blocked`, is refused by name. REST
  takes the exact names only.
- At most 1000 initiatives and 20 MB per person, 32 KB per record (413), 256 KB per request.
- The server owns every time except `health.checkedAt`: `updatedAt`, `seq`, a question's
  `askedAt` and `clearedAt`, a task's `startedAt` and `finishedAt`, health `receivedAt`, and the
  time of every log entry. Clock skew between machines never shows.
- `expectSeq` that does not match is 409 with the current record, unless the record you send is
  already exactly the current one (a retried request): that is `unchanged: true`, not a 409.
- The MCP tool answers shorter than REST, because an agent pays for every character on each later
  turn (`lib/mcp-answers.ts`). A publish or patch answers `id`, `seq`, `openQuestionIds`, `dismissed`,
  `savedAnswers`, `clearedWithoutAnswer` (with `answerHint`), `unchanged` and `logged: true`. `list` leaves out what is empty or false, a count of no questions, and
  the kind of a project. It counts finished projects (`done`) instead of listing them: they are most of
  a long list and seldom what an agent looks for. It lists them when asked, with
  `"record": {"state": "done"}`, and when all are finished, so an agent does not take the list of someone
  who finished everything for a first use. An empty list of one state says that there are others (`hint`).
  Finished upkeep stays in the list, where a scheduled run looks for its card. With `id` it gives what a
  publish takes, plus `seq`, `updatedAt`, `progress`, `clearedQuestionIds` and what needs attention. The
  text of cleared questions, task times and the list of writers are on REST only.
- A 409 answer includes the current record: merge it and send the publish or patch again. REST returns it as
  `current`; the MCP tool puts it in the error text after `current: `, because an MCP error is text only.
- Publishing the same record again changes nothing (`unchanged: true`): no new `seq` or audit row.
  A new `worked` line on it is still logged, and the REST answer carries its id in `logged`.
- Leaving out `health` on a recurring initiative keeps it; `null` clears it. A `comments` field is
  refused with a pointer to `worked`.
- A question left out of a publish is cleared. The page has no Dismiss any more; a question
  dismissed there earlier stays cleared while the agent sends the same id and text (the answer
  lists it in `dismissed`).
- `answers` keeps what the person said to a question that this call clears, or that is already cleared
  (`lib/task-decisions.ts`, at most 10 per call). It is not part of the stored record.
  - `strength: "decision"` saves a company-wide `decision` memory: the exact words, the question and the
    options. The card is not named in it. The body ends with a hash of the person, the card and the
    question with its text, so a newer decision on the same question replaces the person's own older one,
    never a colleague's and never one on another question that reused the id. `supersedes` may name only a
    decision of the same person. The project of a replaced decision carries over; otherwise the decision
    is company-wide. The person's own log gets the line "Decided, shared with colleagues: ...". Their
    card shows that line for 7 days, however much is logged after it, even if the agent does not say so.
  - `lean`, `one_time` or no `strength` saves no memory. It adds one `note` line to the person's own log.
    A report app that the person gave `entries` can read that line, like the rest of the log.
  - `savedAnswers` in the reply says `company` (with `memoryId`, `url` and what it `supersedes`) or
    `private` per answer. The same answer again saves nothing twice. `skipped` means that this
    answer was saved before and has since been replaced or deleted: a late retry does not bring it back.
  - `clearedWithoutAnswer` in the reply names the questions this call cleared without an answer. Over MCP,
    `answerHint` says how to send it after all, so an agent whose skill is older than `answers` can do it
    too. An answer sent as the hint says stays private.
- `source.link` is deprecated. Any value is accepted, so older agents keep working, and none is
  stored or shown. Links people can open go in `links`. Older records may still hold one; the
  page never renders it.
- Cleared questions are kept 7 days, at most 20 per initiative.
- 300 calls a minute and 100 at once per person, on top of the general limit. All of a person's
  sessions and scripts share this budget.

## Patch

`patch` changes part of an existing record, so a session sends only what changed and two sessions
changing different fields or items never overwrite each other. It reads the stored record, applies
the change and writes it in one transaction.

- A field left out keeps its value; `null` clears a nullable one (`area`, `key`, `cadence`,
  `deadline`, `priority`, `health`, `source`). `v`, `title`, `state` and `kind` cannot be null:
  `null` there is a 400.
- `source` merges field by field: `{ "session": "s-2" }` keeps the stored `machine`.
- A patch that adds an unfinished task, restarts one, or asks a new or reworded question on a `done`
  initiative makes it `active` again, unless the patch sends `state`. Another session may have closed
  it, such as the audit, and a done initiative asks nothing on the page.
- `tasks`, `questions` and `links` are lists of changes. Tasks and questions are matched by `id`,
  links by `url`. A known item is updated with the fields sent, a new one is added at the end (it
  needs every required field), and `{ "id": "x", "remove": true }` (links: `url`) drops one. A
  removed question is cleared, as when a publish leaves it out. Items not named stay as they are.
- The merged record passes the same checks as a publish: limits, unique ids, the secret check on
  every text, and the 32 KB and per-person caps. The log, the server times and `unchanged: true`
  work the same way. A patch is audited as `cc_patch`.
- A patch that adds to a full list (50 tasks, 5 open questions, 20 links) is refused, and the answer
  names what to drop in the same patch: the tasks finished longest ago, the questions open longest,
  the oldest links. The agent sends it again once, without reading the record first. One patch takes
  at most 100 changes per list, so a full list can be dropped and filled again.
- An unknown `id` is 404: a patch never creates an initiative. Publish the whole record first.
- `expectSeq` is optional. Without it, a patch applies to whatever is stored now. With it, a
  mismatch is 409 with the current record, as on publish. The answer carries the new `seq`.
- A session kept from the stored `source` does not count as a writer. Send `source.session` with
  the patch so the session shows as a writer and its questions and log entries carry it.
- Publish stays the per-turn default in the skill. Patch is optional, for changing a few items or
  for not overwriting another session's change.

## The work log

`worked` is one line (200 characters, at most 300, no line break) on what the turn did; `size` is an
optional `small`, `medium` or `large` beside it, never a time estimate. Neither is stored in the
record. The server writes each `worked` line to the log with its own time, the initiative id, title
and key, and the `source` machine and session. It also logs what it sees by itself: a task started
or done, a question asked or cleared, a health level change, a
state change, and `synced` when a backfill upload created the initiative from its `current` state.

Entry ids are stable, so a retry is a no-op. The `worked` entry of a publish is fixed by the `seq`
it produced. On an unchanged record, a line that repeats the session's newest line for that
initiative is not logged again, and the answer gives the same `logged` id. Derived entries are
fixed by their task, question or health and its server time. A 409 logs nothing.

## Backfill from old sessions

A person can fill their log with work done before they used BAB Tasks, from the agent
session transcripts on their own machines. To draft the lines, a masked excerpt of each work block
(at most 4000 characters, with secret-shaped strings, email addresses and backfill links replaced
by `[redacted:<kind>]`) goes to the model endpoint the person configures. Only the one-line
summaries go to BAB, never transcript text. `--no-llm` sends nothing to any model.

1. Keep history. Claude Code deletes transcripts after `cleanupPeriodDays` (default 30). Raise it
   in its settings (for example to 400) now, so there is history to backfill later.
2. Draft, on each machine: `node scripts/cc-backfill.mjs draft --out backfill.json --map map.json`
   from a checkout of this repository. It reads `~/.claude/projects/*/*.jsonl` (timestamps, working
   folder, git branch and the user and assistant text), splits each session into work blocks at
   gaps of more than 30 minutes, and leaves out blocks that ended less than 2 hours ago. It asks
   your own model endpoint for one `worked` line per block: set `BAB_BACKFILL_BASE_URL` (an
   Anthropic Messages compatible endpoint), `BAB_BACKFILL_MODEL`, and `BAB_BACKFILL_API_KEY_ENV`,
   the name of the variable that holds the key. The key is read from that variable only and never
   printed or written. `--no-llm` writes a plain line from the folder name and branch instead.
   Nothing is uploaded in this step.
   The line is the first non-blank `text` block of the answer; thinking and other blocks are
   skipped. The request allows 1024 output tokens, so a model that thinks first still has room.
   An answer with no text block (for example only thinking, stopped at `max_tokens`) is asked
   once more with 4096; if that fails too, the entry gets an `error` naming the stop reason and
   the block types, never any text. An empty answer (the model ended its turn with no text, or
   only blank text) is not an error: the entry gets `skipped` with the reason and is left out. To redo only the failed blocks later, run the same command
   with `--retry-errors` and the same `--out`: it reads that draft, drafts again only the entries
   with an `error` and no line or `include: true` you set by hand (mapping them with the current rules), and keeps every other entry exactly
   as it is, also ones you edited. It does not take `--since`, `--until` or `--settle-hours`.
3. Map. Each block goes to an initiative by the rules in the map file you edit. A rule names an
   `initiative` (and optionally a `title` and `key`) and one or more match fields; it matches when
   all its fields match:
   - `sessionId`: a session id, or a list of them.
   - `titleMatch`: the session title (the custom title, else the AI title, as `sync` reads it),
     a case-insensitive substring, or a regular expression written as `/.../` (also
     case-insensitive). Use it when many sessions run from one folder, so folder and branch
     cannot tell initiatives apart.
   - `cwd` (substring, or a glob with `*`), `repo` (the folder name), `branch` (a regular
     expression).
   - `keys`: ticket-style keys such as `KEY-1` in the branch or the text.

   Precedence: rules with `sessionId` are tried first, then rules with `titleMatch`, then rules
   with `cwd`, `repo` or `branch`, then rules with only `keys`; within each, the first in the file
   wins. (Before 2026-11-04 the first matching rule in file order won, so a `keys` rule above a
   `branch` rule now loses to it.) `--map-from-sync sync.json` adds one last step: a block no
   rule matched goes to the initiative id its session got in a reviewed sync draft (records with
   `include: true` only), with that record's title and key. Sync lists one session per title, so
   a session it left out as a same-titled one is matched by its title (compared as a slug) instead.
   Sync only reads the last `--days` and includes at most `--max`, so for mapping a long backfill
   run it with, for example, `--days 365 --max 100`. A block nothing matches goes to
   `unassigned`; nothing is guessed. The draft also writes `backfill.map-template.json` with the
   folders and branches of unmapped blocks, the keys in those branch names (never keys from
   transcript text) and their session titles, masked like sync text (a title that was masked or
   looks like a secret is left out), so you can add rules and draft again. The draft, the table
   and the template are written for you only (mode 0600, where the file system has modes).
4. Review `backfill.json` and the readable `backfill.md`. Set `include` to false for a line
   you do not want, or edit it. Lines that look like a secret are already set to false with the
   reason in `flagged`.
5. Upload: ask your agent for a backfill link (`bab_tasks` action `backfill_link`), then
   run `node scripts/cc-backfill.mjs upload --draft backfill.json --url "<link>"`, or set the link
   in `BAB_BACKFILL_LINK` and leave out `--url`, which keeps it off the command line and out of
   shell history. `--dry-run` shows what would be sent. The tool refuses redirects on every
   request. Only `id`, `initiative`, `title`, `key`, `worked`, `size`, `at`, `session`
   and `machine` of included lines are sent.

The link:

- is made only for a bound identity, and only the sha256 of its token is
  stored. Entries always land in the log of the person who made it; the upload carries no identity.
- works once, within 15 minutes. It is spent before the body is read, so a refused upload needs a
  new link. At most 20 unused links per person.
- takes at most 2000 entries and 1 MB. The tool sends one batch per link and prints the `--from`
  value to continue with a new link (or pass `--url` more than once).
- is a public path for BAB's API token gate (the token in the path is the credential). A sign-in
  proxy in front of BAB needs `/api/tasks/backfill/` on its own public-path list too. A
  reverse proxy may log the path, so the link is short-lived and single use.

The import:

- Each entry is checked like a `worked` line on publish: one line, at most 300 characters, and
  text that looks like a secret or personal data is refused, naming the field. `at` needs a time
  zone, may be at most 5 minutes in the future and no older than `BAB_TASKS_LOG_DAYS`.
- The server sets `source: "backfill"` and kind `worked`; an entry that sends `source`, `kind` or
  any other field is refused.
- It is idempotent: the stored entry id comes from the entry's own `id` (the tool uses the session
  id and the block start), so uploading the same draft again adds nothing.
- An entry for an initiative you do not have creates a minimal parked record with the entry's
  `title`, within the usual 100 initiative limit. One upload creates at most 20 initiatives.
  Without a title, or over either limit, the entry goes to `unassigned` with the reason in
  `reassigned`. The answer lists accepted, duplicate, refused (with the reason) and created ids.
  A refused entry does not stop the others.
- At most 20000 backfill entries per person. Minting a link is audited (`cc_backfill_link`), and
  so is spending one, with the verified client address, before the body is read
  (`cc_backfill_link_used`), so a spent link whose upload then fails still shows. The import
  itself is audited (`cc_backfill`) with counts only.

Current state (`current`, optional, at most 100 records per upload; a body with only `current`
is valid):

- Each record is `{ id, title, area?, key?, state: "active", tasks?, questions? }`,
  checked exactly like a publish (same id rules, limits and secret checks; ids `backfill`,
  `export` and `unassigned` are reserved; only state `active`). Any field outside that list
  (also `links`), or any invalid record, refuses the whole upload (400).
- Create only: a record whose `id` you already have, or had (it has log entries, or its removal
  is in the audit log), is skipped and counted in `syncSkipped`, so a stale session cannot bring
  back a removed initiative. The live record is never changed. The insert is conditional inside
  the upload's transaction, so a publish racing it is never overwritten.
- A new record is an active project with server times (task `startedAt`/`finishedAt`, question
  `askedAt`, `updatedAt`); client times are not taken. It gets one log entry of kind `synced`
  (source `backfill`) and counts in `syncCreated`. New records share the 20 new initiatives per
  upload with the entries' and the usual 100 initiative and size limits; one over a limit is
  listed in `syncRefused` with the reason. Records are handled before entries, so an entry for a
  synced initiative lands under it. The audit row adds `syncCreated`, `syncSkipped` and
  `syncRefused` counts.

### Sync current sessions

Right after installing the plugin, the page can show what your sessions are doing now, without each
session publishing by hand. On first use, when `list` returns no initiatives, the skill offers this
once. From a checkout of this repository, on each machine:

1. `node scripts/cc-backfill.mjs sync --out sync.json [--days 14] [--max 20] [--map map.json]`. It reads the
   sessions active in the last `--days` days (default 14) from `~/.claude/projects` (or
   `--projects-dir`). Per session it takes the latest state: the last plan (from the plan tool or
   `TodoWrite`: step text and status as last set by those calls), the open question of the last `wrap_up` when it was blocked
   and nothing was answered after it (its ask, with the action labels as options), the session
   title, the repo folder name and the git branch. It writes `sync.json` and a readable `sync.md`
   (mode 0600). It sends nothing and calls no model.
   The desktop app's `wrap_up` checks off the whole plan at the end of every turn, so the tool
   ignores that: a plan reads finished only when the last `wrap_up` recap starts with "Done"
   (as in "Done: ...") and no plan call came after it. A `TodoWrite` list keeps its own statuses.
2. Initiatives: sessions with the same title (compared as a slug) count once (the most recent,
   preferring one with a plan; the others are only counted, before `--map` and grouping). Sessions sharing a Jira-style key, or the same repo and a non-trunk branch, merge into
   one. A `--map` file (the same rules and precedence as for `draft`, with the session title for
   `titleMatch`) wins and names the id. Any other id is the
   slug of the title, as an agent makes a publish id (a-z, 0-9, `-`, at most 40), so a later
   publish by that session with the same id is the same initiative. A clash gets `-2`, `-3`.
3. Review `sync.json` and `sync.md`. Every record is listed with `include` true or false, and
   why: only records with a plan are included, at most `--max` (default 20, the most recent);
   the rest say `left out (no plan)` or `left out (over --max 20)`. Task and question text goes
   through the same masking and secret checks as the log draft; a record that was masked or looks
   like a secret is flagged and has `include: false`. The tool does not judge content: set
   `include` to false for anything personal or not work, true for anything you want.
4. Upload with a backfill link as in step 5 above (`upload --draft sync.json`). Only `id`, `title`,
   `area`, `key`, `state`, `tasks` and `questions` of included records are sent. The server only
   creates: an initiative that already exists on your page is skipped and counted, never changed.

Limits: a session without a plan is left out unless you include it (then it gives a title only);
the state is as of each session's last turn; the tool runs per machine; at most 100 records and 20
new initiatives per upload (so a `--max` over 20 needs a second link for the rest).

## Export

- The person's agent exports their own log with the `export` action (audited `cc_export_own`).
- `BAB_TASKS_EXPORT_APPS` lists report apps as `app=token`; the token carries the export
  scope and nothing else. An app reads `GET /api/tasks/export` with that token as a
  bearer, only for people who granted that app. The person's agent grants or revokes each app
  with `grant_export` and `revoke_export` (audited `cc_export_grant` and `cc_export_revoke`);
  `delete_all` withdraws every grant. Every app read is audited (`cc_export_app`).
- Aggregated by default: counts per initiative and UTC day (`entries`: all log entries; `worked`:
  worked lines only, not imported notes; `backfilled`: entries from a backfill upload; sizes) with
  the initiative's title and key, but no log lines and no session. `detail=entries` returns the
  entries only for people who granted the `entries` level. Every entry, in that export and in the
  person's own export, carries its `source` (`live`, `import` or `backfill`); the page tags
  backfilled lines in each initiative's log. `from` and `to` are dates, at most 400 days apart; the default is the last 92
  days.
- `/api/tasks/export` is a public path for BAB's own API token gate, because the app token
  is the credential. A sign-in proxy in front of BAB has its own public-path list: add the path
  there too, or apps cannot reach it.
- Rate limits: before the token is checked, each client address gets `ANON_RATE_LIMIT_PER_MINUTE`
  (lib/rate-limit.ts) in a bucket of its own, counted only when `BAB_CLIENT_IP_HEADER` is set; then
  each app gets the BAB Tasks token bucket. Over a limit the answer is 429 with `Retry-After: 60`.
- The backfill upload route (`/api/tasks/backfill/<token>`) checks the same per-address
  bucket before the token. Only a wrong or used token spends a process-wide bucket of its own
  (`ANON_GLOBAL_LIMIT_PER_MINUTE`), so a flood of wrong tokens never blocks a good link. Its 429
  carries `Retry-After`.
- `detail=entries` also shares the session and machine name on each entry; the page says so.

## Derived flags

- A question is possibly stale when it is older than 3 days, its initiative is done or parked, or a
  later publish from another `source.session` kept it.
- An active initiative with no write for 14 days is silent: it leaves the page.
- Recurring upkeep is overdue when its health is older than 26 hours (daily, the default), 8 days
  (weekly) or 2 hours (drain). Unknown is never overdue. The skill tells a scheduled or unattended
  run to end every run, clean or failing, with a `patch` of its card's `health` and `worked`, and
  tells whoever creates such a task to name the card `id` in its prompt.
- `priority: paused` hides the initiative's questions and counts nothing as stale or silent. A
  paused record is kept 180 days after its last write, like a parked one.
- The list answer and the page header carry a data-health summary: stale questions, silent
  initiatives, upkeep without health, overdue upkeep. A finished initiative asks nothing, so questions
  left on it are not counted. Each initiative counts in one of the last three at most: a silent one has
  left the page, so it is not counted as overdue too.

## Storage

SQLite is the one store (migration 54): `tasks_initiatives` holds the live records,
`tasks_log` the log, `tasks_export_grants` the person's consent per app, and
`tasks_backfill_links` (migration 55) the sha256 of each backfill link's token. Every
query is keyed by the owner. Each write runs in one transaction from its first read to its last
write, so there is no lease, no snapshot and no need to republish after a restart.

Moving from v2: at start, an existing `DATA_DIR/tasks-snapshot.json` is imported.
Every record is checked as strictly as a new publish, broken ones are dropped and counted in the
log, a record already in SQLite is never overwritten, and v2 comments become `note` log entries at
their own time. The file is never renamed or rewritten. Its sha256 is recorded, so a later start
skips it quietly and it is never imported twice.

Rolling back to v2.19: v2.19 ignores the v54 database and reads the untouched snapshot, so it shows
the state at the v3 release. Everything written in v3 stays in SQLite and is back when v3 returns.
If v2.19 rewrote the snapshot, the next v3 start imports it again: changes made on v2.19 to an
initiative that also exists in SQLite are not imported (agents republish); new initiatives are.

30 days after an import the snapshot is deleted, but only while its sha256 is still the imported
one, so a file rewritten by a rolled-back v2.19 is never deleted before v3 has imported it. A
rollback after that starts empty. A `tasks-snapshot.imported.json` left by an earlier v3
build is deleted after the same 30 days.

The old opt-in switch is two columns on `users`, kept and no longer read.

Retention, one rule each: the page shows active initiatives that are not silent, and a done
project for 14 days after its last write (in the Finished column). Parked, silent, long-done and
done recurring ones are off the page. An agent can still list them, and they stay in the log. Any other record goes
30 days after its last write. A parked or paused one goes after 180 days: it was set aside on purpose, but a backfill also
creates parked records nobody chose, so it is not kept forever. Each `list` item carries
`expiresInDays`, the whole days left before the sweep deletes it. The log
is kept `BAB_TASKS_LOG_DAYS` days (default 400). Cleared questions stay 7 days. Writes
are audited (`cc_publish`, `cc_patch`, `cc_clear`, `cc_remove`, `cc_delete_all`, and the export rows above)
with the person, the initiative id and the result, never the text.

## The page

`app/tasks/page.tsx` renders for the signed-in viewer only, at the app's standard content
width like every other page. The header is one quiet line: title, the last push, and the
data-health chips only when one is not 0 (amber or red). The page has no controls but the
drawer: no switch, menu, delete, download or report-app grants.

- There is no separate questions section. An open question sits on its own card or upkeep row.
- Initiatives: a kanban board of four light columns by status, left to right Needs you, Active,
  Idle, Finished, each headed by its name and count (no separate heading). Empty columns stay. Each
  column scrolls on its own; under 900 px the board has two columns, and on phones the columns stack
  (no inner scroll). Finished shows its 3 newest cards, then "+N more" folds the rest.
- Needs you shows what is asked now. A card whose open questions were all asked over 3 days ago is
  folded below, under "+N asked over 3 days ago" (`askedLongAgo`). The column's count still has it.
  An urgent or high priority card is never folded, and nothing is when every card would be.
- The status is derived on the server (`ccStatusOf`): state done is Finished, whatever its tasks
  and questions say, and its leftover questions ask nothing. Otherwise Needs you (an open
  question), Finished (every task done), Active (a publish under 2 hours ago), else Idle. Paused and
  parked cards are Idle. Inside a column cards sort urgent, high, none, low, paused, then most
  recently updated. The status and the fold are part of the poll stamp, so a card that passes the
  2 hour or the 3 day line moves on its own.
- A card face is the title (2 lines at most, a link to the card), a small progress ring (percent inside)
  and one line: the main task on Active and Idle cards (in progress, else the next pending), none
  on Finished. An overdue deadline adds one small red dot with a tooltip. No chips, ages or lists.
- The board has no actions. People only look; agents do the work, and the person answers a
  question wherever the work happens. Nothing on the page assumes a particular agent tool.
- A Needs you card is the title, the ring and a coloured left edge, no question text. The
  questions, their ages, stale tags and options (plain text, "Options: a · b") are in the
  drawer.
- A click on a card, or Enter on its title, opens a drawer at the right (a native `<dialog>`):
  status, state, priority, key and deadline tags (near and overdue in words, days counted on UTC
  dates), the ring with done/total, every open question, the open tasks with their status icon
  and the done ones folded under "N done", links as pills with their host, the Log, and when it was updated and who pushed last. Esc,
  the close button, Back or a click outside closes it, and focus returns to the card. Clicks on other
  links, buttons and forms on a card do not open it. Paused and silent cards have grey chrome; their
  text keeps full contrast.
- The open card is in the address, `/tasks?card=<id>`, so a card has a link to share between one's
  own devices or to open in a new tab. The page holds the details of that card only. A click shows
  the drawer with the title at once and refreshes the page, which brings the details; a poll refresh
  keeps the drawer open with fresh content. The link also opens a card that is off the page (parked,
  silent, long done). A removed card, or an id that never was one, says "This card is gone". The
  drawer needs JavaScript; without it the cards still show.
- With no initiatives on the page, one line says that a card appears when an agent starts something. For
  who never published, it says to install the tasks plugin instead, with the
  `/plugin install bab-tasks@<marketplace>` command. `BAB_TASKS_PLUGIN_NAME` and
  `BAB_PLUGIN_MARKETPLACE_NAME` set the two names, for a marketplace that lists it under another one.
- A line counts the initiatives that left the page: parked, silent, done upkeep, or done over
  14 days ago.
- Recurring upkeep, a slim section under the board: rows that need a look (not green, overdue,
  silent or asking something), one line each: health dot, name, one label (Needs you when it
  asks something, else the health label), a red "overdue" tag when its check is late (an old green check then
  no longer reads as healthy), the reason (cut short, full text in its tooltip;
  wrapped on phones) and when it was checked; then the green rows folded under "N healthy". A row
  that asks something gets the coloured edge. A click on a row
  opens the same drawer as a card: health, cadence and overdue tags, the reason, the questions,
  links and log.

Every agent string is React text, never HTML; a link shows its host, and its full URL is its title. Colours are tokens on
the page, with dark values for `data-theme="dark"`, like /usage. Motion honours
`prefers-reduced-motion`.

The open page polls `/tasks/state` every 15 seconds while the tab is visible and
refreshes when the stamp changed. It does not use `/api/events`, which is public.

## Evals

`pnpm eval:cc-contract` replays a recorded agent session over MCP against a fresh BAB and checks
every answer and the stored state; it runs on pull requests. `pnpm eval --suite cc` and
`--suite cc-trigger` run an LLM agent through multi-turn scenarios with the skill text or only its
description, and report a pass rate per scenario. The behaviour suite grades that every turn ends
with a publish that carries `worked`. See [evals/README.md](../evals/README.md).
