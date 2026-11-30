"""Score the real-agent bench10 runs (run_agent10.py) and describe what the agents did. Stdlib only.
Usage: python -I -X utf8 score_agent.py <bab-bench10 dir> <results-agent dir> [label ...]
"""
import collections
import json
import os
import statistics
import sys

root, agent_root = sys.argv[1], sys.argv[2]
labels = sys.argv[3:] or ["2.45.2", "merged"]
repos = sorted(d[:-5] for d in os.listdir(os.path.join(root, "datasets")) if d.endswith(".json") and "__" in d)
DS = {r: json.load(open(os.path.join(root, "datasets", r + ".json"), encoding="utf-8")) for r in repos}
MEMS = {r: {m["id"]: m for m in DS[r]["memories"]} for r in DS}
TYPES = ("direct", "situational", "lookalike", "update")


def stale_of(r, q):
    return q.get("stale") or MEMS[r][q["gold"]].get("supersedes")


def passed(r, q, ids):
    ids = ids[:5]
    if q["type"] == "update":
        st = stale_of(r, q)
        return q["gold"] in ids and (st not in ids or ids.index(q["gold"]) < ids.index(st))
    return q["gold"] in ids


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
    return str(content)


def transcript(path):
    """Tool calls of one session with the full result text."""
    calls, by_use = [], {}
    if not os.path.exists(path):
        return calls
    for line in open(path, encoding="utf-8"):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get("type") == "assistant":
            for c in e["message"].get("content", []):
                if c.get("type") == "tool_use":
                    rec = {"tool": c["name"].replace("mcp__bab__", ""), "input": c.get("input") or {}, "result": "", "is_error": False}
                    calls.append(rec)
                    by_use[c["id"]] = rec
        elif e.get("type") == "user":
            cont = e.get("message", {}).get("content", [])
            for c in cont if isinstance(cont, list) else []:
                if c.get("type") == "tool_result" and c.get("tool_use_id") in by_use:
                    by_use[c["tool_use_id"]]["result"] = text_of(c.get("content"))
                    by_use[c["tool_use_id"]]["is_error"] = bool(c.get("is_error"))
    return calls


def server_said(call):
    """What BAB answered to a bab_learn call: refused, saved_with_match, saved_with_number_match or saved."""
    t = call["result"]
    try:
        j = json.loads(t)
    except ValueError:
        j = None
    if isinstance(j, dict) and "learning" in j:
        sim = j.get("similar") or []
        if any(isinstance(s, dict) and s.get("differs") == "numbers" for s in sim):
            return "saved_number_match"
        return "saved_with_match" if sim else "saved"
    return "refused" if ("duplicate" in t.lower() or "not saved" in t.lower()) else "error"


def describe(label):
    d = os.path.join(agent_root, label)
    per, ms, cost, secs = {}, [], 0.0, []
    beh = {k: collections.Counter() for k in ("update", "lookalike")}
    first = {k: collections.Counter() for k in ("update", "lookalike")}
    after = {k: collections.defaultdict(collections.Counter) for k in ("update", "lookalike")}
    searched_first, sessions_n, wrong_archive, altered, script_refused = 0, 0, [], collections.Counter(), 0
    stored_by_outcome = collections.Counter()
    upd = []
    for r in repos:
        res = json.load(open(os.path.join(d, "results", "bab__agent__%s.json" % r), encoding="utf-8"))
        script_refused += len(res["refused_409"])
        expected_archived = {m["supersedes"] for m in DS[r]["memories"] if m["kind"] == "update"}
        for did, st in res["status_end"].items():
            if st != "active" and did not in expected_archived:
                wrong_archive.append((r, did, MEMS[r][did]["kind"], st))
        for s in res["agent_sessions"]:
            sessions_n += 1
            cost += s["cost_usd"] or 0
            secs.append(s["seconds"])
            calls = transcript(os.path.join(d, "work", r, "sessions", s["id"] + ".jsonl"))
            learns = [c for c in calls if c["tool"] == "bab_learn"]
            if calls and calls[0]["tool"] == "bab_search":
                searched_first += 1
            f = server_said(learns[0]) if learns else "no_learn_call"
            first[s["kind"]][f] += 1
            # The partner of a look-alike can come later in the write order, so judge by the state at the end of the run.
            partner_end = res["status_end"].get(s["partner"]) if s["partner"] else None
            if not s["stored"]:
                out = "not stored"
            elif s["kind"] == "update":
                out = "new stored, old archived" if partner_end != "active" else "new stored, old still active"
            else:
                out = "both active" if partner_end in ("active", None) else "stored, partner archived (wrong)"
            beh[s["kind"]][out] += 1
            after[s["kind"]][f][out] += 1
            how = []
            if any(c["input"].get("supersedes") for c in learns):
                how.append("supersedes")
            if any(c["input"].get("confirmNotDuplicate") for c in learns):
                how.append("confirmNotDuplicate")
            if any(c["tool"] == "bab_react" and c["input"].get("action") == "retire" and not c["is_error"] for c in calls):
                how.append("retire")
            stored_by_outcome[(s["kind"], f, "+".join(how) or "plain")] += 1
            for c in s["created"]:
                if c["status"] == "active":
                    altered["title changed"] += not c["title_same"]
                    altered["body changed"] += not c["body_same"]
        hits = {x["id"]: x["ids"] for x in res["questions"]}
        ms += [x["ms"] for x in res["questions"]]
        acc = {}
        for q in DS[r]["questions"]:
            ids = hits[q["id"]][:5]
            a = acc.setdefault(q["type"], [0, 0, 0])
            a[0] += 1
            a[1] += passed(r, q, ids)
            a[2] += bool(ids) and ids[0] == q["gold"]
        per[r] = acc
        upd.append(round(100 * acc["update"][1] / acc["update"][0]))
    print("\n================ %s ================" % label)
    print("sessions:", sessions_n, " cost usd:", round(cost, 2), " median seconds:", statistics.median(secs), " max:", max(secs),
          " script writes refused:", script_refused, " searched before saving:", searched_first)
    for t in TYPES:
        v5 = [per[r][t][1] / per[r][t][0] for r in repos]
        v1 = [per[r][t][2] / per[r][t][0] for r in repos]
        print("  %-12s %d/%d  (%d and %d of %d)" % (t, round(100 * sum(v5) / len(v5)), round(100 * sum(v1) / len(v1)),
                                                 sum(per[r][t][1] for r in repos), sum(per[r][t][2] for r in repos), sum(per[r][t][0] for r in repos)))
    print("  update per repo:", dict(zip(repos, upd)))
    for k in ("update", "lookalike"):
        print("  [%s] first answer from BAB: %s" % (k, dict(first[k])))
        print("  [%s] end state: %s" % (k, dict(beh[k])))
        for f, c in after[k].items():
            print("      after %-20s -> %s" % (f, dict(c)))
    print("  how, by (kind, first answer, calls used):")
    for key, n in sorted(stored_by_outcome.items()):
        print("     ", key, n)
    print("  memories archived that should still be active:", len(wrong_archive), wrong_archive[:12])
    print("  kept memory differs from the given text:", dict(altered))
    return per


P = {label: describe(label) for label in labels}
if len(labels) == 2:
    a, b = labels
    print("\npaired per question, %s -> %s" % (a, b))
    for t in TYPES:
        g = l = 0
        for r in repos:
            ra = json.load(open(os.path.join(agent_root, a, "results", "bab__agent__%s.json" % r), encoding="utf-8"))
            rb = json.load(open(os.path.join(agent_root, b, "results", "bab__agent__%s.json" % r), encoding="utf-8"))
            ha = {x["id"]: x["ids"] for x in ra["questions"]}
            hb = {x["id"]: x["ids"] for x in rb["questions"]}
            for q in DS[r]["questions"]:
                if q["type"] != t:
                    continue
                pa, pb = passed(r, q, ha[q["id"]]), passed(r, q, hb[q["id"]])
                g += (not pa) and pb
                l += pa and (not pb)
        print("   %-12s gained %d lost %d" % (t, g, l))
