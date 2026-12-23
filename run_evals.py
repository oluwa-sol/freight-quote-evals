"""Score an extraction prompt against cases.jsonl.

  python run_evals.py v1_baseline v6_current     run and compare prompts
  python run_evals.py v6_current --repeat 3      repeat, to see how stable the answers are
  python run_evals.py --selftest                 check the scorer itself, no API calls

Needs OPENAI_API_KEY in the environment or in .env.
Splits: dev (used for tuning), holdout (12 kept aside), fresh (12 written after the first fixes).
"""
import argparse, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent
MODEL = "gpt-4o-mini"                      # same model as the live n8n workflows
TODAY = "Wednesday 23 December 2026"       # fixed, so urgency answers never change
FIELDS = ["is_quote_request", "origin", "destination", "mode", "weight_kg", "volume_cbm",
          "incoterm", "urgency", "language", "missing"]
ACCEPT = {("c16", "language"): {"hi", "ur"}, ("c35", "incoterm"): {"DAP", "DDP"}}
FLAGS = {"c28": "multiple_shipments", "c30": "dangerous_goods"}


def load_cases():
    cases = [json.loads(l) for l in (HERE / "cases.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    for i, c in enumerate(cases):
        c.setdefault("split", "holdout" if i % 3 == 2 else "dev")
    return cases


def load_key():
    env = HERE / ".env"
    if not os.environ.get("OPENAI_API_KEY") and env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            if line.startswith("OPENAI_API_KEY="):
                os.environ["OPENAI_API_KEY"] = line.split("=", 1)[1].strip().strip("\"'")
    if not os.environ.get("OPENAI_API_KEY"):
        sys.exit("No OPENAI_API_KEY found. Add it to .env")


def call(client, prompt, case):
    r = client.responses.create(model=MODEL, input=[
        {"role": "system", "content": prompt},
        {"role": "user", "content": f"Today: {TODAY}\nWhatsApp from: Customer (+971500000000)\n\n{case['message']}"}])
    try:
        return json.loads(re.sub(r"```json|```", "", r.output_text))
    except json.JSONDecodeError:
        return {"_bad_json": r.output_text}


def normalize(raws, cases):
    """Run the real JavaScript used in n8n over all outputs at once."""
    js = ("const {normalizeShipment}=require('./normalize.js');let s='';process.stdin.on('data',d=>s+=d)"
          ".on('end',()=>console.log(JSON.stringify(JSON.parse(s).map(([a,t])=>normalizeShipment(a,t)))))")
    p = subprocess.run(["node", "-e", js], input=json.dumps([[r, c["message"]] for r, c in zip(raws, cases)]), capture_output=True, text=True,
                       encoding="utf-8", cwd=HERE, check=True)
    return json.loads(p.stdout)


def grade(case, raw, norm):
    exp, out = case["expected"], {**raw, **norm}
    res = {}
    for f in FIELDS:
        if f not in exp:
            continue
        e, g = exp[f], out.get(f)
        if (case["id"], f) in ACCEPT:
            ok = g in ACCEPT[(case["id"], f)]
        elif f in ("origin", "destination"):
            ok = (not g) if not e else e.lower() in str(g or "").lower()
        elif f in ("weight_kg", "volume_cbm"):
            ok = g is None if e is None else (g is not None and abs(g - e) <= 0.01 * e)
        elif f == "missing":
            ok = sorted(g or []) == sorted(e)
        else:
            ok = g == e
        res[f] = (ok, e, g)
    if case["id"] in FLAGS:
        f = FLAGS[case["id"]]
        res[f] = (out.get(f) is True, True, out.get(f))
    return res


def pct(pairs):
    pairs = list(pairs)
    return f"{sum(pairs)}/{len(pairs)}" + (f" ({100 * sum(pairs) // len(pairs)}%)" if pairs else "")


def report(name, graded):
    print(f"\n=== {name} ===")
    for split in ("dev", "holdout", "fresh"):
        g = [x for x in graded if x[0]["split"] == split]
        checks = [v[0] for _, r in g for v in r.values()]
        print(f"{split:8} all checks {pct(checks):16} messages fully right {pct(all(v[0] for v in r.values()) for _, r in g)}")
    for f in FIELDS:
        rows = [r[f] for _, r in graded if f in r]
        line = f"  {f:17} {pct(v[0] for v in rows)}"
        if f in ("weight_kg", "volume_cbm", "incoterm"):
            stated = [v for v in rows if v[1]]
            line += f"   captured when stated {pct(v[0] for v in stated)}, invented {sum(bool(v[2]) for v in rows if not v[1])}"
        print(line)
    print("  misses:")
    for c, r in graded:
        for f, (ok, e, got) in r.items():
            if not ok:
                print(f"    {c['id']} [{c['split']}] {f}: expected {e!r}, got {got!r}")


def selftest(cases):
    """A perfect answer must score 100% and a wrong one must be caught."""
    for c in cases:
        e = c["expected"]
        norm = {k: e.get(k) for k in ("origin", "destination", "mode", "weight_kg", "volume_cbm", "incoterm", "missing")}
        raw = {**e, FLAGS.get(c["id"], "_"): True}
        assert all(v[0] for v in grade(c, raw, norm).values()), c["id"]
        assert not grade(c, {**raw, "is_quote_request": not e["is_quote_request"]}, norm)["is_quote_request"][0]
        if e.get("weight_kg"):
            assert not grade(c, raw, {**norm, "weight_kg": e["weight_kg"] * 1.1})["weight_kg"][0]
    # Expected "missing" lists must agree with the rule in normalize.js
    qs = [c for c in cases if "missing" in c["expected"]]
    fake = [{**c["expected"], "weight_value": c["expected"]["weight_kg"], "weight_unit": "kg",
             "cargo_type": "vehicle" if c["id"] in ("c24", "c25") else "general",
             "multiple_shipments": c["id"] == "c28",
             "mode_conflict": "mode_conflict" in c["expected"]["missing"]} for c in qs]
    for c, n in zip(qs, normalize(fake, qs)):
        assert sorted(n["missing"]) == sorted(c["expected"]["missing"]), (c["id"], n["missing"], c["expected"]["missing"])
    print(f"selftest ok: {len(cases)} cases, {sum(c['split'] == 'holdout' for c in cases)} held out")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("prompts", nargs="*")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    cases = load_cases()
    if a.selftest or not a.prompts:
        return selftest(cases)
    load_key()
    from openai import OpenAI
    client = OpenAI(timeout=40, max_retries=3)
    for name in a.prompts:
        prompt = (HERE / "prompts" / f"{name}.txt").read_text(encoding="utf-8")
        for i in range(a.repeat):
            with ThreadPoolExecutor(8) as ex:
                raws = list(ex.map(lambda c: call(client, prompt, c), cases))
            norms = normalize(raws, cases)
            label = name + (f"_run{i + 1}" if a.repeat > 1 else "")
            (HERE / "results").mkdir(exist_ok=True)
            (HERE / "results" / f"{label}.json").write_text(json.dumps(
                [{"id": c["id"], "raw": r, "normalized": n} for c, r, n in zip(cases, raws, norms)],
                ensure_ascii=False, indent=1), encoding="utf-8")
            report(label, [(c, grade(c, r, n)) for c, r, n in zip(cases, raws, norms)])


if __name__ == "__main__":
    main()
