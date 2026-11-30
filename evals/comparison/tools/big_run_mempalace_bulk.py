"""big_run_mempalace_bulk.py: MemPalace 3.11.0 with the store loaded in batches: the same ids, chunking (config chunk_size) and metadata as tool_add_drawer,
written with the collection's batched upsert (one call per 200 memories) instead of one tool_add_drawer call per memory. Search is tool_search().
Runs inside bab-big-mempalace (no network). Usage: big_run_mempalace_bulk.py <dataset.json> <out.json>. 'full' text mapping. Write latency not measured per memory."""
import datetime, json, os, shutil, sys, time
from datetime import datetime as dt
sys.path.insert(0, "/app")
import big_rival_lib as L

ds = json.load(open(sys.argv[1], encoding="utf-8"))
out_path = sys.argv[2]
STORE = "/store/run"
shutil.rmtree(STORE, ignore_errors=True)
os.makedirs(STORE)
s = L.make("mempalace", STORE)
import mempalace.mcp_server as tw


def text_of(m):
    parts = [m["title"], m["body"]]
    if m["aliases"]:
        parts.append("; ".join(m["aliases"]))
    if m["tags"]:
        parts.append(", ".join(m["tags"]))
    return "\n\n".join(parts)


texts = [text_of(m) for m in ds["memories"]]
id_of = {t: m["id"] for t, m in zip(texts, ds["memories"])}
col = tw._get_collection(create=True)
cs = tw._config.chunk_size
t0 = time.perf_counter()
B = 200
nchunks = 0
for i in range(0, len(texts), B):
    ids, docs, metas = [], [], []
    for t in texts[i:i + B]:
        t = tw.sanitize_content(t)
        did = tw.make_drawer_id_from_content("team", "notes", t)
        now = dt.now().isoformat()
        base = {"wing": "team", "room": "notes", "source_file": "", "added_by": "bench", "filed_at": now, "id_recipe": tw.ID_RECIPE, "last_modified": now}
        if len(t) <= cs:
            ids.append(did); docs.append(t); metas.append({**base, "chunk_index": 0})
        else:
            for k in range(0, len(t), cs):
                ids.append("%s_chunk_%06d" % (did, k // cs)); docs.append(t[k:k + cs]); metas.append({**base, "chunk_index": k // cs, "parent_drawer_id": did})
    col.upsert(ids=ids, documents=docs, metadatas=metas)
    nchunks += len(ids)
    if (i // B) % 10 == 0:
        print("ok", min(i + B, len(texts)), "of", len(texts), "chunks", nchunks, "elapsed_s", round(time.perf_counter() - t0), flush=True)
ingest = time.perf_counter() - t0
out, unmapped, empty = [], 0, 0
for q in ds["questions"]:
    t1 = time.perf_counter()
    hits = s.search(q["question"], 5)
    ms = (time.perf_counter() - t1) * 1000
    ids = []
    for h in hits:
        i = id_of.get(h)
        unmapped += 0 if i else 1
        ids.append(i)
    empty += 0 if hits else 1
    out.append({"id": q["id"], "ids": ids, "ms": round(ms, 2)})
size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(STORE) for f in fs)
res = {"system": "mempalacebulk", "config": "full", "dataset": ds["name"], "k": 5, "version": s.version, "loader": "batched collection.upsert, same ids/chunks/metadata as tool_add_drawer",
       "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "n_memories": len(texts), "chunks": nchunks, "refused": [], "write_failures": [],
       "unmapped_hits": unmapped, "questions_with_no_results": empty, "ingest_total_s": round(ingest, 2), "store_bytes": size, "bulk": True,
       "write_kind": [m["kind"] for m in ds["memories"]], "write_ms": [round(ingest * 1000 / len(texts), 3)] * len(texts), "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print("done mempalacebulk", ds["name"], "ingest_s", round(ingest), "chunks", nchunks, "unmapped", unmapped, "empty", empty, "store_MB", size // 1e6, flush=True)
