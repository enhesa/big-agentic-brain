"""big_rival_lib.py: in-container adapter for the three rivals (same library calls and mem0 config as run_rival10.py).
make(which, store_dir) -> Store with add(text) -> 'ok'|'refused:<msg>' (raises on real errors), search(q, k) -> [text]."""
import asyncio
import json
import os

WARM = False


class Store:
    def __init__(self, which, d):
        self.which = which
        if which == "mms":
            os.environ.update({"MCP_MEMORY_BASE_DIR": d, "MCP_MEMORY_STORAGE_BACKEND": "sqlite_vec",
                               "MCP_MEMORY_SQLITE_PATH": os.path.join(d, "mem.db")})
            from importlib.metadata import version
            from mcp_memory_service.services.memory_service import MemoryService
            from mcp_memory_service.storage.sqlite_vec import SqliteVecMemoryStorage
            self.loop = asyncio.new_event_loop()
            st = SqliteVecMemoryStorage(os.path.join(d, "mem.db"))
            self.loop.run_until_complete(st.initialize())
            self.svc = MemoryService(st)
            self.version = "mcp-memory-service " + version("mcp-memory-service")
        elif which == "mempalace":
            os.environ.update({"MEMPALACE_PALACE_PATH": os.path.join(d, "palace"), "MEMPALACE_CONFIG_DIR": os.path.join(d, "cfg")})
            from importlib.metadata import version
            from mempalace.mcp_server import tool_add_drawer, tool_search
            self.f_add, self.f_search = tool_add_drawer, tool_search
            self.version = "mempalace " + version("mempalace")
        elif which == "mem0":
            os.environ["MEM0_TELEMETRY"] = "False"
            os.environ["MEM0_DIR"] = d
            from importlib.metadata import version
            from mem0 import Memory
            self.m0 = Memory.from_config({
                "embedder": {"provider": "fastembed", "config": {"model": "sentence-transformers/all-MiniLM-L6-v2", "embedding_dims": 384}},
                "vector_store": {"provider": "qdrant", "config": {"path": os.path.join(d, "qdrant"), "embedding_model_dims": 384,
                                                                  "collection_name": "bench", "on_disk": True}},
                "llm": {"provider": "openai", "config": {"model": "unused", "openai_base_url": "http://127.0.0.1:9/v1", "api_key": "unused"}},
                "history_db_path": os.path.join(d, "history.db")})
            self.version = "mem0ai " + version("mem0ai") + " (raw, infer=False)"
        else:
            raise SystemExit("unknown rival")

    def add(self, t):
        if self.which == "mms":
            r = self.loop.run_until_complete(self.svc.store_memory(content=t))
            if not r.get("success", False):
                return "refused:" + json.dumps(r, default=str)[:200]
            return "ok"
        if self.which == "mempalace":
            r = self.f_add(wing="team", room="notes", content=t, added_by="bench")
            if not r.get("success", True):
                return "refused:" + json.dumps(r, default=str)[:200]
            return "ok"
        self.m0.add(t, user_id="team", infer=False)
        return "ok"

    def search(self, q, k):
        if self.which == "mms":
            r = self.loop.run_until_complete(self.svc.retrieve_memories(query=q, n_results=k))
            return [x.get("content", "") for x in r.get("memories", [])]
        if self.which == "mempalace":
            r = self.f_search(q, limit=k)
            return [h.get("text") or h.get("content") or h.get("document") for h in (r.get("results") or r.get("hits") or [])]
        return [x["memory"] for x in self.m0.search(q, top_k=k, filters={"user_id": "team"}).get("results", [])]


def make(which, d):
    return Store(which, d)
