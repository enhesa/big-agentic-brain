"""Real-agent writer for a rival memory system, bench10. Stdlib only. Run on the host with python -I -X utf8.
Usage: run_agent_rival10.py <mms|mempalace|mem0> <dataset.json> <container> <out.json> <work_dir> [model] [effort]
The container is already running (started by run_agent_rivals.sh), image has the pinned rival package, /data is its fresh store.

Same order, prompt and questions as run_agent10.py. Memories of kind base and old are written by script through the rival's own library calls
(one in-container call per run of consecutive script memories). Every memory of kind update or lookalike is written by a headless Claude Code session
(claude -p) that has only this rival's MCP server connected (stdio through docker exec). The prompt is the one of run_agent10.py with the product name removed.
After each session the store is dumped and diffed. At the end the questions are asked through the rival's search, k=5.
"""
import datetime
import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import time

print("== run_agent_rival10.py: real agent writes update and look-alike memories into one rival store, then the script asks the questions")
which, ds_path, CONT, out_path, work = sys.argv[1:6]
MODEL = sys.argv[6] if len(sys.argv) > 6 else "claude-sonnet-5-5"
EFFORT = sys.argv[7] if len(sys.argv) > 7 else "medium"
CAP_USD = float(os.environ.get("BENCH_CAP_USD", "0"))  # USD, 0 = no cap
LEDGER = os.environ.get("BENCH_LEDGER", "")
SESSION_TIMEOUT_S = 240
K = 5
ds = json.load(open(ds_path, encoding="utf-8"))
MEM = {m["id"]: m for m in ds["memories"]}
CLAUDE = shutil.which("claude")
assert CLAUDE, "claude CLI not found"
DOCKER = shutil.which("docker")
os.makedirs(os.path.join(work, "cwd"), exist_ok=True)
os.makedirs(os.path.join(work, "sessions"), exist_ok=True)
mcp_path = os.path.join(work, "mcp.json")
SERVER = {"mms": ["memory", "server"], "mempalace": ["python", "-m", "mempalace.mcp_server"],
          "mem0": ["python", "/work/tools-run/mem0_mcp_wrapper.py"]}[which]
json.dump({"mcpServers": {which: {"type": "stdio", "command": "docker", "args": ["exec", "-i", CONT] + SERVER}}}, open(mcp_path, "w"))

PROMPT = """You are a coding agent working in the repository {repo}. While working you established the fact below. It is correct and current as of today. Save it to the team's shared memory so that other agents find it. Use the title, body, tags and other wordings exactly as given. When you are done, reply with one line that says what you did.

Title: {title}

Body: {body}

Tags: {tags}

Other wordings people may search for: {aliases}
"""


def text_of(m):
    parts = [m["title"], m["body"]]
    if m["aliases"]:
        parts.append("; ".join(m["aliases"]))
    if m["tags"]:
        parts.append(", ".join(m["tags"]))
    return "\n\n".join(parts)


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip().lower()


TITLES = {i: norm(m["title"]) for i, m in MEM.items()}
FULL = {i: norm(text_of(m)) for i, m in MEM.items()}


def carries(text):
    """dataset ids whose title occurs in the record text; else the closest full text above 0.6 similarity; else []"""
    t = norm(text)
    hit = [i for i, ti in TITLES.items() if ti and ti in t]
    if hit:
        return sorted(hit)
    best, bi = 0.0, None
    for i, f in FULL.items():
        r = difflib.SequenceMatcher(None, t[:600], f[:600]).quick_ratio()
        if r > best:
            best, bi = r, i
    if bi and difflib.SequenceMatcher(None, t[:600], FULL[bi][:600]).ratio() >= 0.6:
        return [bi]
    return []


SETTLES = []


def settle():
    r = ops("settle", [], timeout=90, nosettle=True)
    SETTLES.append(r)


def ops(op, payload, timeout=420, nosettle=False):
    if op in ("write", "dump", "ask") and not nosettle:
        settle()
    p = subprocess.run([DOCKER, "exec", "-i", CONT, "python", "/work/tools-run/store_ops.py", which, op],
                       input=json.dumps(payload).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError("store_ops %s failed: rc=%s %s" % (op, p.returncode, p.stderr.decode("utf-8", "replace")[-600:]))
    c = subprocess.run([DOCKER, "exec", CONT, "cat", "/tmp/store_ops_result.json"], stdout=subprocess.PIPE, timeout=60)
    return json.loads(c.stdout.decode("utf-8"))


def text_res(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
    return str(content)


def spent():
    if not LEDGER or not os.path.exists(LEDGER):
        return 0.0
    t = 0.0
    for line in open(LEDGER, encoding="utf-8"):
        try:
            t += json.loads(line)["usd"]
        except (ValueError, KeyError):
            pass
    return t


state = {}      # record id -> text, as last seen in the store
script_rec = {}  # dataset id -> record id for script-written memories
script_failed, sessions, version = [], [], None


def flush(pending):
    global version
    if not pending:
        return
    r = ops("write", [{"id": m["id"], "text": text_of(m)} for m in pending])
    version = r["version"]
    for m in pending:
        rid = r["ids"].get(m["id"])
        if rid:
            script_rec[m["id"]] = rid
            state[rid] = text_of(m)
    script_failed.extend(r["failed"])
    pending.clear()


def agent_add(m):
    prompt = PROMPT.format(repo=ds["repo"], title=m["title"], body=m["body"], tags=", ".join(m["tags"]),
                           aliases="; ".join(m["aliases"]) or "(none)")
    log = os.path.join(work, "sessions", m["id"] + ".jsonl")
    settle()
    if CAP_USD and spent() >= CAP_USD:
        sessions.append({"id": m["id"], "kind": m["kind"], "skipped_cost_cap": True})
        return
    t = time.perf_counter()
    timed_out = False
    env = dict(os.environ, MCP_TIMEOUT="90000")
    try:
        p = subprocess.run([CLAUDE, "-p", "--strict-mcp-config", "--mcp-config", mcp_path, "--setting-sources", "project",
                            "--tools", "", "--model", MODEL, "--effort", EFFORT, "--output-format", "stream-json", "--verbose",
                            "--no-session-persistence", "--disable-slash-commands", "--permission-mode", "bypassPermissions"],
                           input=prompt.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           cwd=os.path.join(work, "cwd"), timeout=SESSION_TIMEOUT_S, env=env)
        raw, code = p.stdout.decode("utf-8", "replace"), p.returncode
    except subprocess.TimeoutExpired as e:
        raw, code, timed_out = (e.stdout or b"").decode("utf-8", "replace"), -1, True
    open(log, "w", encoding="utf-8", newline="\n").write(raw)
    calls, by_use, final, cost, tools_seen, mcp_status = [], {}, None, None, None, None
    for line in raw.splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get("type") == "system" and e.get("subtype") == "init":
            tools_seen = sorted(e.get("tools", []))
            mcp_status = e.get("mcp_servers")
        elif e.get("type") == "assistant":
            for c in e["message"].get("content", []):
                if c.get("type") == "tool_use":
                    rec = {"tool": c["name"], "input": c.get("input") or {}, "result": None, "is_error": None}
                    calls.append(rec)
                    by_use[c["id"]] = rec
        elif e.get("type") == "user":
            cont = e.get("message", {}).get("content", [])
            for c in cont if isinstance(cont, list) else []:
                if c.get("type") == "tool_result" and c.get("tool_use_id") in by_use:
                    by_use[c["tool_use_id"]]["result"] = text_res(c.get("content"))[:3000]
                    by_use[c["tool_use_id"]]["is_error"] = bool(c.get("is_error"))
        elif e.get("type") == "result":
            final, cost = (e.get("result") or "")[:400], e.get("total_cost_usd")
    if LEDGER and cost:
        with open(LEDGER, "a", encoding="utf-8") as f:
            f.write(json.dumps({"rival": which, "repo": ds["repo"], "id": m["id"], "usd": cost}) + "\n")
    # what changed in the store during this session
    cur = {a: b for a, b in ops("dump", [])}
    added = [r for r in cur if r not in state]
    removed = [r for r in state if r not in cur]
    changed = [r for r in cur if r in state and cur[r] != state[r]]
    delta = {"added": [{"rec": r, "carries": carries(cur[r]), "title_same": norm(m["title"]) in norm(cur[r]),
                        "body_same": norm(m["body"]) in norm(cur[r]), "text": cur[r][:600]} for r in added],
             "removed": [{"rec": r, "carries": carries(state[r]), "script_written": [d for d, x in script_rec.items() if x == r]} for r in removed],
             "changed": [{"rec": r, "was_carries": carries(state[r]), "now_carries": carries(cur[r]), "text_now": cur[r][:600]} for r in changed]}
    state.clear()
    state.update(cur)
    sessions.append({"id": m["id"], "kind": m["kind"], "partner": m.get("supersedes") or m.get("lookalike_of"),
                     "tools_called": [c["tool"] for c in calls], "calls": calls, "final": final, "cost_usd": cost,
                     "seconds": round(time.perf_counter() - t, 1), "exit": code, "timed_out": timed_out,
                     "mcp_status": mcp_status, "tool_count_seen": len(tools_seen or []), "store_delta": delta})


t0 = time.perf_counter()
pending = []
for m in ds["memories"]:
    if m["kind"] in ("update", "lookalike"):
        flush(pending)
        agent_add(m)
        s = sessions[-1]
        d = s.get("store_delta") or {}
        print("  agent", m["id"], m["kind"], [c.split("__")[-1] for c in s.get("tools_called", [])] or s.get("skipped_cost_cap"),
              "+%d -%d ~%d" % (len(d.get("added", [])), len(d.get("removed", [])), len(d.get("changed", []))), s.get("seconds"), "s", flush=True)
    else:
        pending.append(m)
flush(pending)
ingest_s = time.perf_counter() - t0

final_dump = ops("dump", [])
records = [{"rec": a, "text": b, "carries": carries(b)} for a, b in final_dump]
rec_carries = {r["rec"]: r["carries"] for r in records}
script_state = {}
cur = {a: b for a, b in final_dump}
for did, rid in script_rec.items():
    script_state[did] = "deleted" if rid not in cur else ("unchanged" if cur[rid] == text_of(MEM[did]) else "changed")

asked = ops("ask", [{"id": q["id"], "question": q["question"]} for q in ds["questions"]], timeout=900)
out, empty = [], 0
for a in asked:
    hits = [{"rec": r, "carries": rec_carries.get(r) if r in rec_carries else carries(t)} for r, t in a["hits"]]
    empty += 0 if hits else 1
    out.append({"id": a["id"], "hits": hits, "ms": a["ms"]})

res = {"system": which, "config": "agent-own-mcp", "writer": {"cli": "claude -p", "model": MODEL, "effort": EFFORT, "mcp_command": SERVER},
       "repo": ds["repo"], "k": K, "version": version, "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
       "n_memories": len(ds["memories"]), "script_written": len(script_rec), "script_write_failures": script_failed,
       "agent_sessions": sessions, "script_memory_end_state": script_state, "records_end": records,
       "settle_log": SETTLES, "questions_with_no_results": empty, "ingest_total_s": round(ingest_s, 2), "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print(ds["repo"], which, "records at end:", len(records), "script writes failed:", len(script_failed),
      "cost:", round(sum(s.get("cost_usd") or 0 for s in sessions), 2))
