"""Fixed-seed sample of base memories for the aliases benchmark. Stdlib only.
Usage: python -I -X utf8 aliases_sample.py <data dir> <out sample.json>
Eligible: kind base, not the partner of a look-alike or an update, gold of at least one direct or situational question.
12 per repo (seed 20261129); the first 4 of each list are the small (Sonnet) sample."""
import collections, glob, json, os, random, sys
data, out = sys.argv[1], sys.argv[2]
res = {}
for f in sorted(glob.glob(os.path.join(data, "*__*.json"))):
    d = json.load(open(f, encoding="utf-8"))
    partner = {m["lookalike_of"] for m in d["memories"] if m["lookalike_of"]} | {m["supersedes"] for m in d["memories"] if m["supersedes"]}
    gold = collections.Counter(q["gold"] for q in d["questions"] if q["type"] in ("direct", "situational"))
    ok = sorted(m["id"] for m in d["memories"] if m["kind"] == "base" and m["id"] not in partner and gold[m["id"]] > 0)
    rnd = random.Random("20261129:" + os.path.basename(f))
    rnd.shuffle(ok)
    res[os.path.basename(f)[:-5]] = ok[:12]
json.dump(res, open(out, "w"), indent=1)
print({k: len(v) for k, v in res.items()}, sum(len(v) for v in res.values()))
