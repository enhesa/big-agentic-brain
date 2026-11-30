"""Score the aliases benchmark. Stdlib only.
Usage: python -I -X utf8 aliases_score.py <raw dir> <out json>
Reads <raw>/<label>/results/<repo>.json. Labels: s12-script_text, s12-script_full, s4-script_*, s<N>-<model>-<form>-<build>.
Prints write behaviour and retrieval with paired bootstrap (1000 resamples, seed 20261129) against the script_text and script_full stores of the same sample."""
import glob, json, os, random, statistics, sys, collections

raw, outp = sys.argv[1], sys.argv[2]
labels = sorted(d for d in os.listdir(raw) if os.path.isdir(os.path.join(raw, d)))
R = {}
for lab in labels:
    R[lab] = {}
    for f in sorted(glob.glob(os.path.join(raw, lab, "results", "*.json"))):
        r = json.load(open(f, encoding="utf-8"))
        R[lab][r["repo_key"]] = r


def per_question(lab):
    out = {}
    for rk, r in R[lab].items():
        for q in r["questions"]:
            ids = q["ids"][:5]
            rank = ids.index(q["gold"]) + 1 if q["gold"] in ids else 0
            out[(rk, q["id"])] = (1.0 if rank == 1 else 0.0, 1.0 if rank else 0.0, 1.0 / rank if rank else 0.0, q["type"])
    return out


PQ = {lab: per_question(lab) for lab in labels}


def means(pq, keys, col):
    return sum(pq[k][col] for k in keys) / len(keys)


def boot(a, b, keys, col, n=1000, seed=20261129):
    rnd = random.Random(seed)
    diffs = []
    for _ in range(n):
        s = [keys[rnd.randrange(len(keys))] for _ in keys]
        diffs.append(sum(a[k][col] - b[k][col] for k in s) / len(s))
    diffs.sort()
    return diffs[int(0.025 * n)], diffs[int(0.975 * n) - 1]


def sample_of(lab):
    return lab.split("-")[0]


def writes(lab):
    ss = [s for r in R[lab].values() for s in r["agent_sessions"]]
    if not ss:
        return None
    n = len(ss)
    kept = [s["kept"] for s in ss if s["kept"]]
    first_al = sum(1 for s in ss if s["first_learn_aliases"])
    first_tg = sum(1 for s in ss if s["first_learn_tags"])
    kal = [len(k["aliases"]) for k in kept]
    ktg = [len(k["tags"]) for k in kept]
    return {"sessions": n, "stored": len(kept), "not_stored": n - len(kept),
            "first_call_with_alias": first_al, "first_call_with_tag": first_tg,
            "kept_with_alias": sum(1 for x in kal if x), "kept_with_tag": sum(1 for x in ktg if x),
            "median_aliases_kept": statistics.median(kal) if kal else None, "median_tags_kept": statistics.median(ktg) if ktg else None,
            "median_aliases_when_any": statistics.median([x for x in kal if x]) if any(kal) else None,
            "mean_calls": round(sum(s["n_calls"] for s in ss) / n, 2),
            "mean_learn_calls": round(sum(s["n_learn_calls"] for s in ss) / n, 2),
            "sessions_with_extra_learn": sum(1 for s in ss if s["n_learn_calls"] > 1),
            "refused_or_error_learn_calls": sum(s["n_learn_errors"] for s in ss),
            "sessions_searching_first": sum(1 for s in ss if s["calls"] and s["calls"][0]["tool"] == "bab_search"),
            "title_changed": sum(1 for k in kept if not k["title_same"]), "body_changed": sum(1 for k in kept if not k["body_same"]),
            "timed_out": sum(1 for s in ss if s["timed_out"]),
            "cost_usd": round(sum(s["cost_usd"] or 0 for s in ss), 3),
            "median_seconds": statistics.median(s["seconds"] for s in ss)}


out = {"writes": {}, "retrieval": {}}
print("== WRITES (agent runs)")
for lab in labels:
    w = writes(lab)
    if w:
        out["writes"][lab] = w
        print(lab, json.dumps(w))
print("\n== RETRIEVAL (first / top5 / MRR, percent; diff vs script_text and vs script_full with 95% paired bootstrap CI, points)")
for lab in labels:
    pq = PQ[lab]
    keys = sorted(pq)
    if not keys:
        continue
    smp = sample_of(lab)
    row = {"n_questions": len(keys), "first": 100 * means(pq, keys, 0), "top5": 100 * means(pq, keys, 1), "mrr": 100 * means(pq, keys, 2)}
    for ref in ("script_text", "script_full"):
        rl = smp + "-" + ref
        if rl in PQ and rl != lab and set(PQ[rl]) == set(keys):
            for ci, name in ((0, "first"), (1, "top5"), (2, "mrr")):
                lo, hi = boot(pq, PQ[rl], keys, ci)
                row["d_%s_vs_%s" % (name, ref)] = [round(100 * (means(pq, keys, ci) - means(PQ[rl], keys, ci)), 1), round(100 * lo, 1), round(100 * hi, 1)]
    out["retrieval"][lab] = row
    print(lab, "n=%d first %.1f top5 %.1f mrr %.1f" % (len(keys), row["first"], row["top5"], row["mrr"]),
          {k: v for k, v in row.items() if k.startswith("d_")})
# By alias presence inside agent runs (retrieval of memories with vs without aliases)
print("\n== AGENT-RUN RETRIEVAL BY WHETHER THE KEPT MEMORY HAS ALIASES")
for lab in labels:
    if lab not in out["writes"]:
        continue
    has, no = [], []
    for rk, r in R[lab].items():
        st = r["stores"]
        for q in r["questions"]:
            ids = q["ids"][:5]
            s = st.get(q["gold"])
            hit = (q["gold"] in ids, bool(ids) and ids[0] == q["gold"])
            (has if s and s["aliases"] else no).append(hit)
    f = lambda L: (len(L), round(100 * sum(h[0] for h in L) / len(L), 1) if L else None, round(100 * sum(h[1] for h in L) / len(L), 1) if L else None)
    out["retrieval"][lab]["by_alias"] = {"with": f(has), "without": f(no)}
    print(lab, "with aliases (n,top5,first):", f(has), "without:", f(no))
json.dump(out, open(outp, "w"), indent=1)
