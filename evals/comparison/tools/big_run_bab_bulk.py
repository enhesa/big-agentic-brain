"""big_run_bab_bulk.py: BAB with the store bulk-loaded straight into its SQLite table (no HTTP write, so no duplicate guard), then searched over HTTP.
Why: the HTTP write path costs more as the store grows (duplicate check), so 10k and 50k cannot be loaded through it in the time budget.
Usage: big_run_bab_bulk.py <dataset.json> <container> <base_url> <default|text_only> <image_ref> <out.json> ; host side, stdlib only.
Search phase is identical to big_run_bab.py. Write latency is not measured (one batch); only the batch load time."""
import datetime, json, os, subprocess, sys, tempfile, time, urllib.parse, urllib.request, uuid

ds_path, cname, base, cfg, image, out_path = sys.argv[1:7]
HERE = os.path.dirname(os.path.abspath(__file__))
ds = json.load(open(ds_path, encoding="utf-8"))
K = 5
ns = uuid.UUID("12345678-1234-5678-1234-567812345678")
back, rows = {}, []
for m in ds["memories"]:
    i = str(uuid.uuid5(ns, ds["name"] + cfg + m["id"]))
    back[i] = m["id"]
    rows.append({"id": i, "title": m["title"], "body": m["body"], "tags": [] if cfg == "text_only" else m["tags"], "aliases": [] if cfg == "text_only" else m["aliases"]})
tmp = tempfile.mkdtemp(prefix="bigbulk_", dir=os.path.dirname(out_path))
bp = os.path.join(tmp, "batch.json")
json.dump(rows, open(bp, "w", encoding="utf-8"))
env = dict(os.environ)
subprocess.run(["docker", "cp", bp, cname + ":/tmp/batch.json"], check=True)
subprocess.run(["docker", "cp", os.path.join(HERE, "big_bulk_load.mjs"), cname + ":/tmp/big_bulk_load.mjs"], check=True)
t0 = time.perf_counter()
p = subprocess.run(["docker", "exec", cname, "node", "/tmp/big_bulk_load.mjs", "/tmp/batch.json", "/tmp/load.json"], env=env, capture_output=True, text=True)
print(p.stdout.strip(), p.stderr.strip()[:300], flush=True)
if p.returncode:
    sys.exit(2)
load = json.loads(subprocess.run(["docker", "exec", cname, "cat", "/tmp/load.json"], env=env, capture_output=True, text=True).stdout)
os.remove(bp)
os.rmdir(tmp)
H = {"X-Bab-Actor-Email": "bench@example.com", "X-Bab-Actor-Name": "Bench Runner"}
out, empty, sfail = [], 0, 0
for qi, q in enumerate(ds["questions"]):
    t = time.perf_counter()
    st, b = -1, {}
    for attempt in range(3):
        try:
            req = urllib.request.Request(base + "/api/learnings?" + urllib.parse.urlencode({"q": q["question"], "limit": K}), headers=H)
            with urllib.request.urlopen(req, timeout=120) as r:
                st, b = r.status, json.loads(r.read())
            break
        except Exception as e:
            st, b = -1, {"exc": repr(e)[:100]}
            time.sleep(2)
    dt = (time.perf_counter() - t) * 1000
    if st != 200:
        sfail += 1
        print("FAIL search", q["id"], st, flush=True)
        out.append({"id": q["id"], "ids": [], "ms": round(dt, 2), "error": st})
        if sfail >= 3 and sfail == qi + 1:
            sys.exit(3)
        continue
    ids = [back.get(r.get("id")) for r in b.get("results", [])][:K]
    empty += 0 if ids else 1
    out.append({"id": q["id"], "ids": ids, "ms": round(dt, 2)})
    if (qi + 1) % 200 == 0:
        print("ok search", qi + 1, flush=True)
res = {"system": "babbulk", "config": cfg, "dataset": ds["name"], "k": K, "version": image, "loader": "direct INSERT into learnings (no HTTP write, no duplicate guard)",
       "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "n_memories": len(rows), "stored": load["count"],
       "refused_409": [], "write_errors_other": [], "questions_with_no_results": empty, "ingest_total_s": round(load["load_s"], 2),
       "write_kind": [m["kind"] for m in ds["memories"]], "write_ms": [round(load["load_s"] * 1000 / len(rows), 3)] * len(rows), "bulk": True, "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print("done babbulk", ds["name"], cfg, "stored", load["count"], "load_s", round(load["load_s"], 1), "empty", empty, flush=True)
