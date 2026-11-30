"""big_assemble.py: build one big dataset. Usage: big_assemble.py <pooled dataset.json> <distractors.json> <name> <N> <out.json> [repo]
N = total memories (targets + distractors). With repo: that repo's targets and questions among only that repo's distractors.
Target order keeps session order; their slots among the distractors are drawn with a fixed seed. Distractors are the first
(N - targets) of the seeded shuffle of the pool (so the 10k set is nested in the 50k set)."""
import json, random, sys
pooled, dis, name, N, out = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5]
repo = sys.argv[6] if len(sys.argv) > 6 else None
P = json.load(open(pooled, encoding="utf-8"))
D = json.load(open(dis, encoding="utf-8"))["distractors"]
T = P["memories"]
Q = P["questions"]
if repo:
    T = [m for m in T if m["repo"] == repo]
    Q = [q for q in Q if q["repo"] == repo]
    D = [d for d in D if d["repo"] == repo]
nd = N - len(T)
assert 0 < nd <= len(D), (nd, len(D))
D = D[:nd]
for d in D:
    d.update({"session": 0, "kind": "distractor", "tags": [], "aliases": [], "supersedes": None, "lookalike_of": None})
    d.pop("src", None)
rnd = random.Random(20261129 + N)
slots = sorted(rnd.sample(range(N), len(T)))
mem, ti, di = [], 0, 0
si = set(slots)
for i in range(N):
    if i in si:
        mem.append(T[ti]); ti += 1
    else:
        mem.append(D[di]); di += 1
json.dump({"name": name, "repo": repo or "pooled", "memories": mem, "questions": Q}, open(out, "w", encoding="utf-8"))
print(name, "memories", len(mem), "targets", len(T), "distractors", len(D), "questions", len(Q))
