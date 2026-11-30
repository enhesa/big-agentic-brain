"""bench10 scorer. Stdlib only. Run: python -I -X utf8 score10.py   -> writes out/tables.md and out/summary.json"""
import glob
import json
import os
import random
import statistics

print("== bab-bench10 score10: scores every results file by memory id and writes tables.")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # evals/comparison
WORK = os.environ.get("COMPARISON_WORK") or os.path.join(ROOT, ".work")
RESULTS = os.environ.get("COMPARISON_RESULTS") or os.path.join(WORK, "results")
OUT = os.environ.get("COMPARISON_OUT") or os.path.join(WORK, "out")
os.makedirs(OUT, exist_ok=True)
TYPES = ["direct", "situational", "lookalike", "update"]
K = 5
rng = random.Random(20261127)

repos = sorted(os.path.basename(p)[:-5] for p in glob.glob(os.path.join(ROOT, "datasets", "*__*.json")))
DS = {r: json.load(open(os.path.join(ROOT, "datasets", r + ".json"), encoding="utf-8")) for r in repos}
DS["pooled"] = json.load(open(os.path.join(WORK, "data", "pooled.json"), encoding="utf-8"))  # build it with pool_datasets.py
group = {r: DS[r]["group"] for r in repos}

RES = {}  # (label, repo) -> result
for p in glob.glob(os.path.join(RESULTS, "*__*__*.json")):
    r = json.load(open(p, encoding="utf-8"))
    RES[(r["system"] + ":" + r["config"], r["repo"] if r["repo"] == "pooled" else os.path.basename(p).split("__", 2)[2][:-5])] = r
labels = sorted({k[0] for k in RES}, key=lambda s: (s.split(":")[0] != "bab", s))


def score_q(q, ids):
    """returns dict h1,h5,rr (all types) and up (update only)"""
    gold = q["gold"]
    rank = ids.index(gold) + 1 if gold in ids else None
    s = {"h1": int(rank == 1), "h5": int(rank is not None and rank <= K), "rr": 1.0 / rank if rank else 0.0}
    if q["type"] == "update":
        old = q.get("old")
        rank_old = ids.index(old) + 1 if old in ids else None
        s["up"] = int(rank is not None and (rank_old is None or rank < rank_old))
    return s


def rows_for(label, repo):
    r = RES.get((label, repo))
    if not r:
        return None
    by = {x["id"]: x["ids"] for x in r["questions"]}
    out = []
    for q in DS[repo]["questions"]:
        s = score_q(q, by.get(q["id"], []))
        s.update(type=q["type"], overlap=q["overlap"], repo=repo, qid=q["id"])
        out.append(s)
    return out


def m(rows, key):
    return sum(x[key] for x in rows) / len(rows) if rows else float("nan")


def metric_for(rows, t):
    """t in TYPES -> hit@1, hit@5, mrr (update -> pass share in 'up')"""
    sel = [x for x in rows if x["type"] == t]
    if t == "update":
        return {"n": len(sel), "pass": m(sel, "up")}
    return {"n": len(sel), "h1": m(sel, "h1"), "h5": m(sel, "h5"), "mrr": m(sel, "rr")}


def pct(x):
    return "n/a" if x != x else "%.0f%%" % (100 * x)


def f2(x):
    return "n/a" if x != x else "%.2f" % x


per = {}  # label -> repo -> rows
for lab in labels:
    for r in repos + ["pooled"]:
        rr = rows_for(lab, r)
        if rr is not None:
            per.setdefault(lab, {})[r] = rr
have10 = {lab: [r for r in repos if r in per.get(lab, {})] for lab in labels}

md = []
summary = {}


def table(title, header, rows):
    md.append("\n### " + title + "\n")
    md.append("| " + " | ".join(header) + " |")
    md.append("|" + "|".join("---" for _ in header) + "|")
    for r in rows:
        md.append("| " + " | ".join(str(c) for c in r) + " |")


# 1. macro over repos with min/max and bootstrap CI over questions
def boot(rows, key, n=1000):
    if not rows:
        return (float("nan"),) * 2
    vals = [x[key] for x in rows]
    means = []
    for _ in range(n):
        means.append(sum(vals[rng.randrange(len(vals))] for _ in vals) / len(vals))
    means.sort()
    return means[int(0.025 * n)], means[int(0.975 * n) - 1]


for t in TYPES:
    key = "up" if t == "update" else "h5"
    hdr = ["system:config", "repos", "n questions", "hit@5 mean of repos" if t != "update" else "update pass, mean of repos", "min", "max", "95% CI (questions)"]
    if t != "update":
        hdr += ["hit@1 mean", "MRR mean"]
    rows = []
    for lab in labels:
        rs = have10[lab]
        if not rs:
            continue
        pr = [metric_for(per[lab][r], t) for r in rs]
        pr = [p for p in pr if p["n"]]
        if not pr:
            continue
        vals = [p["pass" if t == "update" else "h5"] for p in pr]
        allq = [x for r in rs for x in per[lab][r] if x["type"] == t]
        lo, hi = boot(allq, key)
        row = [lab, len(pr), sum(p["n"] for p in pr), pct(sum(vals) / len(vals)), pct(min(vals)), pct(max(vals)), "%s to %s" % (pct(lo), pct(hi))]
        if t != "update":
            row += [pct(sum(p["h1"] for p in pr) / len(pr)), f2(sum(p["mrr"] for p in pr) / len(pr))]
        rows.append(row)
        summary.setdefault(lab, {})[t] = {"mean": sum(vals) / len(vals), "min": min(vals), "max": max(vals), "ci": [lo, hi], "n": sum(p["n"] for p in pr)}
    table("Type: %s (mean over the 10 repo runs; bootstrap over questions)" % t, hdr, rows)

# 2. per repo hit@5 (all non-update types) and update pass, n per cell
for t in TYPES:
    key = "pass" if t == "update" else "h5"
    rows = []
    for lab in labels:
        row = [lab]
        for r in repos:
            if r in per.get(lab, {}):
                mm = metric_for(per[lab][r], t)
                row.append("%s (n=%d)" % (pct(mm[key]), mm["n"]) if mm["n"] else "-")
            else:
                row.append("-")
        rows.append(row)
    table("Per repo, %s %s" % (t, "update pass" if t == "update" else "hit@5"), ["system:config"] + repos, rows)

# 3. pooled store
rows = []
for lab in labels:
    if "pooled" in per.get(lab, {}):
        rr = per[lab]["pooled"]
        row = [lab]
        for t in TYPES:
            mm = metric_for(rr, t)
            row.append("-" if not mm["n"] else ("%s (n=%d)" % (pct(mm["pass"]), mm["n"]) if t == "update" else "%s / %s / %s (n=%d)" % (pct(mm["h1"]), pct(mm["h5"]), f2(mm["mrr"]), mm["n"])))
        rows.append(row)
table("Pooled store (all 10 repos in one store): hit@1 / hit@5 / MRR; update = pass share", ["system:config"] + TYPES, rows)

# 4. first place counts. Metric per repo: hit@5, hit@1, MRR over direct+situational+lookalike; update pass.
def repo_metric(lab, r, name):
    rows = per[lab][r]
    if name == "update":
        sel = [x for x in rows if x["type"] == "update"]
        return m(sel, "up") if sel else None
    sel = [x for x in rows if x["type"] != "update"]
    return m(sel, {"hit@1": "h1", "hit@5": "h5", "MRR": "rr"}[name])


rows = []
for name in ["hit@1", "hit@5", "MRR", "update"]:
    first = {lab: 0 for lab in labels}
    bab_rank = {}
    for r in repos:
        vals = {lab: repo_metric(lab, r, name) for lab in labels if r in per.get(lab, {})}
        vals = {k: v for k, v in vals.items() if v is not None}
        if not vals:
            continue
        best = max(vals.values())
        for k, v in vals.items():
            if abs(v - best) < 1e-9:
                first[k] += 1
        order = sorted(vals.values(), reverse=True)
        for k in vals:
            if k == "bab:default":
                bab_rank[r] = 1 + sum(1 for v in order if v > vals[k] + 1e-9)
    rows.append([name, "; ".join("%s %d" % (k, v) for k, v in first.items() if v), "BAB default rank per repo (1 = best, ties share): " + ", ".join("%s" % bab_rank.get(r, "-") for r in repos)])
table("Repos where each system ranks first (ties count for all tied); all configurations compete", ["metric", "first place in N repos", "BAB default's rank by repo (repo order below)"], rows)
md.append("\nRepo order: " + ", ".join(repos))

# 5. business vs code
rows = []
for lab in labels:
    row = [lab]
    for g in ("business", "code"):
        rs = [r for r in have10[lab] if group[r] == g]
        for t in ("direct", "situational", "lookalike", "update"):
            pr = [metric_for(per[lab][r], t) for r in rs]
            pr = [p for p in pr if p["n"]]
            if not pr:
                row.append("-")
            else:
                row.append(pct(sum(p["pass" if t == "update" else "h5"] for p in pr) / len(pr)))
    rows.append(row)
table("Business vs code (hit@5; update = pass), mean of repos", ["system:config"] + ["%s %s" % (g, t) for g in ("business", "code") for t in TYPES], rows)

# 6. word overlap thirds (all non-update questions on the 10 repo runs)
ov = sorted(x["overlap"] for r in repos for x in rows_for(labels[0], r) or [] if x["type"] != "update")
if ov:
    c1, c2 = ov[len(ov) // 3], ov[2 * len(ov) // 3]
    md.append("\nOverlap cut points (share of question content words found in the gold memory): low < %.2f <= middle < %.2f <= high" % (c1, c2))
    rows = []
    for lab in labels:
        allq = [x for r in have10[lab] for x in per[lab][r] if x["type"] != "update"]
        row = [lab]
        for lo, hi in ((-1, c1), (c1, c2), (c2, 2)):
            sel = [x for x in allq if lo <= x["overlap"] < hi] if lo > -1 else [x for x in allq if x["overlap"] < hi]
            row.append("%s (n=%d)" % (pct(m(sel, "h5")), len(sel)) if sel else "-")
        rows.append(row)
    table("hit@5 by word overlap, direct+situational+lookalike pooled over the 10 repos", ["system:config", "low", "middle", "high"], rows)

# 7. latency
def p95(v):
    v = sorted(v)
    return v[min(len(v) - 1, int(0.95 * len(v)))]


rows = []
for lab in labels:
    w, q = [], []
    for r in have10[lab]:
        res = RES[(lab, r)]
        w += res["write_ms"]
        q += [x["ms"] for x in res["questions"]]
    if w:
        rows.append([lab, "%.1f / %.1f" % (statistics.median(w), p95(w)), "%.1f / %.1f" % (statistics.median(q), p95(q)), len(w), len(q)])
table("Latency ms, median / p95, over the 10 repo runs. BAB is called over HTTP (localhost, Docker); rivals in-process in a container.", ["system:config", "write", "search", "writes", "searches"], rows)

# 8. BAB write facts
rows = []
for lab in [l for l in labels if l.startswith("bab:")]:
    st = ref = repl = wrong = other = alt = empty = rate = 0
    mem = 0
    for r in repos + ["pooled"]:
        res = RES.get((lab, r))
        if not res:
            continue
        mem += res["n_memories"]
        st += res["stored"]
        ref += len(res["refused_409"])
        for x in res["refused_409"]:
            if x.get("replaces") and x["candidates"] and x["candidates"][0] == x["replaces"]:
                repl += 1
            if x.get("retried_with") and not x.get("candidate_was_replaced_memory"):
                wrong += 1
        other += len(res["write_errors_other"])
        alt += len(res["altered_on_readback"])
        empty += res["questions_with_no_results"]
        rate += res.get("rate_limited_calls", 0)
    rows.append([lab, mem, st, ref, repl, wrong, other, alt, empty, rate])
table("BAB writes, summed over the 11 runs per config (10 repos + pooled)", ["config", "memories sent", "stored", "409 refused", "409 whose first candidate is the memory being replaced", "hint retries that superseded the wrong memory", "other write errors", "altered on read-back", "questions with no results", "429 retries"], rows)

# 9. added after the first scoring pass (analysis only, no change to runs or metrics): the 4 out-of-the-box configurations head to head
CORE = [l for l in ["bab:default", "mem0:full", "mempalace:full", "mms:full"] if l in per]
rows = []
for name in ["hit@1", "hit@5", "MRR", "update"]:
    first = {lab: 0 for lab in CORE}
    sole = {lab: 0 for lab in CORE}
    ranks = []
    for r in repos:
        vals = {lab: repo_metric(lab, r, name) for lab in CORE}
        best = max(vals.values())
        win = [k for k, v in vals.items() if abs(v - best) < 1e-9]
        for k in win:
            first[k] += 1
        if len(win) == 1:
            sole[win[0]] += 1
        ranks.append(1 + sum(1 for v in vals.values() if v > vals["bab:default"] + 1e-9))
    rows.append([name, "; ".join("%s %d (alone %d)" % (k, first[k], sole[k]) for k in CORE), ", ".join(str(x) for x in ranks)])
table("Head to head, the 4 same-information configurations only (BAB default vs each rival full). hit@1, hit@5, MRR over direct+situational+lookalike", ["metric", "first or tied first in N of 10 repos (alone first)", "BAB default rank per repo, 1 to 4"], rows)

# 10. paired bootstrap of the difference BAB default minus rival full, over questions of the 10 repo runs
def paired(la, lb, t, key, n=1000):
    a = {(x["repo"], x["qid"]): x[key] for r in repos for x in per[la][r] if x["type"] == t}
    b = {(x["repo"], x["qid"]): x[key] for r in repos for x in per[lb][r] if x["type"] == t}
    d = [a[k] - b[k] for k in a]
    ms = sorted(sum(d[rng.randrange(len(d))] for _ in d) / len(d) for _ in range(n))
    return sum(d) / len(d), ms[int(0.025 * n)], ms[int(0.975 * n) - 1]


rows = []
for lb in CORE[1:]:
    row = [lb]
    for t, key in (("direct", "h1"), ("direct", "h5"), ("situational", "h1"), ("situational", "h5"), ("lookalike", "h1"), ("update", "up")):
        mu, lo, hi = paired("bab:default", lb, t, key)
        row.append("%+.0f (%+.0f to %+.0f)" % (100 * mu, 100 * lo, 100 * hi))
    rows.append(row)
table("BAB default minus rival full, percentage points, paired bootstrap 95% interval over questions (an interval that includes 0 = no measurable difference)", ["rival", "direct hit@1", "direct hit@5", "situational hit@1", "situational hit@5", "lookalike hit@1", "update pass"], rows)
rows = []
for la, lb in (("bab:text_only", "mem0:text_only"), ("bab:text_only", "mempalace:text_only"), ("bab:text_only", "mms:text_only"), ("bab:default", "bab:text_only"), ("bab:supersede", "bab:default"), ("bab:hint", "bab:default")):
    row = [la + " minus " + lb]
    for t, key in (("direct", "h1"), ("direct", "h5"), ("situational", "h1"), ("situational", "h5"), ("lookalike", "h1"), ("update", "up")):
        mu, lo, hi = paired(la, lb, t, key)
        row.append("%+.0f (%+.0f to %+.0f)" % (100 * mu, 100 * lo, 100 * hi))
    rows.append(row)
table("Other paired differences, percentage points (95% interval)", ["pair", "direct hit@1", "direct hit@5", "situational hit@1", "situational hit@5", "lookalike hit@1", "update pass"], rows)

# 11. refused writes by memory kind, 10 repo runs (not pooled)
rows = []
for lab in labels:
    c = {"update": 0, "lookalike": 0, "base": 0, "old": 0}
    tot = 0
    for r in repos:
        res = RES.get((lab, r))
        kind = {m["id"]: m["kind"] for m in DS[r]["memories"]}
        for x in (res.get("refused_409") if lab.startswith("bab") else res.get("write_failures")) or []:
            c[kind[x["id"]]] += 1
            tot += 1
    rows.append([lab, tot, c["update"], c["lookalike"], c["base"] + c["old"]])
table("Writes refused as duplicates, 10 repo runs (640 memories: 72 new halves of update pairs, 56 look-alike second halves). In bab:hint every refusal is retried with supersedes, so nothing stays refused", ["system:config", "refused", "of which update memories", "look-alike memories", "other"], rows)

open(os.path.join(OUT, "tables.md"), "w", encoding="utf-8").write("\n".join(md) + "\n")
json.dump(summary, open(os.path.join(OUT, "summary.json"), "w"), indent=1)
print("wrote", os.path.join(OUT, "tables.md"))
