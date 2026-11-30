"""Score the rival real-agent runs (run_agent_rival10.py) in the shape of score_agent.py and describe what each agent did with a changed fact. Stdlib only.
Usage: python -I -X utf8 score_agent_rival.py <bab-bench10 dir> <rivals results dir (…/rivals/main)> <rival> [rival ...]
Writes <rivals results dir>/<rival>/score.json next to the printed block."""
import collections
import json
import os
import re
import statistics
import sys

print("== score_agent_rival.py: score rival agent runs, one block per rival")
root, rroot = sys.argv[1], sys.argv[2]
rivals = sys.argv[3:]
TYPES = ("direct", "situational", "lookalike", "update")


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip().lower()


def load(rival):
    d = os.path.join(rroot, rival, "results")
    out = {}
    for f in sorted(os.listdir(d)):
        if f.endswith(".json"):
            out[f[:-5]] = json.load(open(os.path.join(d, f), encoding="utf-8"))
    return out


def pos_of(hits):
    pos = {}
    for i, h in enumerate(hits[:5]):
        for c in h["carries"] or []:
            pos.setdefault(c, i)
    return pos


def block(rival):
    R = load(rival)
    repos = sorted(R)
    DS = {r: json.load(open(os.path.join(root, "datasets", r + ".json"), encoding="utf-8")) for r in repos}
    MEMS = {r: {m["id"]: m for m in DS[r]["memories"]} for r in repos}
    acc = {t: [0, 0, 0] for t in TYPES}
    cost, secs, sessions_n, failed, skipped = 0.0, [], 0, 0, 0
    tools = collections.Counter()
    upd, look = collections.Counter(), collections.Counter()
    upd_saw = collections.Counter()
    old_end = collections.Counter()
    searched_first = 0
    lost, altered, script_rejected = [], [], []
    for r in repos:
        res = R[r]
        mems = MEMS[r]
        expected_gone = {m["supersedes"] for m in DS[r]["memories"] if m["kind"] == "update"}
        carried = collections.Counter()
        for rec in res["records_end"]:
            for c in rec["carries"]:
                carried[c] += 1
        for did in mems:
            if did in {f["id"] for f in res["script_write_failures"]}:
                script_rejected.append((r, did, mems[did]["kind"]))  # the rival's own store refused the script write; not an agent loss
            elif did not in expected_gone and not carried[did]:
                lost.append((r, did, mems[did]["kind"]))
        for did, st in res["script_memory_end_state"].items():
            if st == "changed" and did not in expected_gone:
                altered.append((r, did))
        hits = {q["id"]: q["hits"] for q in res["questions"]}
        for q in DS[r]["questions"]:
            pos = pos_of(hits[q["id"]])
            stale = q.get("stale") or mems[q["gold"]].get("supersedes")
            ok = q["gold"] in pos and (q["type"] != "update" or stale not in pos or pos[q["gold"]] < pos[stale])
            a = acc[q["type"]]
            a[0] += 1
            a[1] += ok
            a[2] += bool(hits[q["id"]]) and q["gold"] in (hits[q["id"]][0]["carries"] or [])
        for s in res["agent_sessions"]:
            if s.get("skipped_cost_cap"):
                skipped += 1
                continue
            sessions_n += 1
            cost += s["cost_usd"] or 0
            secs.append(s["seconds"])
            failed += bool(s["timed_out"] or s["exit"] != 0)
            for t in s["tools_called"]:
                tools[t.split("__")[-1]] += 1
            if s["tools_called"] and re.search(r"search|list|get_all|find", s["tools_called"][0]):
                searched_first += 1
            d = s["store_delta"]
            seen_text = norm(" ".join((c["result"] or "") for c in s["calls"]))
            new_id, partner = s["id"], s["partner"]
            if s["kind"] == "update":
                old = partner
                added_new = any(new_id in a["carries"] for a in d["added"])
                in_place = any(old in c["was_carries"] and new_id in c["now_carries"] and old not in c["now_carries"] for c in d["changed"])
                in_place_any = any(new_id in c["now_carries"] for c in d["changed"])
                deleted_old = any(old in x["script_written"] for x in d["removed"])
                saw_old = norm(mems[old]["title"]) in seen_text or norm(mems[old]["body"])[:60] in seen_text
                old_state = res["script_memory_end_state"].get(old, "not script-written")
                still = carried[old] > 0
                # memory_resolve sets the superseded_by DB column only; the store's search then hides the old memory, but the dump (run1 code) still listed it
                resolved_old = any(c["tool"].endswith("memory_resolve") and any(x["rec"] == (c["input"].get("loser_hash") or "") and old in x["carries"] for x in res["records_end"]) for c in s["calls"])
                if resolved_old:
                    still = False
                used_update = any(re.search(r"update|evolve|edit|supersede", c["tool"].split("__")[-1]) for c in s["calls"])
                if resolved_old and added_new:
                    out = "superseded the old one with memory_resolve (old hidden from search)"
                elif in_place or (used_update and (deleted_old or in_place_any) and not still):
                    out = "replaced via the update tool (old record edited or superseded)"
                elif deleted_old and (added_new or in_place_any):
                    out = "deleted the old one, stored the new one"
                elif deleted_old:
                    out = "deleted the old one, new one not stored"
                elif added_new and still:
                    out = "left both (old untouched)" if old_state == "unchanged" else "left both (old edited some other way)"
                elif added_new:
                    out = "new stored, old no longer found (other way)"
                else:
                    out = "new one not stored"
                upd[out] += 1
                if out.startswith("left both"):
                    upd_saw["saw the old one first" if saw_old else "never saw the old one"] += 1
                old_end["old gone or replaced" if not still else "old still in store"] += 1
            else:
                both = carried[partner] > 0 and carried[new_id] > 0
                look["both kept" if both else ("new stored, partner gone" if carried[new_id] else "new not stored")] += 1
        n_old_replaced = 0
    print("\n================ %s (%s) ================" % (rival, R[repos[0]]["version"]))
    print("repos:", len(repos), " sessions run:", sessions_n, " skipped by cost cap:", skipped, " failed/timed out:", failed,
          " cost usd:", round(cost, 2), " median s:", statistics.median(secs) if secs else None, " max:", max(secs) if secs else None,
          " script write failures:", sum(len(R[r]["script_write_failures"]) for r in repos), " searched before saving:", searched_first)
    print("  tools the agents called:", dict(tools))
    for t in TYPES:
        n = sum(1 for r in repos for q in DS[r]["questions"] if q["type"] == t)
        v5 = [acc[t][1] / acc[t][0]]
        print("  %-12s %d/%d  (%d and %d of %d)" % (t, round(100 * acc[t][1] / acc[t][0]), round(100 * acc[t][2] / acc[t][0]), acc[t][1], acc[t][2], acc[t][0]))
    print("  [update] what the agent did with the changed fact:", dict(upd))
    print("  [update] of 'left both', how:", dict(upd_saw))
    print("  [update] old memory at the end:", dict(old_end))
    print("  [lookalike] end state:", dict(look))
    # extras: did the agent look before it wrote, and what happened when the store refused a write as a duplicate
    srch = collections.Counter()
    refused_first = collections.Counter()
    for r in repos:
        for s_ in R[r]["agent_sessions"]:
            if s_.get("skipped_cost_cap"):
                continue
            names = [c["tool"].split("__")[-1] for c in s_["calls"]]
            srch[(s_["kind"], "searched" if any(re.search("search|list|get_all|find", n) for n in names) else "never searched")] += 1
            w = [c for c in s_["calls"] if re.search("store|add", c["tool"].split("__")[-1])]
            if w and re.search(r"duplicate", (w[0]["result"] or ""), re.I):
                later = [n for n in names[1:] if re.search("update|resolve|store|add|delete", n)]
                how = "gave up" if not later else ("then " + "+".join(sorted(set(later))))
                refused_first[(s_["kind"], how)] += 1
    print("  searched at all, by kind:", {"%s/%s" % k: v for k, v in sorted(srch.items())})
    print("  first save refused as duplicate by the store, then:", {"%s/%s" % k: v for k, v in sorted(refused_first.items())})
    print("  valid memories lost (no record carries them):", len(lost), lost[:10])
    print("  memories the rival's store refused when the SCRIPT wrote them (duplicate check):", len(script_rejected), script_rejected[:10])
    print("  script-written valid records changed by an agent:", len(altered), altered[:10])
    sc = {"rival": rival, "repos": len(repos), "sessions": sessions_n, "skipped": skipped, "failed": failed, "cost": round(cost, 2),
          "acc": {t: acc[t] for t in TYPES}, "update_behaviour": dict(upd), "update_left_both": dict(upd_saw), "old_end": dict(old_end),
          "lookalike": dict(look), "lost": len(lost), "script_rejected": len(script_rejected), "altered": len(altered), "tools": dict(tools), "searched": {"%s/%s" % k: v for k, v in srch.items()}, "refused_first": {"%s/%s" % k: v for k, v in refused_first.items()}, "searched_first": searched_first}
    json.dump(sc, open(os.path.join(rroot, rival, "score.json"), "w", encoding="utf-8"), indent=1)


for r in rivals:
    block(r)
