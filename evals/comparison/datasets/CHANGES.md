# Differences from the run copies

The files in this folder differ from the files the runs used only by the replacements below. Everything else is byte for byte the same.

Role addresses of a project's own contact mailbox became `<same local part>@example.com`, because the public-content scan refuses real addresses. One pair of personal first names became a role word.

| File | Id | Field | Old text | New text |
|---|---|---|---|---|
| `denoland__deno.json` | `m053` | title | the project's security mailbox address at its own domain | `security@example.com` |
| `dotnet__aspnetcore.json` | `m053` | title | the vendor's security mailbox address at its own domain | `secure@example.com` |
| `rust-lang__rfcs.json` | `q016` | answer | the core team's mailbox address at the project's domain | `core@example.com` |
| `rust-lang__rfcs.json` | `q017` | answer | the same address | `core@example.com` |
| `basecamp__handbook.json` | `q077` | answer | "ask" followed by the first names of two company founders, then "if unclear" | "ask the founders if unclear" |

Five replacements in four files. The memory text already said "the founders" in `m024` of the same file.

## Effect on the figures

None can be measured from the published result tables. The scorers read memory ids from the raw result files and use the datasets only for question ids, gold ids and types. A rerun with the changed text could differ slightly for the two memory titles: BAB redacts any email address on save (it stored "[redacted email]" in both titles in the first run), and the embedding of the rivals sees a different string. The changed answers (`q016`, `q017`, `q077`) are not sent to any system.

## Scan notes

The datasets were checked for email addresses, handles, URLs, IP addresses and capitalised names. Left as they are, because they are not people: package scopes such as `@vitejs/plugin-legacy`, `ruff@0.17.6` (a version pin), `127.0.0.1` and `http://localhost:8080`, and product, company and voting-method names (for example Condorcet, Cornell).
