# Load test: one BAB for a whole company

How many people can one BAB serve? This test plays one minute of the busy hour of a made-up company against one throwaway BAB. It times every answer, and measures how much processor time BAB needs.

## The busy hour

For every 1,000 people, each with their own token:

- **200 have an agent session open** at the same moment. The Claude Code plugin checks the inbox every 15 seconds on each computer, so that is 13 inbox checks a second.
- **3 searches a second**: each open session searches about once a minute.
- **One new memory every 10 seconds.**

Each call goes out when it is due, whether or not BAB keeps up, so a queue would show as slow answers. After that, 16 agents ask as fast as they can, to see where the limit is.

## Results

BAB answers on one processor core. "Core in use" says how much of that core the minute took.

| People | Memories | Core in use | Search, median | Search, 95% within | Inbox check, median | Calls that failed |
|--:|--:|--:|--:|--:|--:|--:|
| 1,000 | 10,000 | 34% | 52 ms | 149 ms | 12 ms | 0 of 1,002 |
| **2,000** | **10,000** | 58 to 64% | 60 to 78 ms | 311 to 405 ms | 13 to 23 ms | 0 of 2,004 |
| 3,000 | 10,000 | 93% | 1.1 s | 20 s | 1.0 s | 0 of 3,006 |
| 5,000 | 10,000 | 107% | 0.9 s | 34 s | 0.9 s | 38 of 5,010 |
| **1,000** | **50,000** | 57 to 64% | 132 to 173 ms | 453 to 599 ms | 19 to 32 ms | 0 of 1,002 |
| 2,000 | 50,000 | 95% | 0.5 s | 22 s | 0.4 s | 0 of 2,004 |

Measured on 2 January 2027 with release 2.53.1 in one container limited to 4 processors, on a shared machine with 32 processors that other work kept busy most of the time. The two rows in bold show three runs each, the others one. The memories are cut from ten open-source projects, and the questions are the ones from [the comparison](../comparison/README.md).

## What it says

- **2,000 people with 10,000 memories: yes.** It kept up in every run, also while the machine was full.
- **3,000 to 5,000 people with 10,000 memories: only on a quiet machine.** There it kept up with 5,000, with a median of 40 ms and no failed calls. On a busy machine it fell behind, and some calls waited in line for half a minute or more.
- **1,000 people with 50,000 memories: yes. 2,000: no.** A search reads more as the store grows, so the same people need more of the core.
- **More processors do not help today.** One BAB uses about one of them. A faster one does help.
- **One BAB is one copy.** A restart is a short outage. Several copies side by side are on the [roadmap](../../README.md#roadmap).

Plan with the core, not with the times: the times depend on what else the machine does. Keep it under about 60%, so that a slow moment does not build up a queue.

Use release 2.53.1 or newer. Older ones compared each call's token with every other token, and in the test with 5,000 people more than a third of the calls then failed.

## What it does not say

The people, the pace and the memories are made up. The test runs for one minute, not for an hour, and it does not cover the web pages, files or the key-value store. Your numbers depend on your hardware.

## Run it

You need Docker, Git, Python 3 and Bash. The first two commands build the stores from public repositories, as the comparison does. The last one starts a throwaway BAB, plays the minute and removes everything it made.

```bash
python -I -X utf8 evals/comparison/tools/pool_datasets.py
bash evals/comparison/tools/make_big_datasets.sh
bash evals/scale/run.sh
```

To try another release, number of people or length in seconds: `bash evals/scale/run.sh ghcr.io/enhesa/big-agentic-brain:latest 1000 30`. To try another store: `STORE=$PWD/evals/comparison/.work/big/data/big50k.json bash evals/scale/run.sh`.

| File | What it does |
|---|---|
| `run.sh` | Starts the throwaway BAB, runs the other two and measures the processor time |
| `company.mjs` | Makes the people, their tokens and the memories |
| `hour.mjs` | Plays the minute and prints the times |
