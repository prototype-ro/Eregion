#!/usr/bin/env python3
"""Run bulk text jobs on DeepSeek. The key is read from the repo's root .env and never printed.

  deepseek.py models
  deepseek.py run --jobs jobs.jsonl --out results.jsonl [--model M] [--system file] [--workers 6]

jobs.jsonl: one JSON object per line: {"id": "...", "prompt": "...", "system": "..."(optional)}
results.jsonl: {"id", "ok", "text" | "error", "tokens_in", "tokens_out"}; finished ids are
skipped on a rerun, so an interrupted batch can be resumed.

DeepSeek has no tools and no view of the repo: each job must carry everything it needs, and
every result must be checked before it is used.
"""
import argparse, json, os, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = "https://api.deepseek.com"


def key():
    for line in open(os.path.join(ROOT, ".env"), encoding="utf-8"):
        if line.startswith("EREGION_LLM_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit("EREGION_LLM_API_KEY is not in .env")


def call(path, body=None, timeout=600):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + key(), "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def one(job, model, system, max_tokens):
    messages = []
    sys_text = job.get("system") or system
    if sys_text:
        messages.append({"role": "system", "content": sys_text})
    messages.append({"role": "user", "content": job["prompt"]})
    last = None
    for attempt in range(4):
        try:
            r = call("/chat/completions", {"model": model, "messages": messages,
                                           "max_tokens": max_tokens, "stream": False})
            u = r.get("usage", {})
            return {"id": job["id"], "ok": True, "text": r["choices"][0]["message"]["content"],
                    "finish": r["choices"][0].get("finish_reason"),
                    "tokens_in": u.get("prompt_tokens"), "tokens_out": u.get("completion_tokens")}
        except urllib.error.HTTPError as e:
            last = "HTTP %s: %s" % (e.code, e.read().decode(errors="replace")[:300])
            if e.code not in (429, 500, 502, 503):
                break
        except Exception as e:  # network trouble, timeout
            last = repr(e)
        time.sleep(3 * (attempt + 1))
    return {"id": job["id"], "ok": False, "error": last}


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("models")
    run = sub.add_parser("run")
    run.add_argument("--jobs", required=True)
    run.add_argument("--out", required=True)
    run.add_argument("--model", default="deepseek-v4-pro")
    run.add_argument("--system")
    run.add_argument("--workers", type=int, default=6)
    run.add_argument("--max-tokens", type=int, default=8000)
    a = ap.parse_args()

    if a.cmd == "models":
        for m in call("/models", timeout=30).get("data", []):
            print(m.get("id"))
        return

    system = open(a.system, encoding="utf-8").read() if a.system else None
    jobs = [json.loads(l) for l in open(a.jobs, encoding="utf-8") if l.strip()]
    done = set()
    if os.path.exists(a.out):
        for l in open(a.out, encoding="utf-8"):
            try:
                r = json.loads(l)
                if r.get("ok"):
                    done.add(r["id"])
            except ValueError:
                pass
    todo = [j for j in jobs if j["id"] not in done]
    print("%d jobs, %d already done, %d to run on %s" % (len(jobs), len(done), len(todo), a.model))
    tin = tout = bad = 0
    with open(a.out, "a", encoding="utf-8") as out, ThreadPoolExecutor(a.workers) as pool:
        for f in as_completed([pool.submit(one, j, a.model, system, a.max_tokens) for j in todo]):
            r = f.result()
            out.write(json.dumps(r, ensure_ascii=False) + "\n")
            out.flush()
            if r["ok"]:
                tin += r.get("tokens_in") or 0
                tout += r.get("tokens_out") or 0
            else:
                bad += 1
                print("FAILED", r["id"], r["error"])
    print("finished: %d ok, %d failed, tokens in %d, out %d" % (len(todo) - bad, bad, tin, tout))


if __name__ == "__main__":
    main()
