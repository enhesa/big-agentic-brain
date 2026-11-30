"""Extra tables for the aliases benchmark: agent conditions against each other, replicates pooled, examples, friction. Stdlib only.
Usage: python -I -X utf8 aliases_extra.py <raw dir>"""
import glob, json, os, random, collections, statistics, sys

raw = sys.argv[1]


def load(lab):
    out = {}
    for f in sorted(glob.glob(os.path.join(raw, lab, "results", "*.json"))):
        r = json.load(open(f, encoding="utf-8"))
        out[r["repo_key"]] = r
    return out


def pq(labs):
    d = {}
    for i, lab in enumerate(labs):
        for rk, r in load(lab).items():
            for q in r["questions"]:
                ids = q["ids"][:5]
                rank = ids.index(q["gold"]) + 1 if q["gold"] in ids else 0
                d[(i, rk, q["id"])] = (float(rank == 1), float(rank > 0), 1.0 / rank if rank else 0.0)
    return d


def boot(a, b, keys, col, n=1000):
    rnd = random.Random(20261129)
    ds = []
    for _ in range(n):
        s = [keys[rnd.randrange(len(keys))] for _ in keys]
        ds.append(sum(a[k][col] - b[k][col] for k in s) / len(s))
    ds.sort()
    return round(100 * sum(a[k][col] - b[k][col] for k in keys) / len(keys), 1), round(100 * ds[25], 1), round(100 * ds[974], 1)


G = {"T-cur": ["s12-haiku-T-cur", "s12-haiku-T-cur-r2"], "T-A": ["s12-haiku-T-A", "s12-haiku-T-A-r2"], "T-B": ["s12-haiku-T-B", "s12-haiku-T-B-r2"],
     "P-cur": ["s12-haiku-P-cur"], "P-A": ["s12-haiku-P-A"], "P-B": ["s12-haiku-P-B"],
     "script_text": ["s12-script_text", "s12-script_text"], "script_full": ["s12-script_full", "s12-script_full"]}
# script stores repeated so that the keys line up with the two-replicate agent groups (same questions, counted twice)
P = {g: pq(l) for g, l in G.items()}


def report(a, b):
    ka = sorted(set(P[a]) & set(P[b]))
    print("%-12s minus %-12s n=%d" % (a, b, len(ka)), " ".join("%s %s" % (nm, boot(P[a], P[b], ka, c)) for c, nm in ((0, "first"), (1, "top5"), (2, "mrr"))))


print("== Haiku form T, two replicates pooled (480 question-answers per condition), diff in points (estimate, lo, hi)")
for g in ("T-cur", "T-A", "T-B"):
    ks = sorted(P[g])
    print("%-8s n=%d first %.1f top5 %.1f mrr %.1f" % (g, len(ks), *(100 * sum(P[g][k][c] for k in ks) / len(ks) for c in range(3))))
for a, b in (("T-A", "T-cur"), ("T-B", "T-cur"), ("T-B", "T-A"), ("T-cur", "script_text"), ("T-A", "script_text"), ("T-B", "script_text"),
             ("T-cur", "script_full"), ("T-B", "script_full")):
    report(a, b)
print("\n== Haiku form P (one run)")
for a, b in (("P-A", "P-cur"), ("P-B", "P-cur")):
    report(a, b)
print("\n== write behaviour per replicate")
for lab in ("s12-haiku-T-cur", "s12-haiku-T-cur-r2", "s12-haiku-T-A", "s12-haiku-T-A-r2", "s12-haiku-T-B", "s12-haiku-T-B-r2"):
    R = load(lab)
    ss = [s for r in R.values() for s in r["agent_sessions"]]
    al = sum(1 for s in ss if s["first_learn_aliases"])
    tg = sum(1 for s in ss if s["first_learn_tags"])
    ex = sum(1 for s in ss if s["n_learn_calls"] > 1)
    err = collections.Counter()
    for s in ss:
        for c in s["calls"]:
            if c["tool"] == "bab_learn" and ((c["result"] or "").startswith("Unknown appliesTo") or (c["result"] or "").startswith("Not saved")):
                err[(c["result"] or "")[:28]] += 1
    cost = sum(s["cost_usd"] or 0 for s in ss)
    print("%-22s sessions %d, first call with alias %d, with tag %d, sessions with a 2nd learn %d, errors %s, cost %.2f" % (lab, len(ss), al, tg, ex, dict(err), cost))
print("\n== candidate A: did the agent follow the hint")
for lab in ("s12-haiku-T-A", "s12-haiku-T-A-r2", "s12-haiku-P-A", "s4-sonnet-T-A"):
    ss = [s for r in load(lab).values() for s in r["agent_sessions"]]
    hinted = [s for s in ss if any("aliasHint" in (c["result"] or "") for c in s["calls"] if c["tool"] == "bab_learn")]
    fol = [s for s in hinted if any(c["tool"] == "bab_learn" and c["supersedes"] and c["aliases"] for c in s["calls"])]
    print("%-20s saves without aliases (hint shown) %d, agent made the repair call %d" % (lab, len(hinted), len(fol)))
print("\n== candidate B: refusals and give-ups")
for lab in ("s12-haiku-T-B", "s12-haiku-T-B-r2", "s12-haiku-P-B", "s4-sonnet-T-B"):
    ss = [s for r in load(lab).values() for s in r["agent_sessions"]]
    ref = sum(1 for s in ss for c in s["calls"] if c["tool"] == "bab_learn" and "aliases are required" in (c["result"] or ""))
    sc = sum(1 for s in ss for c in s["calls"] if c["tool"] == "bab_learn" and (c["result"] or "").startswith("MCP error") or False)
    print("%-20s sessions %d, refusals for missing aliases %d, not stored %d, mean calls %.2f" % (lab, len(ss), ref, sum(1 for s in ss if not s["stored"]), sum(s["n_calls"] for s in ss) / len(ss)))
print("\n== kinds of agent-written aliases and tags (Haiku T, current build, replicate 1)")
R = load("s12-haiku-T-cur")
tagc = collections.Counter(t for r in R.values() for s in r["agent_sessions"] for t in ((s["kept"] or {}).get("tags") or []))
print("top tags:", tagc.most_common(12))
words = [len(a.split()) for r in R.values() for s in r["agent_sessions"] for a in ((s["kept"] or {}).get("aliases") or [])]
print("alias length in words: median", statistics.median(words), "n aliases", len(words))
DS = {}
for f in glob.glob(os.path.join(os.environ.get("COMPARISON_WORK") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".work"), "data", "*__*.json")):
    d = json.load(open(f, encoding="utf-8"))
    DS[os.path.basename(f)[:-5]] = {m["id"]: m for m in d["memories"]}
dsw = [len(a.split()) for rk, r in R.items() for mid in r["sample"] for a in DS[rk][mid]["aliases"]]
print("dataset alias length in words: median", statistics.median(dsw), "n", len(dsw), " dataset tags/mem 3.0, aliases/mem %.2f" % (len(dsw) / 120))
overlap = []
for rk, r in R.items():
    for s in r["agent_sessions"]:
        k = s["kept"]
        if k and k["aliases"]:
            dsal = {a.lower() for a in DS[rk][s["id"]]["aliases"]}
            overlap.append(len(dsal & {a.lower() for a in k["aliases"]}))
print("agent aliases identical to a dataset alias: %d of %d memories with aliases" % (sum(1 for o in overlap if o), len(overlap)))
print("\n== examples (T, current build, replicate 1): agent vs dataset")
n = 0
for rk, r in R.items():
    for s in r["agent_sessions"]:
        k = s["kept"]
        if k and k["aliases"] and n < 3 and s["id"] in DS[rk]:
            print(rk, s["id"], "| title:", DS[rk][s["id"]]["title"][:90], "\n    agent  tags", k["tags"], "aliases", k["aliases"], "\n    author tags", DS[rk][s["id"]]["tags"], "aliases", DS[rk][s["id"]]["aliases"])
            n += 1
