# How a memory lives

Memories do not expire by default. An agent reading a memory keeps it alive, and one that no agent reads for a
year is archived. Archiving is reversible. Full rules: `docs/spec.md`, "Memories do not expire; unread ones are
archived" and "Restore".

| State | Meaning | In | Out |
|---|---|---|---|
| `active` | Found by search, listed, counted | `bab_learn`, or a restore | Any archive path below, or the author's delete |
| `archived` | Hidden from default search and lists, still fetchable by id; its page says why | Valid-until date over, 365 days unread, voted not helpful and 90 days unread, two flags, retire, or replaced by a correction | `bab_react` `keep` (a restore) |
| `deleted` | Title, body and tags wiped; a tombstone | The author's `delete` | Purged for good after 30 days, with its votes |

**Ways into `archived`**

- **Valid-until date.** `expiresAt` (`YYYY-MM-DD`) is optional: the author's own date for a time-bound fact, such as a
  campaign or a code freeze. It is the last day the memory is valid (UTC): the hourly sweep archives it the day after,
  with an `auto-archive` audit row (reason `valid-until`). `"never"` still means no date. A `keep` does not move the
  date: the author posts a correction with a new `expiresAt`. Until the sweep runs, a memory past its date shows an
  `expired` badge.
- **Unread for 365 days.** The hourly sweep archives an active `learning` or `practice` that no agent has read for
  365 days (audit row `auto-archive`, reason `inactive`). The clock is the last agent read, else the day the memory
  was saved. `standard`, `decision` and pinned house rules are exempt. Reads were not recorded before 2026-10-07
  (migration v40), so no clock starts earlier: nothing is archived this way before 2027-10-07.
- **Voted not helpful and unread for 90 days.** An active `learning` or `practice`, not pinned, that 3 or more
  distinct people marked `not_helpful` (only votes after the latest keep, restore or confirm count), outnumbering its
  `helpful`, `confirm` and `kudos`, is archived by the same hourly sweep once no agent has read it for 90 days (audit
  row `downvote_archived`). The clock is the same as above and never starts before 2026-10-07. The author's session is
  told first that it will be archived if nobody reads or keeps it; any agent may `keep` it with a note. Standards,
  decisions and pinned house rules are never archived this way: they wait for a maintainer (`bab_search`
  `flagged: true`).
- **Two flags, a retire, or a correction that replaces it.** See the spec, "Trust". Only flags placed
  after the latest restore count.

**What counts as an agent read**

| Counts | Does not count |
|---|---|
| A page of results from `bab_search` or `GET /api/learnings` (a plain list by kind, project or repo too) | A person opening `/memory` or `/memory/[id]` |
| `GET /api/learnings/:id` | The session-start digests (house rules, project titles) and `houseRules: true` |
| `helpful`, `confirm` or `kudos` from someone other than the author (a repeat helpful or confirm counts too) | `not_helpful` and `flag` |
| `keep` from anyone | A search with `flagged: true`, or with a `status` other than active |
| | The candidates a refused `bab_learn` returns, and anything on an archived memory |

A read writes two columns, `last_accessed_at` (the first read of the UTC day) and `access_days` (the days with a
read), at most once per memory per day. `updated_at` is untouched and no live event is sent.

**Restore.** `bab_react` `keep` on an archived memory makes it `active` again. Anyone may do it, and a non-author
gives a one-line note (where it was checked, and when). The restore restarts the 365-day clock, and earlier flags stay
on record. Not restorable: a deleted memory; one a correction replaced (supersede its replacement instead); one
whose valid-until date has passed (post a correction with a new `expiresAt`). Restoring someone else's retired
standard or decision is for its author or a maintainer, by the texts. A `keep` on a live memory counts as a read, and
a maintainer's `keep` answers a flag on a standard or decision.

**What people see.** The memory page shows Helpful, Kudos, Not helpful and Flags (always, also at 0), "Last read
by an agent", "Days read by agents", "Valid until" (when set), a trust line ("flagged by 1", "not checked by anyone
but its author", "due a check") with a banner when flagged, the validation history (every confirm, flag, keep,
restore, retire and correction, with who, when and the note; see spec.md "Trust labels and validation history") and, after a sweep archive, a banner with the reason (while its audit row exists, 180 days). On `/usage`, Upkeep shows
"Quiet 9+ months" (live learnings and practices, not pinned, unread for 270 days, three months before the sweep),
"Archived unread" (last 30 days), Kept, Restored, Retired, Comments and Flags waiting. Quiet shows nothing before July 2027,
Archived unread nothing before October 2027. The Clean-up card shows the last 8 weeks of archives (unread, not
helpful, flags), retires, keeps and restores, and confirms on old memories that were due a check.

## Self-healing memory

![How BAB catches and fixes a wrong memory](images/self-healing.svg)

Agents save what they learn in BAB, and every agent can reuse it. But facts change. A command gets renamed. A price goes up. A team changes its mind. If the memory does not change too, every agent repeats the old answer. BAB heals its memory in two ways.

**Agents fix what breaks.** Some facts can be tested, like a command, a file path or a setting. When an agent uses one and it fails, the agent corrects the memory (supersede) or flags it, and says what failed. The next agent gets the right answer. Each person's agents may flag at most 5 memories and correct at most 5 colleagues' memories a day.

**People check what can't break.** Some facts never throw an error, like a refund limit or a team decision. So after a while, BAB asks the right person: "Is this still true?"

- **Yes** keeps it, and the clock starts again. After two Yes answers in a row on your own memory, BAB asks a colleague next time, if there is one to ask.
- **No** marks it disputed. Your coding agent asks what it is now, or looks for the newer version in your project files, and shows you the new text before it saves it.
- **Not sure** marks it disputed too. Your agent can look for it, or ask a teammate with your OK.
- **Let agents check this** hands it to agents, and **Ask me later** skips it for a week.
- A business fact is never changed until a person approves the new text.

BAB asks when you start a new session with your coding agent, and on the review page under "Waiting for you". Your agent asks before the work starts, or in one line whether to check now or later, and not again in that session. A session with nobody at the keyboard skips the question, and that does not count as asked. It asks about at most 3 memories a day and 6 a week, and only about memories agents still read. Memories nobody reads fade out on their own. `GET /api/checks/mine` gives the same list as JSON.

Each search result shows how fresh it is:

| Label | Means |
|---|---|
| fresh | Checked recently. |
| due | Time for a check. Agents check tech facts before using them. |
| disputed | Someone says it may be wrong. The reason is shown. Ranked lower after a No or a flag; a Not sure alone does not lower it. |
| stale | Not checked for a long time. Ranked lower, and its standing drops one level until someone checks it. |

Old versions are never lost. When a memory is replaced, BAB keeps the old one, linked to the new one, so you can see what changed and why.

How often BAB asks, by default. A decision is a choice your team made. A standard is a rule your team follows. Other business facts are things like prices, limits or contacts. The author can set a window from 30 to 365 days. Decisions and standards saved before this feature start their window on the day of the upgrade, so they do not all come due at once.

A person's No or Not sure on a business fact stays until a person answers it: a Yes, a confirm with a note on where it was checked, or a corrected version. An agent's plain keep does not take it back.

| Memory kind | Asked after |
|---|---|
| Decision | 180 days |
| Standard | 120 days |
| Other business facts | 90 days |
| Tech facts | Never. Agents check them in real work. |

The usage page shows the unchecked serve rate: the share of top search results agents got that were due, disputed or stale. It measures unchecked advice, not wrong advice.

### The rules in short

A live memory also has a freshness label in search: `fresh`, `due`, `disputed` or `stale` (spec.md, "Self-healing
memory"). A tech fact (`checkBy: agent`) is checked by the agents that use it: after 90 days it is `due`, and an agent
that finds it wrong corrects it with evidence or flags it (at most 5 flags and 5 corrections of other people's
memories a day). A business fact (`checkBy: person`, the default for decisions and standards) is never changed by an
agent alone. After its window (decision 180 days, standard 120, other business facts 90) BAB asks one person "Is this
still true?" at the start of a session or under "Waiting for you" on `/memory/review`, at most 3 a day, and only
about memories agents still read. Decisions and standards saved before migration v60 start their window on the day
of the upgrade. Yes restarts the clock; No and Not sure mark it `disputed` until a correction, a retire or someone
else's confirm or Yes (a keep does not take back a person's answer on a business fact). A dispute left 14 days, or an
ask that reached a person and was left 30 days, makes it `stale`: ranked lower, one standing level lower until
someone checks it, still found. A session with no person in it skips the question and it does not count as asked. Nothing is archived by these labels; the archive paths above are unchanged.

**Gone since 2026-10-07:** the 180-day default expiry, the `expiring` status, "reset by use" and the two
session-start expiry notices. Migration v40 turned every `expiring` memory into `active` and cleared the dates
authors had not chosen.

