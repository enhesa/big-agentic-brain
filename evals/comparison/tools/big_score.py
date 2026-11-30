"""big_score.py: scores results-big/*.json. Usage: python -I -X utf8 big_score.py <results-big dir> <data dir with bigNk.json>
Writes <results-big>/tables.md. Questions come from the dataset files (gold, type, old, answer). Scored by memory id, top 5.
Bootstrap: 1000 resamples of questions, seed 20261127, paired against bab:default on the same dataset."""
import glob
import json
import os
import random
import re
import statistics
import sys

RES, DATA = sys.argv[1], sys.argv[2]
TYPES = ["direct", "situational", "lookalike", "update"]
STOP = set("the a an and or of to in on for with is are was were be been it its this that these those at by from as not no do does did can how what which when where who why if then than so but about into over under use used using have has had will would should could may might must your you we our they their there here also only any all each other more most some such via per".split())


def load_ds(name, cache={}):
    if name not in cache:
        d = json.load(open(os.path.join(DATA, name + ".json"), encoding="utf-8"))
        cache[name] = ({q["id"]: q for q in d["questions"]}, {m["id"]: m for m in d["memories"]}, d)
    return cache[name]


def score_q(q, ids):
    gold = q["gold"]
    rank = ids.index(gold) + 1 if gold in ids else None
    s = {"h1": int(rank == 1), "h5": int(rank is not None), "rr": 1.0 / rank if rank else 0.0, "type": q["type"]}
    if q["type"] == "update":
        ro = ids.index(q["old"]) + 1 if q.get("old") in ids else None
        s["up"] = int(rank is not None and (ro is None or rank < ro))
    return s


def pct(x):
    return "%.1f%%" % (100 * x)


def pctl(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(round(p / 100 * (len(v) - 1))))] if v else float("nan")


runs = {}
for f in sorted(x for x in glob.glob(os.path.join(RES, "*__*__*.json")) if not x.endswith(".load.json")):
    r = json.load(open(f, encoding="utf-8"))
    ds = r.get("dataset") or r.get("repo")
    lab = "%s:%s" % (r["system"], r["config"])
    qs, mems, _ = load_ds(ds)
    per = {x["id"]: score_q(qs[x["id"]], x["ids"]) for x in r["questions"]}
    runs[(lab, ds)] = {"r": r, "per": per, "ans": {x["id"]: x["ids"] for x in r["questions"]}}

dsets = sorted({d for _, d in runs}, key=lambda d: (len(d), d))
labels = sorted({l for l, _ in runs})
md = []


def table(title, hdr, rows):
    md.append("\n### " + title + "\n")
    md.append("| " + " | ".join(hdr) + " |")
    md.append("|" + "---|" * len(hdr))
    for r in rows:
        md.append("| " + " | ".join(str(c) for c in r) + " |")


rnd = random.Random(20261127)


def mean(sel, key):
    return sum(x[key] for x in sel) / len(sel) if sel else float("nan")


def boot_diff(a, b, key, ids, n=1000):
    """paired: mean(a)-mean(b) over question ids; returns (diff, lo, hi) in points"""
    d = [a[i][key] - b[i][key] for i in ids]
    if not d:
        return None
    m = sum(d) / len(d)
    bs = []
    rr = random.Random(20261127)
    for _ in range(n):
        s = sum(d[rr.randrange(len(d))] for _ in range(len(d))) / len(d)
        bs.append(s)
    bs.sort()
    return 100 * m, 100 * bs[24], 100 * bs[974]


for ds in dsets:
    rows = []
    for lab in labels:
        k = (lab, ds)
        if k not in runs:
            continue
        r, per = runs[k]["r"], runs[k]["per"]
        row = [lab]
        for t in ["direct", "situational", "lookalike"]:
            sel = [x for x in per.values() if x["type"] == t]
            row.append("%s / %s / %.3f" % (pct(mean(sel, "h5")), pct(mean(sel, "h1")), mean(sel, "rr")))
        ds_sel = [x for x in per.values() if x["type"] in ("direct", "situational")]
        row.append("%s / %s / %.3f" % (pct(mean(ds_sel, "h5")), pct(mean(ds_sel, "h1")), mean(ds_sel, "rr")))
        up = [x for x in per.values() if x["type"] == "update"]
        row.append(pct(mean(up, "up")))
        wm = r["write_ms"]
        sm = [x["ms"] for x in r["questions"]]
        row += ["%.0f / %.0f" % (statistics.median(wm), pctl(wm, 95)), "%.0f / %.0f" % (statistics.median(sm), pctl(sm, 95))]
        size = r.get("store_bytes")
        if size is None:
            sf = os.path.join(RES, "%s__%s__%s.size.txt" % (r["system"], r["config"], ds))
            if os.path.exists(sf):
                try:
                    size = int(open(sf).read().split()[0]) * 1024
                except ValueError:
                    size = None
        row += ["%.0f s" % r["ingest_total_s"], "%.0f MB" % (size / 1e6) if size else "n/a"]
        refused = r.get("refused_409") or r.get("refused") or []
        row.append("%d of %d" % (r["n_memories"] - len(refused) - len(r.get("write_errors_other") or r.get("write_failures") or []), r["n_memories"]))
        rows.append(row)
    table("Store: %s (hit@5 / hit@1 / MRR per question type; update pass; latency median / p95 ms; load = time to write all memories)" % ds,
          ["system:config", "direct", "situational", "look-alike", "direct+situational", "update pass", "write ms", "search ms", "load time", "store size", "stored"], rows)

# paired differences vs bab:default
for ds, BL in [(d, bl) for d in dsets for bl in ("bab:default", "babbulk:default")]:
    base = runs.get((BL, ds))
    if not base:
        continue
    rows = []
    for lab in labels:
        if lab == BL or (lab, ds) not in runs:
            continue
        per = runs[(lab, ds)]["per"]
        row = [lab + " minus " + BL]
        ids_ds = [i for i in base["per"] if i in per and base["per"][i]["type"] in ("direct", "situational")]
        for key in ("h5", "h1", "rr"):
            b = boot_diff(per, base["per"], key, ids_ds)
            row.append("%+.1f (%+.1f to %+.1f)" % b if key != "rr" else "%+.3f (%+.3f to %+.3f)" % tuple(v / 100 for v in b))
        ids_up = [i for i in base["per"] if i in per and base["per"][i]["type"] == "update"]
        b = boot_diff(per, base["per"], "up", ids_up)
        row.append("%+.1f (%+.1f to %+.1f)" % b)
        rows.append(row)
    table("Paired difference to %s, %s, points, 95%% bootstrap interval over questions (direct+situational; MRR in absolute units). An interval with 0 = no measurable difference. Positive = the row system is ahead." % (BL, ds),
          ["comparison", "hit@5", "hit@1", "MRR", "update pass"], rows)


BUCKETS = [(0, 500), (500, 1000), (1000, 2500), (2500, 5000), (5000, 10000), (10000, 25000), (25000, 50000)]
rows = []
for ds in dsets:
    for lab in labels:
        if (lab, ds) not in runs:
            continue
        wm = runs[(lab, ds)]["r"]["write_ms"]
        row = [ds, lab]
        for a, b in BUCKETS:
            seg = wm[a:b]
            row.append("%.0f / %.0f" % (statistics.median(seg), pctl(seg, 95)) if len(seg) > 20 else "-")
        rows.append(row)
table("Write latency by position in the load (median / p95 ms for the writes number a to b): how the cost of a write grows with the store",
      ["store", "system:config"] + ["%d-%d" % x for x in BUCKETS], rows)

rows = []
for ds in dsets:
    for lab in labels:
        if (lab, ds) not in runs:
            continue
        r = runs[(lab, ds)]["r"]
        ref = r.get("refused_409") or r.get("refused") or []
        tgt = sum(1 for x in ref if not x["id"].startswith("dis/"))
        rows.append([ds, lab, len(ref), tgt, len(ref) - tgt, len(r.get("write_errors_other") or r.get("write_failures") or []), r.get("rate_limited_calls", "n/a"),
                     r.get("unmapped_hits", "n/a")])
table("Refused writes (duplicate guard) split into target memories (they cannot be found) and distractors; other write errors; BAB 429 retries; rival hits not mapped to an id (chunks of distractors)",
      ["store", "system:config", "refused", "of them targets", "of them distractors", "other write errors", "429 retries", "unmapped hits"], rows)

# distractor-answer estimate: for questions where a distractor is ranked first, how often does its text hold the answer's key terms?
def terms(s):
    return {w for w in re.findall(r"[a-z0-9_\-\.]{4,}", s.lower()) if w not in STOP}


rows, samples = [], []
for ds in dsets:
    qs, mems, _ = load_ds(ds)
    for lab in labels:
        if (lab, ds) not in runs:
            continue
        ans = runs[(lab, ds)]["ans"]
        tot = flagged = flagged6 = 0
        for qid, ids in ans.items():
            q = qs[qid]
            if q["type"] == "update" or not ids or not ids[0] or not ids[0].startswith("dis/"):
                continue
            tot += 1
            a = terms(q["answer"])
            if len(a) < 4:
                continue
            m = mems[ids[0]]
            txt = terms(m["title"] + " " + m["body"])
            cov = len(a & txt) / len(a)
            flagged6 += cov >= 0.6
            flagged += cov >= 0.8
            if cov >= 0.6:
                if len(samples) < 60 and lab in ('babbulk:default', 'mem0:full') and ds in ('big10k', 'big50k'):
                    samples.append((ds, lab, qid, round(cov, 2), q["question"][:110], m["title"][:90]))
        rows.append([ds, lab, tot, flagged, pct(flagged / tot) if tot else "n/a", flagged6, pct(flagged6 / tot) if tot else "n/a"])
table("Questions where a distractor ranks first, and how many of those distractors hold at least 80% of the answer's key terms (a crude screen, not proof the answer is there)",
      ["store", "system:config", "distractor ranked 1st", "holds >=80% of answer terms", "share", "holds >=60%", "share"], rows)
md.append("\nSample of cases with at least 60% coverage (for manual reading): store | system | question id | term coverage | question | distractor title\n")
for s in samples:
    md.append("- " + " | ".join(str(x) for x in s))

open(os.path.join(RES, "tables.md"), "w", encoding="utf-8").write("\n".join(md) + "\n")
print("\n".join(md)[:6000])
