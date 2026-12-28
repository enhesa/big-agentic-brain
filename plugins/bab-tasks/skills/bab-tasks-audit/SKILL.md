---
name: bab-tasks-audit
description: "Use for a periodic or on-demand audit of the person's BAB Tasks (<bab_url>/tasks): check every card against its evidence (PR, ticket, file, doc), mark finished work done, close finished cards, flag questions that events already answered, and name quiet and overdue cards in one line. Run it nightly as a scheduled task or when the person says their BAB Tasks is out of date."
---

# BAB Tasks audit

This skill needs the BAB plugin for the `bab_tasks` tool and the bab-tasks skill for the record
format (<bab_url>/instructions/tasks.md). The same text is served at
`<bab_url>/instructions/tasks-audit.md`.

The audit syncs the person's private BAB Tasks (<bab_url>/tasks) with reality. Cards drift: a PR
merges, a ticket closes, a session ends, and the card still says pending. You check each card against
its evidence and correct the status. You change status only. The person decides everything else.

## Rules

- Edit audited cards with `patch`, never `publish`: another session may write the same card. Send `expectSeq` from `list`. On a 409, merge from `current` and retry once with its `seq`, then skip the card. Do not retry when you were closing the card, or when `current` is `done`: its own session was there first.
- Send no `source` on an audited card. This overrides the bab-tasks rule: `source` would make you the card's owner and hide the real owner's questions behind "possibly stale".
- Allowed on an audited card: set a task `done` or `in_progress`, close a finished project (step 5), add a question, add a task with an `audit-` id. Set `health` only on the audit's own recurring card.
- Never `remove` a task, question, initiative or link. The one exception is your own `audit-` item that no longer holds, or whose id is not under Stable ids (an older version of this skill added it). Never set `state` to `parked`. Set it to `done` only for a finished project (step 5).
- Never ask on a card whether it is still active or can be closed. An open question moves a card to Needs you, and any patch restarts its 14 days on the page, so asking keeps dead cards in sight. Quiet and overdue cards go in the report line (step 7).
- A `silent` card has left the page, and any patch brings it back for 14 days. Patch it only to mark a task `done`: add no flag and do not close it. In that same patch, also remove your own `audit-` items that no longer hold, so that it does not come back with an old question.
- Never message anyone, comment on a PR or ticket, merge, approve or deploy. Read only outside BAB Tasks.
- Evidence you cannot check (no access, tool missing, a login needed) stays as it is. Never guess done. Count it as unverified.
- No secrets, client names or customer data in any field.
- Cover every card from step 1 (not `done`, not paused). "Unchecked" is never "could not verify": a card you did not look at is unchecked, and only a card you tried and failed to check for a named reason is "could not verify".
- Time budget: 30 minutes. No progress for 10 minutes means stop and report.
- On-demand run: your own session's closing `publish` on its own card is fine. Scheduled run: the closing `patch` on the audit card stands in for it.

## Stable ids

The audit runs every night. Every item it adds uses a fixed id, so a rerun never adds it twice:

- `audit-confirm-<questionid>` (task), `audit-closed-pr-<taskid>` (question).
- Before adding, check the record: skip an id already present, and skip a question whose id is in `clearedQuestionIds` (it was asked before).
- A card with 5 open questions gets no new question. Count it as a flag in your summary.
- Task text is at most 120 characters. Cut it.
- Patch a card only when something really changed. Any patch counts as activity, so a needless patch keeps a dead card alive.

## Steps

1. `bab_tasks` `list`. Take every `active` initiative and every `parked` one. Skip `done` (most lists only count those), and skip `priority: paused` cards. Note each card's `updatedAt`, `silent`, `overdue` and `expiresInDays`.
2. Write the checklist first: one line per card id from step 1, in order, in a scratch file or your reply, before you check anything. Work through it and mark each line `checked` or `could not verify: <reason>`. The run may close only when no line is left blank. Do not stop at a few cards because the first ones took long.
   If the task prompt names an evidence file (card ids, links, PR states), read it and use it instead of fetching the same state again. Fetch only what it lacks.
3. For each card, `list` with its `id` for the record and `seq`.
4. Check each task that is not `done` against its evidence. Use the card's `links` and the task text, with whatever the person has: a forge CLI or MCP for PR state, an issue tracker for ticket state, the file system for a file, a fetch for a doc. Rules of thumb:
   - A linked PR is merged: the task that PR delivers is `done`.
   - A PR is closed unmerged: do not mark done. Add question `audit-closed-pr-<taskid>`: "PR closed without merge, drop this task?"
   - A ticket is closed or done: mark the task it covers `done` only when the task names that ticket. Otherwise leave it.
   - A file or doc the task says to write exists and has content: `done`. An empty or missing one stays.
5. Then look at the card as a whole. Tasks and questions with an `audit-` id do not count here.
   - Finished: an `active` project that is not `silent` and has tasks, all of them `done` before this run, no open question, no linked PR known to be open, and an `updatedAt` 7 or more days old. Read the card once more, then close it: patch `state` to `done`. Leave a newer one alone, the page already shows it under Finished.
   - Quiet: any other `active` project with an `updatedAt` 7 or more days old. Do not patch it for that. Note its id for the report line.
   - Overdue: a recurring card that `list` reports as `overdue`, or that has no `health` and an `updatedAt` 7 or more days old. Do not patch it for that, and never write its `health`. Note its id for the report line.
   - Answered: a question older than 3 days that evidence answers (a merged PR, a closed ticket). Add task `audit-confirm-<questionid>` with a short text, such as "Confirm: PR merged, close the question?". Keep the question until the person answers. A recurring card takes no tasks: note its id for the report line instead.
6. Patch one card at a time with its changed tasks, new questions, a new `state` and a `worked` line of at most 200 characters, such as "Audit: 2 tasks done by merged PRs, 1 flag" or "Audit: closed, all 5 tasks done". Put the evidence for each closed task in that line (PR title or number, checked date), shortened to fit. Skip a card with no change.
7. Count what you did: cards checked of the step 1 total (a `could not verify` card counts as checked), tasks and cards closed, flags added. Give the reason for every card that is unchecked or could not be verified, in your reply or in the checklist file.
   Then write the report line, at most 200 characters, in this order: these counts, the unchecked ids, how many could not be verified, the overdue ids, how many cards are quiet and their ids. Quiet cards with the lowest `expiresInDays` come first, because a record is deleted at 0. When the line is too long, drop quiet ids first.

## Scheduled run

Run it as a scheduled task with a fresh session, daily. The task owns one recurring card (`kind` `recurring`, `cadence` `daily`) and the run ends, clean or blocked, with `patch` on that card:

`{ "action": "patch", "id": "<audit card id>", "record": { "health": { "level": "green", "reason": "Checked 12 of 12 cards, closed 2 tasks and 1 card. Overdue: nightly-upkeep. Quiet 7+ days: 3 (old-import, docs-move, csv-fix)", "checkedAt": "<now ISO>" }, "worked": "Audit: checked 12 cards, closed 2 tasks and 1 card, 3 quiet" } }`

Health: `green` when every card is checked. `amber` when every card is checked but some evidence could not be verified. `red` when cards are left unchecked, the audit failed or it ran out of time. The reason is the report line and starts with the count, such as "Checked 12 of 12 cards" or "Checked 9 of 12, 3 left". Quiet and overdue cards do not change the level. Create the card with `publish` the first time only, when `list` shows none. Tell the person only when a card needs them: a question was added, or a card is overdue that the audit card's previous `health.reason` did not name. A clean run sends nothing.
