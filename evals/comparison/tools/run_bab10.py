"""BAB runner for bench10. Stdlib only. Run on the host with python -I.
Usage: run_bab10.py <dataset.json> <base_url> <config> <image_ref> <out.json>
Mapping (fixed before the first scored run, see RESULTS.md):
  write  = POST /api/learnings {title, body, tags, aliases}   (text_only: title and body only)
  search = GET  /api/learnings?q=<question as written>&limit=5
Configs: default | hint | supersede | text_only (see the brief).
follow (added 2026-11-28, for BAB after the duplicate guard change): hint, plus on a 201 that lists a close match
marked differs=numbers the same memory is sent again with supersedes [that match, the copy just saved],
the call the reply's similarHint names. A mechanical agent that follows every hint."""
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
assert cfg in ("default", "hint", "supersede", "text_only", "follow"), cfg
K = 5
H = {"content-type": "application/json", "X-Bab-Actor-Email": "bench@example.com", "X-Bab-Actor-Name": "Bench Runner"}
ds = json.load(open(ds_path, encoding="utf-8"))
MEM = {m["id"]: m for m in ds["memories"]}


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(6):
        req = urllib.request.Request(base + path, data=data, headers=H, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                b = json.loads(raw)
            except ValueError:
                b = {"raw": raw.decode("utf-8", "replace")[:500]}
            if e.code == 429:
                time.sleep(2 + attempt * 3)
                RATE.append(path)
                continue
            return e.code, b
    return 429, {"error": "rate limited after retries"}


RATE = []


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


bab_id, back = {}, {}
refused, other_errors, wrong_supersede, followed = [], [], [], []


def payload_of(m):
    p = {"title": m["title"], "body": m["body"]}
    if cfg != "text_only":
        p["tags"] = m["tags"]
        p["aliases"] = m["aliases"]
    return p


def add(m):
    p = payload_of(m)
    if cfg == "supersede" and m["supersedes"] and m["supersedes"] in bab_id:
        p["supersedes"] = bab_id[m["supersedes"]]
    st, b = call("POST", "/api/learnings", p)
    if st == 409:
        cands = b.get("candidates") or b.get("duplicates") or b.get("similar") or []
        cids = [c.get("id") for c in cands if isinstance(c, dict)]
        refused.append({"id": m["id"], "kind": m["kind"], "replaces": m["supersedes"],
                        "candidates": [back.get(c, c) for c in cids], "body_keys": sorted(b.keys())})
        if cfg in ("hint", "follow") and cids:
            p["supersedes"] = cids[0]
            refused[-1]["retried_with"] = back.get(cids[0], cids[0])
            refused[-1]["candidate_was_replaced_memory"] = back.get(cids[0]) == m["supersedes"]
            st, b = call("POST", "/api/learnings", p)
        else:
            return
    if st not in (200, 201):
        other_errors.append({"id": m["id"], "status": st, "body": str(b)[:300]})
        return
    nid = find_id(b)
    assert nid, b
    if cfg == "follow":
        num = [s for s in (b.get("similar") or []) if isinstance(s, dict) and s.get("differs") == "numbers"]
        if num:
            p2 = payload_of(m)
            p2["supersedes"] = [num[0]["id"], nid]
            st2, b2 = call("POST", "/api/learnings", p2)
            followed.append({"id": m["id"], "kind": m["kind"], "replaces": m["supersedes"], "status": st2,
                             "target": back.get(num[0]["id"], num[0]["id"]),
                             "target_was_replaced_memory": back.get(num[0]["id"]) == m["supersedes"]})
            if st2 in (200, 201) and find_id(b2):
                nid = find_id(b2)
    bab_id[m["id"]] = nid
    back[nid] = m["id"]


st, ready = call("GET", "/api")
assert st == 200, (st, ready)
write_ms = []
t0 = time.perf_counter()
for m in ds["memories"]:
    t = time.perf_counter()
    add(m)
    write_ms.append((time.perf_counter() - t) * 1000)
ingest_s = time.perf_counter() - t0

altered = []
for did, bid in bab_id.items():
    st, b = call("GET", "/api/learnings/" + bid)
    got = b.get("learning", b) if isinstance(b, dict) else {}
    if st != 200 or got.get("title") != MEM[did]["title"] or got.get("body") != MEM[did]["body"]:
        altered.append({"id": did, "status": st, "title_same": got.get("title") == MEM[did]["title"],
                        "body_same": got.get("body") == MEM[did]["body"]})

out, query_ms, empty = [], [], 0
for q in ds["questions"]:
    t = time.perf_counter()
    st, b = call("GET", "/api/learnings?" + urllib.parse.urlencode({"q": q["question"], "limit": K}))
    assert st == 200, (st, b)
    dt = (time.perf_counter() - t) * 1000
    ids = [back.get(r.get("id")) for r in b.get("results", [])][:K]
    query_ms.append(dt)
    empty += 0 if ids else 1
    out.append({"id": q["id"], "ids": ids, "ms": round(dt, 2)})

res = {"system": "bab", "config": cfg, "repo": ds["repo"], "k": K, "version": image,
       "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
       "host": {"python": platform.python_version(), "cpus": os.cpu_count()},
       "n_memories": len(ds["memories"]), "stored": len(bab_id), "refused_409": refused,
       "write_errors_other": other_errors, "followed_similar_hint": followed, "altered_on_readback": altered, "questions_with_no_results": empty,
       "rate_limited_calls": len(RATE), "write_ms": [round(x, 2) for x in write_ms],
       "ingest_total_s": round(ingest_s, 2), "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print(ds["repo"], cfg, "stored", len(bab_id), "/", len(ds["memories"]), "409:", len(refused), "other err:", len(other_errors),
      "altered:", len(altered), "empty:", empty)
