"""store_ops.py: runs INSIDE the throwaway rival container (docker exec). Usage: python store_ops.py <mms|mempalace|mem0> <write|dump|ask>
Reads JSON on stdin, writes the result to /tmp/store_ops_result.json in the container (some libraries hijack stdout).
write: [{id,text}] -> {ids:{id:record id}, failed:[{id,err}]}   dump: -> [[record id, text]]   ask: [{id,question}] -> [{id,hits:[[record id,text]],ms}]"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
real_out = sys.stdout
sys.stdout = sys.stderr  # library prints go to stderr

which, op = sys.argv[1], sys.argv[2]
arg = json.load(sys.stdin)
if op == "settle":
    # An MCP server started by a finished agent session can outlive it for a moment and still hold the store (mempalace allows one writer).
    # Wait up to 4 s for it to exit, then stop it. Only processes of this throwaway container are touched.
    import signal
    pat = {"mms": "memory server", "mempalace": "mempalace/mcp_server", "mem0": "mem0_mcp_wrapper"}[which]
    def lingering():
        out = []
        for d in os.listdir("/proc"):
            if d.isdigit() and int(d) != os.getpid():
                try:
                    cl = open("/proc/%s/cmdline" % d, "rb").read().replace(bytes([0]), b" ").decode("utf-8", "replace")
                except OSError:
                    continue
                if (pat in cl or pat.replace("/", ".") in cl) and "store_ops" not in cl:
                    out.append(int(d))
        return out
    t0 = time.time()
    while lingering() and time.time() - t0 < 4:
        time.sleep(0.5)
    left = lingering()
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for pid in left:
            try:
                os.kill(pid, sig)
            except OSError:
                pass
        time.sleep(1)
        left = lingering()
        if not left:
            break
    open("/tmp/store_ops_result.json", "w").write(json.dumps({"waited_s": round(time.time() - t0, 1), "killed": bool(left) or time.time() - t0 >= 4}))
    sys.exit(0)
from rivals_common import Store, K  # noqa: E402
s = Store(which)
if op == "write":
    ids, failed = {}, []
    for m in arg:
        try:
            ids[m["id"]] = s.add(m["text"])
        except Exception as e:  # recorded, run goes on
            failed.append({"id": m["id"], "err": repr(e)[:300]})
    res = {"ids": ids, "failed": failed, "version": s.version}
elif op == "dump":
    res = [[a, b] for a, b in s.dump()]
elif op == "ask":
    res = []
    for q in arg:
        t = time.perf_counter()
        hits = s.search(q["question"], K)
        res.append({"id": q["id"], "hits": [[a, b] for a, b in hits], "ms": round((time.perf_counter() - t) * 1000, 1)})
else:
    raise SystemExit("unknown op")
open("/tmp/store_ops_result.json", "w", encoding="utf-8").write(json.dumps(res))
