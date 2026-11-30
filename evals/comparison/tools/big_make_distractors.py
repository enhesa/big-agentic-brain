"""big_make_distractors.py: build the distractor pool for the big bench. No model calls.
Usage: python -I -X utf8 big_make_distractors.py <repos_dir> <sources_dir> <out_pool.json>
Distractors = one memory per markdown section (heading = title, text = body) or per doc comment block
(runs of 3+ // comment lines in rs, cs, go, ts, js, and JSDoc /** */ blocks) from the 9 benchmark repos' own working trees at the recorded HEAD.
Excluded: sections overlapping a target's cited lines, license headers, bodies under 120 chars, exact duplicate bodies.
Title cut to 160 chars, body to 8000 (BAB's limits). Order is a seeded shuffle (seed 20261129)."""
import hashlib
import json
import os
import random
import re
import sys

repos_dir, src_dir, out = sys.argv[1], sys.argv[2], sys.argv[3]
SEED = 20261129
MIN_BODY = 120
SKIP_DIRS = {".git", "node_modules", "target", "vendor", "third_party", "testdata", "fixtures", "snapshots", "dist", "build", ".venv", "bin", "obj"}
CODE_EXT = {".rs", ".ts", ".js", ".cs", ".go", ".mjs"}
LICENSE = re.compile(r"licen[sc]e|copyright|spdx|all rights reserved", re.I)

# target line ranges to exclude: {repo: {path: [(a,b)]}}
EXCL = {}
for f in os.listdir(src_dir):
    d = json.load(open(os.path.join(src_dir, f), encoding="utf-8"))
    repo = d["repo"].replace("/", "__")
    for it in d["items"]:
        for p in [it] + ([it["other"]] if "other" in it else []):
            ln = str(p["lines"])
            a, _, b = ln.partition("-")
            a = int(a)
            b = int(b or a)
            EXCL.setdefault(repo, {}).setdefault(p["path"], []).append((a, b))


def overlaps(repo, path, a, b):
    return any(not (b < x or a > y) for x, y in EXCL.get(repo, {}).get(path, []))


def mk(title, body):
    title = re.sub(r"\s+", " ", title).strip()[:160]
    body = body.strip()[:8000]
    return title, body


def md_sections(text):
    lines = text.split("\n")
    i = 0
    if lines and lines[0].strip() == "---":
        for j in range(1, min(len(lines), 60)):
            if lines[j].strip() == "---":
                i = j + 1
                break
    out, cur_t, cur_start, buf, fence = [], None, 0, [], False
    for n in range(i, len(lines)):
        ln = lines[n]
        if ln.lstrip().startswith("```") or ln.lstrip().startswith("~~~"):
            fence = not fence
        m = re.match(r"^(#{1,6})\s+(.+?)\s*#*\s*$", ln) if not fence else None
        if m:
            if cur_t is not None:
                out.append((cur_t, cur_start, n, "\n".join(buf)))
            cur_t, cur_start, buf = m.group(2), n + 1, []
        else:
            buf.append(ln)
    if cur_t is not None:
        out.append((cur_t, cur_start, len(lines), "\n".join(buf)))
    return out


def comment_blocks(text, ext):
    lines = text.split("\n")
    out = []
    if ext in (".rs", ".cs", ".go", ".ts", ".js", ".mjs"):
        blk, start = [], 0
        for n, ln in enumerate(lines + [""]):
            s = ln.strip()
            if s.startswith("//") and not s.startswith("////"):
                if not blk:
                    start = n + 1
                blk.append(re.sub(r"^//[/!]?\s?", "", s))
            else:
                if len(blk) >= 3:
                    out.append((start, n, "\n".join(blk)))
                blk = []
        if ext in (".ts", ".js", ".mjs"):
            out += jsdoc(text)
    return out


def jsdoc(text):
    out = []
    for m in re.finditer(r"/\*\*(.*?)\*/", text, re.S):
        raw = m.group(1)
        body = "\n".join(re.sub(r"^\s*\*\s?", "", l) for l in raw.split("\n"))
        a = text.count("\n", 0, m.start()) + 1
        out.append((a, a + raw.count("\n"), body))
    return out


def clean_xml(s):
    s = re.sub(r"</?(summary|remarks|para|returns|value)[^>]*>", " ", s)
    s = re.sub(r"<(see|paramref|typeparamref)\s+(?:cref|name)=\"([^\"]+)\"\s*/>", r"\2", s)
    return re.sub(r"[ \t]+", " ", s)


pool, seen = [], set()
stats = {}
for repo in sorted(os.listdir(repos_dir)):
    if repo.startswith("meilisearch"):
        continue
    root = os.path.join(repos_dir, repo)
    n_md = n_code = 0
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in SKIP_DIRS]
        for fn in fns:
            ext = os.path.splitext(fn)[1].lower()
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, root).replace("\\", "/")
            if ext not in CODE_EXT and ext not in (".md", ".mdx"):
                continue
            try:
                if os.path.getsize(full) > 1_500_000:
                    continue
                text = open(full, encoding="utf-8").read()
            except (UnicodeDecodeError, OSError):
                continue
            items = []
            if ext in (".md", ".mdx"):
                for t, a, b, body in md_sections(text):
                    if overlaps(repo, rel, a, b):
                        continue
                    items.append(("md", t, body, rel, a, b))
            else:
                if ".min." in fn or ".d.ts" in fn:
                    continue
                for a, b, body in comment_blocks(text, ext):
                    if LICENSE.search(body[:300]) or overlaps(repo, rel, a, b):
                        continue
                    body = clean_xml(body) if ext == ".cs" else body
                    first = re.split(r"(?<=[.!?])\s|\n\n", body.strip(), 1)[0]
                    items.append(("code", first, body, rel, a, b))
            for kind, t, body, rel, a, b in items:
                title, body = mk(t, body)
                if len(body) < MIN_BODY or not title:
                    continue
                h = hashlib.sha1(body.encode()).hexdigest()
                if h in seen:
                    continue
                seen.add(h)
                pool.append({"repo": repo, "kind": kind, "title": title, "body": body, "src": "%s:%d-%d" % (rel, a, b)})
                if kind == "md":
                    n_md += 1
                else:
                    n_code += 1
    stats[repo] = {"md_sections": n_md, "code_blocks": n_code}
random.Random(SEED).shuffle(pool)
for i, d in enumerate(pool):
    d["id"] = "dis/%06d" % i
json.dump({"seed": SEED, "stats": stats, "n": len(pool), "distractors": pool}, open(out, "w", encoding="utf-8"))
print(json.dumps(stats, indent=1), len(pool))
