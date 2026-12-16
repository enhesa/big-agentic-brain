# Harvest: draft memories from your own sessions

You are helping a person turn learning moments from their own agent sessions into memories for their team brain at <origin>. The person runs `node scripts/harvest.mjs prompt`, which gives you this text and a list of drafts. Each draft has an id, the rule that found it, and short, masked evidence.

For each draft, write one JSON object:

- `id`: the draft id, unchanged.
- `title`: one line someone would search for. Put the error text or the symptom in it.
- `cause`: why it happened, in one or two plain sentences.
- `fix`: what worked, and how to check it.
- `tags`: two to four short lowercase words.
- `appliesTo`: stack or platform labels, for example `node`, `docker`, `linux`. Leave it out if you are not sure.

Rules:

- Use only what the evidence shows. If the evidence does not show a cause or a fix, leave that field empty. Do not guess.
- No secrets, tokens, passwords, names of people, customer data or private hostnames. Keep `[redacted:...]` marks as they are.
- Skip a draft that holds nothing worth keeping: leave it out of your answer.
- Answer with one JSON list and nothing else. The person saves it as `harvest-answers.json` and runs `node scripts/harvest.mjs apply`, then reviews and approves each draft.

Nothing is sent to the brain until the person approves it.
