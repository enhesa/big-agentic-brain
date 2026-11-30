"""rivals_common.py: in-container adapter for the three rival stores (mms, mempalace, mem0). Imported by store_ops.py and the mem0 wrapper.
Same library calls and the same mem0 config as run_rival10.py. Store paths come from the container env (/data)."""
import asyncio
import json
import os
import sys

K = 5


def mem0_config():
    return {"embedder": {"provider": "fastembed", "config": {"model": "sentence-transformers/all-MiniLM-L6-v2", "embedding_dims": 384}},
            "vector_store": {"provider": "qdrant", "config": {"path": "/data/qdrant", "embedding_model_dims": 384,
                                                              "collection_name": "bench", "on_disk": True}},
            "llm": {"provider": "openai", "config": {"model": "unused", "openai_base_url": "http://127.0.0.1:9/v1", "api_key": "unused"}},
            "history_db_path": "/data/history.db"}


class Store:
    """add(text) -> record id; search(q, k) -> [(record id, text)]; dump() -> [(record id, full text)]"""

    def __init__(self, which):
        self.which = which
        if which == "mms":
            from importlib.metadata import version
            from mcp_memory_service.services.memory_service import MemoryService
            from mcp_memory_service.storage.sqlite_vec import SqliteVecMemoryStorage
            self.loop = asyncio.new_event_loop()
            self.st = SqliteVecMemoryStorage(os.environ["MCP_MEMORY_SQLITE_PATH"])
            self.loop.run_until_complete(self.st.initialize())
            self.svc = MemoryService(self.st)
            self.version = "mcp-memory-service " + version("mcp-memory-service")
        elif which == "mempalace":
            from importlib.metadata import version
            from mempalace import mcp_server as m
            self.m = m
            self.version = "mempalace " + version("mempalace")
        elif which == "mem0":
            os.environ["MEM0_TELEMETRY"] = "False"
            from importlib.metadata import version
            from mem0 import Memory
            self.m0 = Memory.from_config(mem0_config())
            self.version = "mem0ai " + version("mem0ai") + " (raw, infer=False)"
        else:
            raise SystemExit("unknown rival")

    def add(self, text):
        if self.which == "mms":
            r = self.loop.run_until_complete(self.svc.store_memory(content=text))
            if not r.get("success", False):
                raise RuntimeError(json.dumps(r, default=str)[:300])
            return (r.get("memory") or {}).get("content_hash")
        if self.which == "mempalace":
            r = self.m.tool_add_drawer(wing="team", room="notes", content=text, added_by="bench")
            if not r.get("success", True):
                raise RuntimeError(json.dumps(r, default=str)[:300])
            return r.get("drawer_id")
        r = self.m0.add(text, user_id="team", infer=False)
        res = r.get("results") or []
        if not res:
            raise RuntimeError(json.dumps(r, default=str)[:300])
        return res[0]["id"]

    def search(self, q, k=K):
        if self.which == "mms":
            r = self.loop.run_until_complete(self.svc.retrieve_memories(query=q, n_results=k))
            return [(x.get("content_hash"), x.get("content", "")) for x in r.get("memories", [])][:k]
        if self.which == "mempalace":
            r = self.m.tool_search(q, limit=k)
            return [(h.get("drawer_id"), h.get("text") or "") for h in (r.get("results") or [])][:k]
        r = self.m0.search(q, top_k=k, filters={"user_id": "team"})
        return [(x["id"], x["memory"]) for x in r.get("results", [])][:k]

    def dump(self):
        if self.which == "mms":
            # versioned updates leave the parent in the table, flagged superseded_by; the store's own search hides it, so the dump does too
            hidden = {r[0] for r in self.st.conn.execute("SELECT content_hash FROM memories WHERE superseded_by IS NOT NULL AND superseded_by != ''")}
            return [(x.content_hash, x.content) for x in self.loop.run_until_complete(self.st.get_all_memories())
                    if x.content_hash not in hidden and not (x.metadata or {}).get("superseded_by")]
        if self.which == "mempalace":
            out, off = [], 0
            while True:
                r = self.m.tool_list_drawers(limit=100, offset=off)
                ds = r.get("drawers") or []
                for d in ds:
                    g = self.m.tool_get_drawer(d["drawer_id"])
                    out.append((d["drawer_id"], g.get("content") or g.get("text") or d.get("content_preview") or ""))
                off += len(ds)
                if not ds or off >= (r.get("total") or 0):
                    return out
        r = self.m0.get_all(filters={"user_id": "team"}, top_k=1000)
        return [(x["id"], x["memory"]) for x in r.get("results", [])]


def text_of(m):
    """The 'full' config text of run_rival10.py: title, body, aliases joined with '; ', tags joined with ', ', blank line between."""
    parts = [m["title"], m["body"]]
    if m["aliases"]:
        parts.append("; ".join(m["aliases"]))
    if m["tags"]:
        parts.append(", ".join(m["tags"]))
    return "\n\n".join(parts)
