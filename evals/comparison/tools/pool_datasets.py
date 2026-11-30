"""pool_datasets.py: builds the run folder <work>/data from the published datasets: one file per repo, plus pooled.json with all 640 memories in one store.
Usage: python -I -X utf8 pool_datasets.py [work dir]   (default: $COMPARISON_WORK or evals/comparison/.work)
The pooled store holds the memories of all 10 repos in session order (ties by repo, then id), ids prefixed with the repo name."""
import glob
import json
import os
import sys

print("== comparison pool_datasets: copies the 10 repo datasets into <work>/data and builds the pooled dataset.")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WORK = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("COMPARISON_WORK") or os.path.join(ROOT, ".work")
OUT = os.path.join(WORK, "data")
os.makedirs(OUT, exist_ok=True)

pooled = {"repo": "pooled", "group": "all", "memories": [], "questions": []}
for path in sorted(glob.glob(os.path.join(ROOT, "datasets", "*__*.json"))):
    name = os.path.basename(path)[:-5]
    ds = json.load(open(path, encoding="utf-8"))
    with open(os.path.join(OUT, name + ".json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(ds, f)
    pre = name + "/"
    for m in ds["memories"]:
        pooled["memories"].append(dict(m, id=pre + m["id"], supersedes=pre + m["supersedes"] if m["supersedes"] else None,
                                       lookalike_of=pre + m["lookalike_of"] if m["lookalike_of"] else None, repo=name))
    for q in ds["questions"]:
        pooled["questions"].append(dict(q, id=pre + q["id"], gold=pre + q["gold"], old=pre + q["old"] if q["old"] else None, repo=name))
    print(name, ds["group"], len(ds["memories"]), "memories", len(ds["questions"]), "questions")
pooled["memories"].sort(key=lambda m: (m["session"], m["repo"], m["id"]))
with open(os.path.join(OUT, "pooled.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump(pooled, f)
print("pooled", len(pooled["memories"]), "memories", len(pooled["questions"]), "questions ->", OUT)
