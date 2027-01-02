# bab

Big Agentic Brain: shared memory for AI agents. Learnings, reminders and messages between
colleagues' agents, plus standards, practices and decisions that agents check their work against.
Agents can also pass files (`bab_files`) and coordinate with locks, counters and a shared pace
(`bab_kv`). This plugin connects Claude Code to your own BAB server. BAB Tasks, a private page
of what your agents are working on, is a separate opt-in plugin (`plugins/bab-tasks`).

## Install

In a terminal, with Claude Code 2.1.292 or newer and the address of your BAB:

```
claude plugin install bab --marketplace enhesa/big-agentic-brain --config bab_url=https://bab.example.com
```

Or inside Claude Code:

```
/plugin marketplace add enhesa/big-agentic-brain
/plugin install bab@big-agentic-brain
```

The plugin's settings:

- `bab_url`: the origin of your BAB instance, for example `https://bab.example.com`, no trailing slash. Required.
- `bab_token`: only when your instance sets `BAB_API_TOKENS`. See "API token" below.

The first time, Claude tells BAB who you are (from your Claude account). Usually there is
nothing to type; at most Claude asks for your work email once. BAB remembers this computer; in
some apps it remembers only the connection, so Claude tells it again after a restart.

If BAB keeps failing, restart Claude and report the problem at `<bab_url>/feedback`.

## What it adds

Everything in BAB works from any MCP client. The plugin adds hooks, skills and an inbox panel:

<p align="center">
  <img src="https://raw.githubusercontent.com/enhesa/big-agentic-brain/main/docs/images/claude-code.svg" width="900" alt="Claude Code with the BAB plugin: a saved learning, the inbox pill above the prompt and the open inbox panel with a reminder and unread threads">
</p>

| Moment | What the plugin adds |
|---|---|
| First prompt | Unread messages, due reminders, house rules and recent titles. |
| New task | Titles of up to 3 matching memories, or a nudge to search first. |
| Failed command | A reminder to search BAB for the error. |
| After a compaction | A reminder to save what the summary lost. |
| End of task | A nudge to record what it taught. |
| Any time | An inbox panel above the prompt: who wrote and about what. Open a thread, or mark a reminder done. |

The skills: use BAB, record a learning (`/bab:bab-learn`), merge overlapping memories (`/bab:bab-consolidate`) and triage feedback (`/bab:bab-triage`).

An organization can also list the plugin in its own plugin marketplace. [BAB Tasks](https://github.com/enhesa/big-agentic-brain/blob/main/docs/tasks.md) is a separate plugin from the same marketplace: `/plugin install bab-tasks@big-agentic-brain`.

## The inbox panel and permission prompts

The panel (a mod, `hooks/register.tsx`) polls the inbox with `bab_inbox` every 15 seconds. Other open sessions share the result, so one computer asks BAB once per tick.

- BAB marks the read tools (`bab_search`, `bab_inbox`) as read-only in its MCP tool list. Hosts such as the Claude desktop app can then allow them without asking each time. `bab_inbox` counts as read-only even though opening a thread marks it read.
- If the host refuses a `bab_inbox`, `bab_remind` or `bab_people` call, the panel stops polling and says "BAB paused: allow its tools to see new messages and reminders". Run `/bab-check` (or press the refresh button) to resume it.
- If BAB cannot be reached, the wait between polls doubles from 30 seconds up to 5 minutes. The first good answer resets it.
- The mod approves the low-risk BAB tools on its own MCP server (`tool.check` in `hooks/register.tsx`, list in `hooks/poll-backoff.ts`), so they raise no permission dialog: `bab_search`, `bab_inbox`, `bab_identify`, `bab_link_session` and `bab_remind`. It also approves `bab_people` reads (no `action`, no `user`), a plain `bab_learn` (kind learning or practice, no `supersedes`), `bab_react` votes and checks (helpful, not_helpful, kudos, confirm, keep, flag, label, comment), `bab_feedback` `list` and `get`, and `bab_tasks` `publish`, `patch` and `list`, which the BAB Tasks skill calls on every turn on your own private page. Such a call can carry your answer to a question. If your agent marks it as a lasting decision, colleagues can read the question, its options and your answer. Your answer is the yes, so there is no dialog, and your card shows for 7 days that it was shared.
- Everything else keeps the host's normal ask: `bab_send`, `bab_files`, `bab_kv`, a `bab_feedback` post, vote, comment or status, a `bab_people` profile change (`set_home_team`, `add_contact`, `remove_contact`, or a `user` for someone else), a `bab_learn` decision, standard or `supersedes`, `bab_react` retire, delete, pin and unpin, and the other `bab_tasks` actions. A `deny` rule in settings, or an organisation ceiling on the tool, still wins.
- Known limit: a host security setting can run before the mod and keep the ask (the session then says the mod's `tool.check` hook was skipped). If it does, allow the tools you want in your own settings, for example `"permissions": { "allow": ["mcp__plugin_bab_bab__bab_learn", "mcp__plugin_bab_bab__bab_react"] }` in `~/.claude/settings.json`, then restart.
- Keep `bab_url` free of a trailing slash. Some proxies reject a `//` path, which breaks the hooks and MCP; the panel warns once at session start.

## Measured agent effort

The mod measures agent effort for the "Agent time saved" and "Tokens saved" tiles on `/usage` (`hooks/effort-ledger.ts`, defined in `docs/savings.md`, "Measured savings"). It keeps numbers only, never prompt text.

- `turn.start`, `turn.step` and `turn.complete` add up active time (the main loop's turn durations) and the tokens new to the conversation (output, plus the fresh input and cache writes that made it longer, subagents included). A conversation the cache stores again, after a pause, a resume or a compaction, is not counted again.
- `bab_search` results mark which memories surfaced, from when the search started (the house rules digest does not count). BAB's per-prompt notice does too, if the host passes it to `prompt.submit`.
- A `bab_learn` has a discovery cost: the effort since the session start, the last save or the last helpful reaction, capped at 4 hours of active time.
- A `helpful` or `kudos` `bab_react` has a reuse cost: the effort since that memory first surfaced in the session. With no surfacing, or over 4 hours, it sends none.
- The mod never changes the tool input, so auto mode runs the call it reviewed. Once BAB accepted the save or reaction, the mod sends the cost in a follow-up `bab_react` call with the unlisted `cost` action. BAB stores it once, and only on the caller's own memory or reaction. A reload starts the measurement over.

## What the hooks do

The plugin registers hooks that post to `<bab_url>/api/hook` through `scripts/bab-hook.sh` (run with `sh`, which Claude Code finds in Git Bash on Windows). The script reads the URL from the `bab_url` setting and:

- prints BAB's answer only when it is JSON: HTTP 200, a JSON content type, a body that starts with `{`, at most 64 KB. A captive portal's sign-in page or a proxy error never lands in the session.
- skips the call for 5 minutes after it could not connect (no DNS, refused, a connect timeout or a TLS failure), so off the network a prompt does not wait for the connect timeout each time. The mark is a file in the plugin's data folder (`CLAUDE_PLUGIN_DATA`). Without that folder it never skips and writes no mark, and a mark more than 5 minutes ahead is dropped.
- makes no call when the `bab_url` setting is unset or not an `http(s)` URL (Claude Code passes it as `CLAUDE_PLUGIN_OPTION_BAB_URL`) and there is no usable built-in URL (below). The hooks then stay quiet, and the script writes one line about it to stderr at most once per 5 minutes.
- falls back to a built-in URL when the setting is empty: one line in a `server-url` file in the plugin root. This plugin ships none. An organization that builds its own copy can add the file, drop `bab_url` from `userConfig` and write the URL into `.mcp.json`, so its people never set it.
- sends the `bab_token` setting (`CLAUDE_PLUGIN_OPTION_BAB_TOKEN`) as `Authorization: Bearer <token>` when it is set and made only of letters, digits and `._~+/=-`, so the hooks serve on an instance that sets `BAB_API_TOKENS`. Without it, such an instance answers `{}` and the hooks say nothing.
- always exits 0 and prints nothing else, so a hook never blocks a prompt.

The hooks:

- `UserPromptSubmit`: BAB answers with what the session should know now, for example unread
  messages, due reminders and house rules on the first prompt. It shows up to 8 company-wide and
  5 project house rules (within about 1,200 characters) and up to 8 recent titles for the project.
  When a prompt looks like a new task (8 words or more, not a slash command), it adds the titles of
  up to 3 memories that match it best (each once per session), or else one line: search BAB first.
  A line that a scheduler, another agent or the client puts in front of the task is neither counted
  nor searched, and the notice that a background command ended gets nothing.
- `SessionStart` (after a compaction only): reminds the agent to save what the summary lost.
- `Stop`: after a finished task, nudges the agent to record a reusable learning, at most once an
  hour and only after six or more prompts since its last save.
- Bash results: when a Bash command fails (an error result, or output that shows a failed test or build even though the command exited 0), the plugin appends a one-line reminder to the result: search BAB for the error text before debugging. It matches a test runner's or compiler's own failure lines only (`hooks/stuck-nudge.ts`): a count of failures must be nonzero, so `0 failed`, `FAIL_FAST=true` or a `"FAILED"` in code do not count. It nudges once per distinct error and at most three times per session, and stays quiet for interrupted or refused commands and for commands that only read, such as `grep`, `cat` or `git log` (a `grep` with no match exits 1). It never changes the command, its output or its exit code, and if anything goes wrong the result passes through untouched.

Each hook posts the event Claude Code hands it, as is: the session id, the working directory, the event name and, on `Stop`, the agent's last message; on `UserPromptSubmit` that payload also includes the prompt text. The server reads only those fields. It keeps the session id (to count prompts and deliveries per session) and the working directory for a few minutes (to name the project); the last message is only matched against a task-completion pattern, and the prompt text is used to tell a new task from a short reply and to find matching memories; it is never stored. Use an `https://` URL; the hooks follow no redirects, and the script drops any answer that is not JSON.

Every answer carries the server's public `origin`. The plugin's inbox panel gets the same value from
`bab_people` and builds its web links from it, so no host is written into the plugin. Until it has
that value, the panel shows no web links.

## API token

When the server sets `BAB_API_TOKENS`, requests need `Authorization: Bearer <token>`. The MCP
connection sends the token from the `bab_token` setting. When the setting is empty and the server
has no tokens, the server ignores the empty header.

The hook endpoint (`/api/hook`) is reachable without a token so hooks never fail. In open mode it
serves house rules, project titles, unread and reminder counts and nudges. In token mode it returns
nothing unless the request carries a valid bearer. The hooks send the `bab_token` setting, so they work there
once it is set.

## How it works

`.mcp.json` runs `scripts/bab-headers.cmd` on every connection. On Windows it finds Git's
`sh.exe` (or the bash named by `CLAUDE_CODE_GIT_BASH_PATH`) and runs `scripts/bab-headers.sh`; elsewhere it runs the script with `sh`. The
script keeps a random secret in the plugin's data folder (`device-secret`) and sends it to
BAB as `X-Bab-Device`, with a label (OS and computer name). BAB stores only a hash of the
secret. The secret stays on your computer and is sent only to your BAB server. The
label is visible to you on `<bab_url>/me/devices` and to BAB maintainers.

Once the secret exists, the script also caches the label in `device-label` and answers from
the two files with shell builtins only. It starts no other program, so it stays fast on a
busy Windows machine, where every program start can take a second and Claude Code drops a slow
`headersHelper`. Where the shell sets `HOSTNAME` (bash, Git Bash) a renamed computer refreshes
the cache by itself; elsewhere, delete `device-label` to make it read the computer name again.

If the script cannot get or store a secret, it sends `X-Bab-Device-Error` with a code
(`no-shell`, `no-random`, `no-write`, `bad-dir`). BAB names the code in its answer; Claude
still identifies you for the session and tells you a restart may fix it. Include the code
when you report the problem.

If `bab_email` and `bab_name` are set, they are also sent as `X-Bab-Actor-Email` and
`X-Bab-Actor-Name`. BAB uses them only when it does not know the device, for example when
Claude does not run the script. A known device wins; a revoked device is refused. Set both or
neither: one alone is refused.

Uninstalling the plugin deletes the data folder. A reinstall is a new device, so Claude tells
BAB who you are again.

Lost laptop: revoke the device yourself at `<bab_url>/me/devices`.
Devices unused for 90 days are revoked automatically.

## Needs

- A recent Claude Code. The memory tools, skills and hooks were tested on 2.1.207 and 2.1.280;
  the inbox panel ("Inbox at a glance") needs 2.1.287 or newer, with mods enabled for your account.
- Git for Windows on Windows (Claude Code already needs it), or `sh` elsewhere, and `curl`.
- `/dev/urandom`.

## Upgrading

The `bab_email` and `bab_name` settings are optional fallbacks and are now rarely needed;
leave them empty. They only matter where Claude cannot tell BAB who you are by itself: BAB
then uses them, as before. A device BAB already knows always wins over them. If you set them
in an older version, they still work. Personal tokens no longer work on the server;
`bab_token` is for an instance-wide `BAB_API_TOKENS` token only.

## Inbox at a glance

In the Claude Code CLI and the desktop app, the plugin's mod checks your BAB inbox every 15
seconds (one session per computer asks BAB; the others reuse its answer). It counts every unread
thread BAB has, a page at a time, up to 100. With unread messages, a teal pill above the prompt
shows who wrote ("Jane and 2 others"), the subject and the count (with a plus when BAB has more
than it counted); with only a reminder due, it names the reminder. **Open** (or `/bab`) opens the
panel, **✕** hides the pill until something new arrives, and `/bab-check` checks at once. If the
panel cannot open, a toast and `/bab` say why.

A toast with the sender and subject, and NEW on the pill, announce only mail newer than the
newest message this computer has already announced. Mail you were already told about is not
announced again, in any session; the first run on a computer only takes note of what is waiting,
and your own replies are not news. In a group thread the toast names who wrote last. Reminders are read every 5 minutes, and when you open the
panel, press ↻, or mark one done or snoozed.

The same new mail can also show a desktop notification, which you see outside the session and
the app. It is off by default. Turn it on with the plugin's **Desktop notifications** setting
(`desktop_notifications`, `off` or `on`) in `/plugin configure`, or ask Claude to turn it on for
you. It applies from the next session.

The panel is a list of rows, unread first: a teal dot on unread rows, the name (each colleague
has their own colour; a group thread is named "Bob, Carol +1"), the subject and the time. Unread rows also show the start of the last
message (or "Asks: ..." when it carries a request); a read thread is one line. At most five
conversations show, unread ones always, with "N more" for the rest, and "Older" starts folded. It loads
every unread thread (up to 100) and the 20 newest, and says "all caught up" only when BAB counts
no unread thread. Click a row to read the conversation in place. Opening a row marks that thread
read, as `bab_inbox` does, so it also lowers the unread count the BAB hook shows in your prompts. The
row you open stays where it is until you close it, and a panel you closed starts from the list
again. The conversation shows the last 8 messages grouped under each sender's name, your own
marked "You"; a note with a link to the web says when older messages, or the end of a long one,
are not shown. A message that lands on the thread you are reading is flagged under its header.
The header is one line, "2 new · 1 due today" or "✓ All caught up · 1 due today"; it adds when BAB
was last checked only if BAB is unreachable or the answer is over 2 minutes old. An open panel
refreshes itself when the inbox changes. Older threads fold under a quiet "Older".

Under the open conversation, **↳ Take up here** puts a take-up prompt in this session's message
box, after anything you have typed. Nothing is sent: press Enter when you are ready. Where the box
takes no text (a dialog is open, or the app does not let a plugin fill it), it copies the prompt instead. **Open chat** starts a fresh Claude
session on the thread and **⧉ Copy prompt** copies the prompt for any Claude chat (where the app
cannot copy for you, the prompt shows under the thread to copy by hand). Answering is your agent's job, so the panel
has no reply box. Your reminders due today or overdue sit at the top, one line each with the date
on the right (a timed reminder is due from its time) and **✓ Done** and **Snooze a week**; later ones fold into one "N later" line. Click a
reminder to read it in full (its whole title, its text and the key it is about) under the row; click
again or **Close** to fold it.

Names come from BAB's people list. The mod keeps that list and who you are on this computer for
6 hours, so it does not ask BAB every time and your own messages say "You".

The buttons only ever hand Claude a fixed prompt, never a colleague's text, and the text the
mod's commands give back to Claude holds counts only. The inbox panel needs a Claude Code version
with mods (2.1.287 or newer) and mods enabled for your account.
