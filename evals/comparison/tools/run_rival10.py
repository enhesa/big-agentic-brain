"""bench10 rival runner. Runs INSIDE a container that mounts only the work dir (data/, results/, this file).
Usage: python run_rival10.py <mms|mempalace|mem0> <dataset-name> <full|text_only>
One process and one fresh store (on /dev/shm) per dataset and config; HOME stays on the work dir so the embedding model is downloaded once. Search = question as written, k=5. Hits mapped to ids by exact text.
full      = title, body, aliases joined with '; ', tags joined with ', ', as separate lines
text_only = title and body."""
import asyncio
import datetime
import json
import os
import platform
import shutil
import statistics
import sys
import tempfile
import time

which = sys.argv[1]
names = [sys.argv[2]]
CFGS = [sys.argv[3]]
HERE = os.path.dirname(os.path.abspath(__file__))
K = 5
os.makedirs("/dev/shm/memb", exist_ok=True)


def text_of(m, cfg):
    if cfg == "text_only":
        return m["title"] + "\n\n" + m["body"]
    parts = [m["title"], m["body"]]
    if m["aliases"]:
        parts.append("; ".join(m["aliases"]))
    if m["tags"]:
        parts.append(", ".join(m["tags"]))
    return "\n\n".join(parts)


def make(which, d):
    """returns add(text), search(q,k) -> [text], version"""
    if which == "mms":
        os.environ.update({"MCP_MEMORY_BASE_DIR": d, "MCP_MEMORY_STORAGE_BACKEND": "sqlite_vec",
                           "MCP_MEMORY_SQLITE_PATH": os.path.join(d, "mem.db")})
        from importlib.metadata import version
        from mcp_memory_service.services.memory_service import MemoryService
        from mcp_memory_service.storage.sqlite_vec import SqliteVecMemoryStorage
        loop = asyncio.new_event_loop()
        st = SqliteVecMemoryStorage(os.path.join(d, "mem.db"))
        loop.run_until_complete(st.initialize())
        svc = MemoryService(st)

        def add(t):
            r = loop.run_until_complete(svc.store_memory(content=t))
            if not r.get("success", False):
                raise RuntimeError(json.dumps(r, default=str)[:300])

        def search(q, k):
            r = loop.run_until_complete(svc.retrieve_memories(query=q, n_results=k))
            return [x.get("content", "") for x in r.get("memories", [])]
        return add, search, "mcp-memory-service " + version("mcp-memory-service")
    if which == "mempalace":
        os.environ.update({"MEMPALACE_PALACE_PATH": os.path.join(d, "palace"), "MEMPALACE_CONFIG_DIR": os.path.join(d, "cfg")})
        from importlib.metadata import version
        from mempalace.mcp_server import tool_add_drawer, tool_search

        def add(t):
            r = tool_add_drawer(wing="team", room="notes", content=t, added_by="bench")
            if not r.get("success", True):
                raise RuntimeError(json.dumps(r, default=str)[:300])

        def search(q, k):
            r = tool_search(q, limit=k)
            hits = r.get("results") or r.get("hits") or []
            return [h.get("text") or h.get("content") or h.get("document") for h in hits]
        return add, search, "mempalace " + version("mempalace")
    if which == "mem0":
        os.environ["MEM0_TELEMETRY"] = "False"
        os.environ["MEM0_DIR"] = d
        from importlib.metadata import version
        from mem0 import Memory
        config = {
            "embedder": {"provider": "fastembed", "config": {"model": "sentence-transformers/all-MiniLM-L6-v2", "embedding_dims": 384}},
            "vector_store": {"provider": "qdrant", "config": {"path": os.path.join(d, "qdrant"), "embedding_model_dims": 384,
                                                              "collection_name": "bench", "on_disk": True}},
            "llm": {"provider": "openai", "config": {"model": "unused", "openai_base_url": "http://127.0.0.1:9/v1", "api_key": "unused"}},
            "history_db_path": os.path.join(d, "history.db"),
        }
        m0 = Memory.from_config(config)

        def add(t):
            m0.add(t, user_id="team", infer=False)

        def search(q, k):
            return [x["memory"] for x in m0.search(q, top_k=k, filters={"user_id": "team"}).get("results", [])]
        return add, search, "mem0ai " + version("mem0ai") + " (raw, infer=False)"
    raise SystemExit("unknown system")


for name in names:
    ds = json.load(open(os.path.join(HERE, "data", name + ".json"), encoding="utf-8"))
    for cfg in CFGS:
        t_cfg = time.perf_counter()
        d = tempfile.mkdtemp(prefix="b10_", dir="/dev/shm/memb")
        try:
            add, search, ver = make(which, d)
            id_of, collisions, failed = {}, 0, []
            write_ms = []
            t0 = time.perf_counter()
            for m in ds["memories"]:
                t = text_of(m, cfg)
                if t in id_of:
                    collisions += 1
                id_of[t] = m["id"]
                t1 = time.perf_counter()
                try:
                    add(t)
                except Exception as e:  # recorded, run goes on
                    failed.append({"id": m["id"], "err": repr(e)[:200]})
                write_ms.append((time.perf_counter() - t1) * 1000)
            ingest_s = time.perf_counter() - t0
            out, unmapped, empty = [], 0, 0
            for q in ds["questions"]:
                t1 = time.perf_counter()
                hits = search(q["question"], K)
                ms = (time.perf_counter() - t1) * 1000
                ids = []
                for h in hits[:K]:
                    i = id_of.get(h)
                    unmapped += 0 if i else 1
                    ids.append(i)
                empty += 0 if hits else 1
                out.append({"id": q["id"], "ids": ids, "ms": round(ms, 2)})
            res = {"system": which, "config": cfg, "repo": ds["repo"], "k": K, "version": ver,
                   "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                   "host": {"python": platform.python_version(), "cpus": os.cpu_count()},
                   "n_memories": len(ds["memories"]), "write_failures": failed, "text_collisions": collisions,
                   "unmapped_hits": unmapped, "questions_with_no_results": empty,
                   "write_ms": [round(x, 2) for x in write_ms], "ingest_total_s": round(ingest_s, 2), "questions": out}
            os.makedirs(os.path.join(HERE, "results"), exist_ok=True)
            json.dump(res, open(os.path.join(HERE, "results", "%s__%s__%s.json" % (which, cfg, name)), "w", encoding="utf-8"))
            print(which, name, cfg, "mems", len(ds["memories"]), "failed", len(failed), "unmapped", unmapped,
                  "empty", empty, "secs", round(time.perf_counter() - t_cfg, 1), flush=True)
        finally:
            shutil.rmtree(d, ignore_errors=True)
