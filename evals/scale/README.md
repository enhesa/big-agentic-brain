# Load test: one BAB for a whole company

Can one BAB serve a company of 5,000 people? This test plays one minute of the busy hour of a made-up company against one throwaway BAB and times every answer.

## The busy hour

- **5,000 people**, each with their own token.
- **1,000 of them have an agent session open** at the same moment. The Claude Code plugin checks the inbox every 15 seconds on each computer, so that is 67 inbox checks a second.
- **16 searches a second**: each open session searches about once a minute.
- **One new memory every 2 seconds.**

That is the pace of 57,600 searches and 241,200 inbox checks an hour. Each call goes out when it is due, whether or not BAB keeps up, so a queue would show as slow answers. After that, 16 agents ask as fast as they can, to see where the limit is.

## Results

| | 10,000 memories | 50,000 memories |
|---|--:|--:|
| Search, median | 40 ms | 2.2 s |
| Search, 95% within | 199 ms | 57 s |
| Inbox check, median | 20 ms | 2.2 s |
| Inbox check, 95% within | 195 ms | 57 s |
| New memory, median | 75 ms | 2.4 s |
| New memory, 95% within | 337 ms | 59 s |
| Calls that failed, of 5,010 | 0 | 1,059 |
| Searches a second, flat out | 42 | 13 |

Measured on 2 January 2027 with one container limited to 4 processors, on a shared machine. Use a release newer than 2.53.0. That one compared each call's token with every other token, and with 5,000 tokens and 10,000 memories it took 1.6 seconds at the median. The memories are cut from ten open-source projects, and the questions are the ones from [the comparison](../comparison/README.md).

## What it says

- **5,000 people with 10,000 memories: yes.** Every call was answered, and no queue built up.
- **5,000 people with 50,000 memories: not yet.** A search reads more as the store grows. One BAB then answers about 13 searches a second, and this busy hour asks for 16. Calls wait in line, and some time out.
- **More processors do not help today.** One BAB uses about one of them. A faster one does help.
- **One BAB is one copy.** A restart is a short outage. Several copies side by side are on the [roadmap](../../README.md#roadmap).

## What it does not say

The people, the pace and the memories are made up. The test runs for one minute, not for an hour, and it does not cover the web pages, files or the key-value store. Your numbers depend on your hardware.

## Run it

You need Docker, Git, Python 3 and Bash. The first two commands build the stores from public repositories, as the comparison does. The last one starts a throwaway BAB, plays the hour and removes everything it made.

```bash
python -I -X utf8 evals/comparison/tools/pool_datasets.py
bash evals/comparison/tools/make_big_datasets.sh
bash evals/scale/run.sh
```

To try another release, number of people or length in seconds: `bash evals/scale/run.sh ghcr.io/enhesa/big-agentic-brain:latest 1000 30`. To try another store: `STORE=$PWD/evals/comparison/.work/big/data/big50k.json bash evals/scale/run.sh`.

| File | What it does |
|---|---|
| `run.sh` | Starts the throwaway BAB and runs the other two |
| `company.mjs` | Makes the people, their tokens and the memories |
| `hour.mjs` | Plays the busy hour and prints the times |
