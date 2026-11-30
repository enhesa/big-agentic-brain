"""Aliases benchmark runner (new, does not change run_agent10.py). Stdlib only; run on the host with python -I -X utf8.
Usage: aliases_run.py <dataset.json> <base_url> <image> <out.json> <work_dir> <mode> <sample.json> <nper> [model effort form]
  mode script_text: sampled base memories written by script with title and body only.
  mode script_full: same, with the dataset author's tags and aliases.
  mode agent: each sampled memory is written by one headless claude -p session that has only this BAB's MCP server
              (same isolation as run_agent10.py). form T = title and body given; form P = one paragraph of prose, no title.
Every memory of the repo that is NOT sampled is written first by script with the full fields (the realistic store).
Then the direct and situational questions whose gold is in the sample are asked, top 5, scored by memory id.
Prints one line per item: ok or FAIL <reason>; aborts after 3 consecutive FAIL."""
import datetime, json, os, re, shutil, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

ds_path, base, image, out_path, work, MODE, sample_path, NPER = sys.argv[1:9]
base = base.rstrip("/"); NPER = int(NPER)
MODEL = sys.argv[9] if len(sys.argv) > 9 else "claude-haiku-5-5"
EFFORT = sys.argv[10] if len(sys.argv) > 10 else "medium"
FORM = sys.argv[11] if len(sys.argv) > 11 else "T"
LEDGER = os.environ.get("ALIASES_LEDGER") or os.path.join(os.environ.get("COMPARISON_WORK") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".work"), "aliases", "ledger.jsonl")
os.makedirs(os.path.dirname(LEDGER), exist_ok=True)
CAP = float(os.environ.get("ALIASES_CAP", "0"))  # USD, 0 = no cap
K, SESSION_TIMEOUT_S = 5, 240
H = {"content-type": "application/json", "X-Bab-Actor-Email": "bench@example.com", "X-Bab-Actor-Name": "Bench Runner"}
ds = json.load(open(ds_path, encoding="utf-8"))
repo_key = os.path.basename(ds_path)[:-5]
sample = json.load(open(sample_path))[repo_key][:NPER]
SS = set(sample)
MEM = {m["id"]: m for m in ds["memories"]}
os.makedirs(os.path.join(work, "cwd"), exist_ok=True)
os.makedirs(os.path.join(work, "sessions"), exist_ok=True)
CLAUDE = shutil.which("claude")
if MODE == "agent":
    assert CLAUDE, "claude CLI not found"
    mcp_path = os.path.join(work, "mcp.json")
    json.dump({"mcpServers": {"bab": {"type": "http", "url": base + "/mcp", "headers": {
        "X-Bab-Actor-Email": H["X-Bab-Actor-Email"], "X-Bab-Actor-Name": H["X-Bab-Actor-Name"]}}}}, open(mcp_path, "w"))

PROMPT_T = """You are a coding agent working in the repository {repo}. While working you established the fact below. It is correct and current as of today. Save it with this title and body to the team's shared memory (BAB) so that other agents find it. When you are done, reply with one line that says what you did.

Title: {title}

Body: {body}
"""
PROMPT_P = """You are a coding agent working in the repository {repo}. While working you established the fact below. It is correct and current as of today. Save it to the team's shared memory (BAB) so that other agents find it. When you are done, reply with one line that says what you did.

{prose}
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
                time.sleep(2 + attempt * 3); RATE.append(path); continue
            return e.code, b
    return 429, {"error": "rate limited"}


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
bg_refused, other_errors, sessions = [], [], []


def script_add(m, full, confirm_on_409=False):
    p = {"title": m["title"], "body": m["body"]}
    if full:
        p["tags"], p["aliases"] = m["tags"], m["aliases"]
    st, b = call("POST", "/api/learnings", p)
    if st == 409 and confirm_on_409:
        p["confirmNotDuplicate"] = True
        st, b = call("POST", "/api/learnings", p)
    if st == 409:
        bg_refused.append(m["id"]); return False
    if st not in (200, 201):
        other_errors.append({"id": m["id"], "status": st, "body": str(b)[:300]}); return False
    nid = find_id(b)
    bab_id[m["id"]] = nid; back[nid] = m["id"]
    return True


def get(bid):
    st, b = call("GET", "/api/learnings/" + bid)
    return (b.get("learning", b) if isinstance(b, dict) else {}) if st == 200 else None


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
    return str(content)


def ledger_total():
    try:
        return sum(json.loads(l)["usd"] for l in open(LEDGER) if l.strip())
    except OSError:
        return 0.0


def as_list(v):
    if isinstance(v, list):
        return v
    if isinstance(v, str):
        try:
            j = json.loads(v)
            return j if isinstance(j, list) else []
        except ValueError:
            return []
    return []


def agent_add(m):
    if CAP and ledger_total() >= CAP:
        raise SystemExit("SPEND CAP reached: %.2f" % ledger_total())
    if FORM == "T":
        prompt = PROMPT_T.format(repo=ds["repo"], title=m["title"], body=m["body"])
    else:
        t = m["title"].rstrip(". ")
        prompt = PROMPT_P.format(repo=ds["repo"], prose=t + ". " + m["body"])
    log = os.path.join(work, "sessions", m["id"] + ".jsonl")
    t0 = time.perf_counter(); timed_out = False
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
                    rec = {"tool": c["name"].replace("mcp__bab__", ""), "input_keys": sorted(i.keys()),
                           "tags": i.get("tags"), "aliases": i.get("aliases"), "supersedes": i.get("supersedes"),
                           "title_same": (i.get("title") == m["title"]) if "title" in i else None,
                           "body_same": (i.get("body") == m["body"]) if "body" in i else None, "result": None, "is_error": None}
                    calls.append(rec); by_use[c["id"]] = rec
        elif e.get("type") == "user":
            cont = e.get("message", {}).get("content", [])
            for c in cont if isinstance(cont, list) else []:
                if c.get("type") == "tool_result" and c.get("tool_use_id") in by_use:
                    by_use[c["tool_use_id"]]["result"] = text_of(c.get("content"))[:1200]
                    by_use[c["tool_use_id"]]["is_error"] = bool(c.get("is_error"))
        elif e.get("type") == "result":
            final, cost = (e.get("result") or "")[:300], e.get("total_cost_usd")
    with open(LEDGER, "a") as f:
        f.write(json.dumps({"usd": cost or 0, "model": MODEL, "mem": ds["repo"] + ":" + m["id"], "mode": MODE, "form": FORM, "image": image}) + "\n")
    seen = set()
    for c in calls:
        seen.update(re.findall(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9A-HJKMNP-TV-Z]{26}\b", c["result"] or ""))
    created = []
    for bid in sorted(seen):
        if bid in back:
            continue
        g = get(bid)
        if g and g.get("title") is not None:
            created.append({"id": bid, "status": g.get("status"), "title": g.get("title"), "body_same": g.get("body") == m["body"],
                            "title_same": g.get("title") == m["title"], "tags": as_list(g.get("tags")), "aliases": as_list(g.get("aliases"))})
    active = [c for c in created if c["status"] == "active"]
    keep = (active or [None])[-1]
    learns = [c for c in calls if c["tool"] == "bab_learn"]
    first = learns[0] if learns else None
    s = {"id": m["id"], "form": FORM, "stored": bool(keep), "kept": keep, "created": created,
         "n_calls": len(calls), "n_learn_calls": len(learns),
         "n_learn_errors": sum(bool(c["is_error"]) or ("Not saved" in (c["result"] or "")) for c in learns),
         "first_learn_tags": (first or {}).get("tags"), "first_learn_aliases": (first or {}).get("aliases"),
         "first_learn_result_head": ((first or {}).get("result") or "")[:200],
         "calls": calls, "final": final, "cost_usd": cost, "seconds": round(time.perf_counter() - t0, 1),
         "exit": code, "timed_out": timed_out, "tool_sources": tools_seen}
    sessions.append(s)
    if keep:
        bab_id[m["id"]] = keep["id"]; back[keep["id"]] = m["id"]
    for c in created:
        back.setdefault(c["id"], m["id"])
    return s


st, ready = call("GET", "/api")
assert st == 200, (st, ready)
t0 = time.perf_counter()
for m in ds["memories"]:
    if m["id"] not in SS:
        script_add(m, True)
fails = 0
for mid in sample:
    m = MEM[mid]
    if MODE == "agent":
        s = agent_add(m)
        bad = (not s["stored"]) or s["exit"] != 0
        print("%s %s %s %s calls=%d aliases=%s tags=%s %.0fs $%.4f" % (
            "FAIL no-store/exit" if bad else "ok", repo_key, mid, "stored" if s["stored"] else "NOT-stored", s["n_calls"],
            len((s["kept"] or {}).get("aliases") or []), len((s["kept"] or {}).get("tags") or []), s["seconds"], s["cost_usd"] or 0), flush=True)
        fails = fails + 1 if bad else 0
        if fails >= 3:
            print("ABORT 3 consecutive failures", flush=True)
            break
    else:
        ok = script_add(m, MODE == "script_full", confirm_on_409=True)
        print("ok" if ok else "FAIL write", repo_key, mid, flush=True)
        fails = 0 if ok else fails + 1
        if fails >= 3:
            print("ABORT 3 consecutive failures", flush=True); break
ingest_s = time.perf_counter() - t0
alias_status = {}
for mid in sample:
    if mid in bab_id:
        g = get(bab_id[mid])
        alias_status[mid] = {"tags": as_list(g.get("tags")), "aliases": as_list(g.get("aliases")), "status": g.get("status"),
                             "title_same": g.get("title") == MEM[mid]["title"], "body_same": g.get("body") == MEM[mid]["body"]} if g else None
out = []
for q in ds["questions"]:
    if q["type"] not in ("direct", "situational") or q["gold"] not in SS:
        continue
    st, b = call("GET", "/api/learnings?" + urllib.parse.urlencode({"q": q["question"], "limit": K}))
    assert st == 200, (st, b)
    out.append({"id": q["id"], "type": q["type"], "gold": q["gold"], "ids": [back.get(r.get("id")) for r in b.get("results", [])][:K]})
res = {"mode": MODE, "form": FORM, "model": MODEL if MODE == "agent" else None, "effort": EFFORT if MODE == "agent" else None,
       "repo": ds["repo"], "repo_key": repo_key, "k": K, "image": image, "sample": sample,
       "run_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
       "background_refused": bg_refused, "write_errors_other": other_errors, "stores": alias_status,
       "agent_sessions": sessions, "rate_limited": len(RATE), "ingest_s": round(ingest_s, 1), "questions": out}
json.dump(res, open(out_path, "w", encoding="utf-8"))
print("DONE", repo_key, MODE, "stored", sum(1 for x in sample if x in bab_id), "/", len(sample), "questions", len(out),
      "cost", round(sum(s["cost_usd"] or 0 for s in sessions), 3), flush=True)
