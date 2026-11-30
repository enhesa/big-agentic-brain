"""big_run_bab.py: BAB runner for the big bench. Stdlib only, run on the host with python -I -X utf8.
Usage: big_run_bab.py <dataset.json> <base_url> <default|text_only> <image_ref> <out.json>
Same mapping as run_bab10.py (POST /api/learnings title/body/tags/aliases; GET /api/learnings?q=...&limit=5), default and text_only only.
One actor, as in run_bab10.py; 429 is retried and counted (BAB allows 2000 requests a minute per identity).
Prints one line per 1000 writes; aborts after 3 consecutive FAILs (non-200/201/409 or exception)."""
import datetime
import json
import os
import platform
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ds_path, base, cfg, image, out_path = sys.argv[1], sys.argv[2].rstrip("/"), sys.argv[3], sys.argv[4], sys.argv[5]
assert cfg in ("default", "text_only")
K = 5
ACTORS = ["bench@example.com"]
ds = json.load(open(ds_path, encoding="utf-8"))
RATE = []


def call(method, path, body=None, actor=0):
    h = {"content-type": "application/json", "X-Bab-Actor-Email": ACTORS[0], "X-Bab-Actor-Name": "Bench Runner"}
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(8):
        req = urllib.request.Request(base + path, data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                b = json.loads(raw)
            except ValueError:
                b = {"raw": raw.decode("utf-8", "replace")[:300]}
            if e.code == 429:
                RATE.append(path)
                time.sleep(min(10, 1 + attempt * 2))
                continue
            return e.code, b
    return 429, {"error": "rate limited after retries"}


def find_id(o):
    if isinstance(o, dict):
        if isinstance(o.get("id"), str):
            return o["id"]
        for k in ("learning", "created", "result"):
            if k in o:
                g = find_id(o[k])
                if g:
                    return g
    return None


st, ready = call("GET", "/api")
assert st == 200, (st, ready)
back, refused, other, write_ms, consec = {}, [], [], [], 0
t0 = time.perf_counter()
for i, m in enumerate(ds["memories"]):
    p = {"title": m["title"], "body": m["body"]}
    if cfg != "text_only":
        p["tags"], p["aliases"] = m["tags"], m["aliases"]
    t = time.perf_counter()
    try:
        st, b = call("POST", "/api/learnings", p, i)
    except Exception as e:
        st, b = -1, {"exc": repr(e)[:200]}
    write_ms.append((time.perf_counter() - t) * 1000)
    if st in (200, 201):
        consec = 0
        nid = find_id(b)
        if nid:
            back[nid] = m["id"]
        else:
            other.append({"id": m["id"], "status": st, "body": "no id"})
    elif st == 409:
        consec = 0
        cands = b.get("candidates") or b.get("duplicates") or b.get("similar") or []
        refused.append({"id": m["id"], "kind": m["kind"], "candidates": [c.get("id") for c in cands if isinstance(c, dict)][:3]})
    else:
        consec += 1
        other.append({"id": m["id"], "status": st, "body": str(b)[:200]})
        print("FAIL", m["id"], st, str(b)[:120], flush=True)
        if consec >= 3:
            print("ABORT 3 consecutive failures", flush=True)
            sys.exit(2)
    if (i + 1) % 500 == 0:
        print("ok", i + 1, "of", len(ds["memories"]), "elapsed_s", round(time.perf_counter() - t0), "last500_ms_avg", round(sum(write_ms[-500:]) / 500),
              "409", len(refused), "429", len(RATE), flush=True)
ingest_s = time.perf_counter() - t0
for r in refused:  # map candidate ids back to dataset ids
    r["candidates"] = [back.get(c, c) for c in r["candidates"]]
json.dump({"back": back, "write_ms": write_ms, "ingest_s": ingest_s}, open(out_path + ".load.json", "w"))  # kept in case the search phase fails
out, empty, sfail = [], 0, 0
for qi, q in enumerate(ds["questions"]):
    t = time.perf_counter()
    for attempt in range(3):
        try:
            st, b = call("GET", "/api/learnings?" + urllib.parse.urlencode({"q": q["question"], "limit": K}))
            if st == 200:
                break
        except Exception as e:
            st, b = -1, {"exc": repr(e)[:100]}
        time.sleep(2)
    dt = (time.perf_counter() - t) * 1000
    if st != 200:
        sfail += 1
        print("FAIL search", q["id"], st, str(b)[:100], flush=True)
        out.append({"id": q["id"], "ids": [], "ms": round(dt, 2), "error": st})
        if sfail >= 3 and sfail == qi + 1:
            sys.exit(3)
        continue
    ids = [back.get(r.get("id")) for r in b.get("results", [])][:K]
    empty += 0 if ids else 1
    out.append({"id": q["id"], "ids": ids, "ms": round(dt, 2)})
    if (qi + 1) % 200 == 0:
        print("ok search", qi + 1, "of", len(ds["questions"]), flush=True)
res = {"system": "bab", "config": cfg, "dataset": ds.get("name"), "k": K, "version": image,
       "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
       "host": {"python": platform.python_version(), "cpus": os.cpu_count()},
       "n_memories": len(ds["memories"]), "stored": len(back), "refused_409": refused, "write_errors_other": other,
       "questions_with_no_results": empty, "rate_limited_calls": len(RATE), "ingest_total_s": round(ingest_s, 2),
       "write_kind": [m["kind"] for m in ds["memories"]], "write_ms": [round(x, 2) for x in write_ms], "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print("done bab", ds.get("name"), cfg, "stored", len(back), "/", len(ds["memories"]), "409:", len(refused), "other:", len(other),
      "empty:", empty, "429:", len(RATE), "ingest_s", round(ingest_s), flush=True)
