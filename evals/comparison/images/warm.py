import os, sys, tempfile
sys.path.insert(0, "/app")
os.environ.update({"MCP_MEMORY_BASE_DIR": "/tmp/w", "MCP_MEMORY_STORAGE_BACKEND": "sqlite_vec", "MCP_MEMORY_SQLITE_PATH": "/tmp/w/mem.db",
                   "MEMPALACE_PALACE_PATH": "/tmp/w/palace", "MEMPALACE_CONFIG_DIR": "/tmp/w/cfg"})
os.makedirs("/tmp/w", exist_ok=True)
import big_rival_lib as L
L.WARM = True
s = L.make(sys.argv[1], "/tmp/w")
s.add("warm up text about deployment of services")
print(s.search("deployment", 3))
