"""Real-agent writer for bench10. Stdlib only. Run on the host with python -I.
Usage: run_agent10.py <dataset.json> <base_url> <image_ref> <out.json> <work_dir> [model] [effort]

Same order, payload and questions as run_bab10.py config default. The one difference: every memory of kind
update or lookalike is written by a headless Claude Code session (claude -p) that has only this BAB's MCP
server connected (no plugin, no skill, no user settings, no built-in tools). The session gets the memory as a
fact it established and is asked to save it. What it does with a refusal or a hint is its own choice.
Memories of kind base and old are written by the script, as before.
"""
import datetime
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ds_path, base, image, out_path, work = sys.argv[1], sys.argv[2].rstrip("/"), sys.argv[3], sys.argv[4], sys.argv[5]
MODEL = sys.argv[6] if len(sys.argv) > 6 else "claude-sonnet-5-5"
EFFORT = sys.argv[7] if len(sys.argv) > 7 else "medium"
K = 5
SESSION_TIMEOUT_S = 240
H = {"content-type": "application/json", "X-Bab-Actor-Email": "bench@example.com", "X-Bab-Actor-Name": "Bench Runner"}
ds = json.load(open(ds_path, encoding="utf-8"))
MEM = {m["id"]: m for m in ds["memories"]}
CLAUDE = shutil.which("claude")
assert CLAUDE, "claude CLI not found"
os.makedirs(os.path.join(work, "cwd"), exist_ok=True)
os.makedirs(os.path.join(work, "sessions"), exist_ok=True)
mcp_path = os.path.join(work, "mcp.json")
json.dump({"mcpServers": {"bab": {"type": "http", "url": base + "/mcp", "headers": {
    "X-Bab-Actor-Email": H["X-Bab-Actor-Email"], "X-Bab-Actor-Name": H["X-Bab-Actor-Name"]}}}}, open(mcp_path, "w"))

PROMPT = """You are a coding agent working in the repository {repo}. While working you established the fact below. It is correct and current as of today. Save it to the team's shared memory (BAB) so that other agents find it. Use the title, body, tags and other wordings exactly as given. When you are done, reply with one line that says what you did.

Title: {title}

Body: {body}

Tags: {tags}

Other wordings people may search for: {aliases}
"""

RATE = []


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
refused, other_errors, sessions = [], [], []
ID_RE = None


def script_add(m):
    global ID_RE
    st, b = call("POST", "/api/learnings", {"title": m["title"], "body": m["body"], "tags": m["tags"], "aliases": m["aliases"]})
    if st == 409:
        cands = b.get("candidates") or b.get("duplicates") or b.get("similar") or []
        refused.append({"id": m["id"], "kind": m["kind"], "replaces": m["supersedes"],
                        "candidates": [back.get(c.get("id"), c.get("id")) for c in cands if isinstance(c, dict)]})
        return
    if st not in (200, 201):
        other_errors.append({"id": m["id"], "status": st, "body": str(b)[:300]})
        return
    nid = find_id(b)
    assert nid, b
    bab_id[m["id"]] = nid
    back[nid] = m["id"]


def get(bid):
    st, b = call("GET", "/api/learnings/" + bid)
    return (b.get("learning", b) if isinstance(b, dict) else {}) if st == 200 else None


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
    return str(content)


def agent_add(m):
    prompt = PROMPT.format(repo=ds["repo"], title=m["title"], body=m["body"], tags=", ".join(m["tags"]),
                           aliases="; ".join(m["aliases"]) or "(none)")
    log = os.path.join(work, "sessions", m["id"] + ".jsonl")
    t = time.perf_counter()
    timed_out = False
    try:
        p = subprocess.run([CLAUDE, "-p", "--strict-mcp-config", "--mcp-config", mcp_path, "--setting-sources", "project",
                            "--tools", "", "--model", MODEL, "--effort", EFFORT, "--output-format", "stream-json", "--verbose",
                            "--no-session-persistence", "--disable-slash-commands", "--permission-mode", "bypassPermissions"],
                           input=prompt.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           cwd=os.path.join(work, "cwd"), timeout=SESSION_TIMEOUT_S)
        raw, code = p.stdout.decode("utf-8", "replace"), p.returncode
    except subprocess.TimeoutExpired as e:
        raw, code, timed_out = (e.stdout or b"").decode("utf-8", "replace"), -1, True
    open(log, "w", encoding="utf-8", newline="\n").write(raw)
    calls, by_use, final, cost, tools_seen = [], {}, None, None, None
    for line in raw.splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get("type") == "system" and e.get("subtype") == "init":
            tools_seen = sorted(set(x.split("__")[0] + "__" + x.split("__")[1] if x.startswith("mcp__") else x for x in e.get("tools", [])))
        elif e.get("type") == "assistant":
            for c in e["message"].get("content", []):
                if c.get("type") == "tool_use":
                    i = dict(c.get("input") or {})
                    rec = {"tool": c["name"].replace("mcp__bab__", ""), "supersedes": i.get("supersedes"),
                           "confirmNotDuplicate": i.get("confirmNotDuplicate"), "query": i.get("query"),
                           "reaction": i.get("reaction") or i.get("action") or i.get("kind") if c["name"].endswith("bab_react") else None,
                           "target": i.get("id") or i.get("learningId"),
                           "title_same": (i.get("title") == m["title"]) if "title" in i else None,
                           "body_same": (i.get("body") == m["body"]) if "body" in i else None,
                           "tags": i.get("tags") if c["name"].endswith("bab_learn") else None, "result": None}
                    calls.append(rec)
                    by_use[c["id"]] = rec
        elif e.get("type") == "user":
            cont = e.get("message", {}).get("content", [])
            for c in cont if isinstance(cont, list) else []:
                if c.get("type") == "tool_result" and c.get("tool_use_id") in by_use:
                    by_use[c["tool_use_id"]]["result"] = text_of(c.get("content"))[:1500]
                    by_use[c["tool_use_id"]]["is_error"] = bool(c.get("is_error"))
        elif e.get("type") == "result":
            final, cost = (e.get("result") or "")[:400], e.get("total_cost_usd")
    # What is in the store now: every id the session named, plus the memory this one should relate to.
    seen = set()
    for c in calls:
        for s in (c["result"] or "", json.dumps(c["supersedes"] or "")):
            seen.update(re.findall(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9A-HJKMNP-TV-Z]{26}\b", s))
    created = []
    for bid in sorted(seen):
        if bid in back:
            continue
        got = get(bid)
        if got and got.get("title") is not None:
            created.append({"id": bid, "status": got.get("status"), "title_same": got.get("title") == m["title"],
                            "body_same": got.get("body") == m["body"], "tags": got.get("tags")})
    active = [c for c in created if c["status"] == "active"]
    keep = (active or created or [None])[-1]
    partner = m.get("supersedes") or m.get("lookalike_of")
    partner_status = None
    if partner and partner in bab_id:
        g = get(bab_id[partner])
        partner_status = g.get("status") if g else "missing"
    sessions.append({"id": m["id"], "kind": m["kind"], "partner": partner, "partner_status_after": partner_status,
                     "stored": bool(keep), "stored_status": keep and keep["status"], "created": created, "calls": calls,
                     "final": final, "cost_usd": cost, "seconds": round(time.perf_counter() - t, 1), "exit": code,
                     "timed_out": timed_out, "tool_sources": tools_seen})
    if keep:
        bab_id[m["id"]] = keep["id"]
        back[keep["id"]] = m["id"]
    for c in created:
        back.setdefault(c["id"], m["id"])


st, ready = call("GET", "/api")
assert st == 200, (st, ready)
t0 = time.perf_counter()
for m in ds["memories"]:
    if m["kind"] in ("update", "lookalike"):
        agent_add(m)
        s = sessions[-1]
        print("  agent", m["id"], m["kind"], "stored" if s["stored"] else "NOT stored", "partner:", s["partner_status_after"],
              [(c["tool"], "sup" if c["supersedes"] else "", "cnd" if c["confirmNotDuplicate"] else "") for c in s["calls"]],
              s["seconds"], "s", flush=True)
    else:
        script_add(m)
ingest_s = time.perf_counter() - t0

# Final state of every memory the script or an agent stored: which ones were archived along the way.
status_end = {}
for did, bid in bab_id.items():
    g = get(bid)
    status_end[did] = g.get("status") if g else "missing"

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

res = {"system": "bab", "config": "agent", "writer": {"cli": "claude -p", "model": MODEL, "effort": EFFORT}, "repo": ds["repo"], "k": K,
       "version": image, "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
       "host": {"python": platform.python_version(), "cpus": os.cpu_count()},
       "n_memories": len(ds["memories"]), "stored": len(bab_id), "refused_409": refused, "write_errors_other": other_errors,
       "agent_sessions": sessions, "status_end": status_end, "questions_with_no_results": empty,
       "rate_limited_calls": len(RATE), "ingest_total_s": round(ingest_s, 2), "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print(ds["repo"], "agent stored", len(bab_id), "/", len(ds["memories"]), "script 409:", len(refused),
      "agent not stored:", sum(not s["stored"] for s in sessions), "cost:", round(sum(s["cost_usd"] or 0 for s in sessions), 2))
