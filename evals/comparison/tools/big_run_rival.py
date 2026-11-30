"""big_run_rival.py: runs INSIDE a bab-big-<rival> container (no network). One process, one fresh store per run.
Usage: python big_run_rival.py <mms|mempalace|mem0> <dataset.json> <out.json> [full|text_only]
Dataset: {memories:[{id,kind,title,body,tags,aliases}], questions:[...]} in write order. Mapping as MAPPING.md (full = title, body,
aliases '; ', tags ', ' as paragraphs; distractors have no tags or aliases). Prints one line per 1000 writes; aborts after 3 consecutive FAILs."""
import datetime, json, os, platform, shutil, sys, time
sys.path.insert(0, "/app")
import big_rival_lib as L

which, ds_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
cfg = sys.argv[4] if len(sys.argv) > 4 else "full"
K = 5
ds = json.load(open(ds_path, encoding="utf-8"))
STORE = "/store/run"
shutil.rmtree(STORE, ignore_errors=True)
os.makedirs(STORE)


def text_of(m):
    parts = [m["title"], m["body"]]
    if cfg == "full":
        if m["aliases"]:
            parts.append("; ".join(m["aliases"]))
        if m["tags"]:
            parts.append(", ".join(m["tags"]))
    return "\n\n".join(parts)


t0 = time.perf_counter()
s = L.make(which, STORE)
open_s = time.perf_counter() - t0
id_of, refused, failed, write_ms, consec = {}, [], [], [], 0
t0 = time.perf_counter()
for i, m in enumerate(ds["memories"]):
    t = text_of(m)
    id_of[t] = m["id"]
    t1 = time.perf_counter()
    try:
        r = s.add(t)
        consec = 0
        if r != "ok":
            refused.append({"id": m["id"], "msg": r})
    except Exception as e:
        failed.append({"id": m["id"], "err": repr(e)[:200]})
        consec += 1
        print("FAIL", m["id"], repr(e)[:120], flush=True)
        if consec >= 3:
            print("ABORT 3 consecutive failures", flush=True)
            sys.exit(2)
    write_ms.append((time.perf_counter() - t1) * 1000)
    if (i + 1) % 1000 == 0:
        print("ok", i + 1, "of", len(ds["memories"]), "elapsed_s", round(time.perf_counter() - t0), "refused", len(refused), flush=True)
ingest_s = time.perf_counter() - t0
out, unmapped, empty = [], 0, 0
for q in ds["questions"]:
    t1 = time.perf_counter()
    hits = s.search(q["question"], K)
    ms = (time.perf_counter() - t1) * 1000
    ids = []
    for h in hits[:K]:
        i = id_of.get(h)
        unmapped += 0 if i else 1
        ids.append(i)
    empty += 0 if hits else 1
    out.append({"id": q["id"], "ids": ids, "ms": round(ms, 2)})
size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(STORE) for f in fs)
res = {"system": which, "config": cfg, "dataset": ds.get("name"), "k": K, "version": s.version,
       "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
       "host": {"python": platform.python_version(), "cpus": os.cpu_count()},
       "n_memories": len(ds["memories"]), "refused": refused, "write_failures": failed, "unmapped_hits": unmapped,
       "questions_with_no_results": empty, "open_s": round(open_s, 2), "ingest_total_s": round(ingest_s, 2), "store_bytes": size,
       "write_kind": [m["kind"] for m in ds["memories"]], "write_ms": [round(x, 2) for x in write_ms], "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print("done", which, ds.get("name"), cfg, "refused", len(refused), "failed", len(failed), "unmapped", unmapped, "empty", empty,
      "ingest_s", round(ingest_s), "store_MB", size // 1e6, flush=True)
