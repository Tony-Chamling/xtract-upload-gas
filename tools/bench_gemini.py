"""Benchmark Gemini models on the Xtract Upload phone app's EXACT bill prompt.

Why: before changing GEMINI_MODEL in Code.gs, prove the new model reads Tony's real bills
better. Scores fields against the rows Tony already verified in
VendorInvoices/Vendor_Invoices.xlsx (the same 5 photos bench_fields.py uses), and records
seconds + tokens per bill.

Mirrors production on purpose:
  - PROMPT and FIELD_MAP are parsed out of Code.gs at run time (can never drift).
    Default = the working-tree Code.gs (what ships next); --code-rev HEAD = last commit.
  - request body = callGemini_(): maxOutputTokens 16384, JSON array schema.
    v3.3+: BILLS go WITHOUT the schema - pass --no-schema to match production
    (with it, a 15-bill PDF came back as 1 bill; 2026-09-21)
  - reply parsing = parseInvoices_() incl. salvageObjects_() (recovers the complete
    objects from a reply cut off at MAX_TOKENS - production writes those as rows)
  - the RECITATION retry ladder: temperatures 0, 0.4, 0.8 while nothing parses
  - photos are shrunk like Index.html: longest edge 1600 px, JPEG quality 0.72
  - totals compared as numbers (Code.gs fmtTotal_ reformats them), dates as day/month/year

Scoring: production writes EVERY object in the reply as a sheet row. A bill is scored on
its BEST row (the one the office would keep); `rows` counts how many rows it produced, so
a bill split into 3 part-filled rows shows up as rows=3, not as blank fields.
Only the 10 fields the verified xlsx holds are scored; v2.9's 5 new fields are not.

PRIVACY: `bench` sends the 5 bill photos to Google's Gemini API. On the free tier Google may
use them to improve its products. `probe` sends only the text "Reply with the word OK.".
`selftest` and `rescore` send nothing. The key is read from VendorInvoices/config.txt and is
never printed or written anywhere. The --out JSONL holds bill values + raw replies: keep it
OUT of the repo.

    python tools/bench_gemini.py selftest
    python tools/bench_gemini.py probe  --model gemini-2.5-flash --model gemini-3.6-flash
    python tools/bench_gemini.py bench  --config gemini-2.5-flash=budget:0 \
        --config gemini-3.6-flash=budget:0 --runs 2 --out C:/tmp/bench.jsonl
    python tools/bench_gemini.py rescore C:/tmp/bench.jsonl
"""
import argparse
import ast
import base64
import io
import json
import re
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
XTRACT = Path(r"C:\Users\MIS Lakshman\VendorInvoices")
sys.path.insert(0, str(XTRACT / "libs"))

KEYS = ["Date", "Invoice No.", "Vendor Name", "Billed To", "Vendor GSTIN",
        "Vendor PAN", "Bank Name", "A/c No.", "IFSC", "Total Invoice Amount"]
API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
MIN_GAP_S = 8            # free tier is ~10 requests/minute
RETRY_WAITS = [20, 40, 80]
TEMPS = [0, 0.4, 0.8]    # the v2.4-v2.9 retry ladder (live v2.8); v3.0 = "@1.0" on every try
BASELINE = "gemini-2.5-flash=budget:0"


# ---------------------------------------------------------------- production pieces
def load_code_gs(rev=None, path=None):
    if rev:
        src = subprocess.run(["git", "-C", str(REPO), "show", f"{rev}:Code.gs"], capture_output=True,
                             encoding="utf-8", check=True).stdout
    else:
        src = Path(path or REPO / "Code.gs").read_text(encoding="utf-8")
    block = re.search(r"var PROMPT = \[(.*?)\]\.join\(\"\\n\"\);", src, re.S).group(1)
    lits = re.findall(r'"(?:[^"\\]|\\.)*"|\'(?:[^\'\\]|\\.)*\'', block)
    prompt = "\n".join(ast.literal_eval(s) for s in lits)
    fmap_block = re.search(r"var FIELD_MAP = \{(.*?)\};", src, re.S).group(1)
    field_map = dict(re.findall(r'"(\w+)":\s*"([^"]+)"', fmap_block))
    version = (re.search(r"XTRACT UPLOAD (v[\d.]+)", src) or [None, "?"])[1]
    # Guards against a silent parse drift: the prompt must be the bill prompt, and every
    # field the xlsx can score must be one the prompt asks for.
    if not prompt.startswith("You are reading a file that may contain ONE OR MORE"):
        sys.exit("PROMPT parse looks wrong - check Code.gs before trusting results")
    missing = [k for k in KEYS if k not in field_map.values()]
    if missing:
        sys.exit(f"FIELD_MAP parse looks wrong - scored fields missing: {missing}")
    return prompt, field_map, version, len(lits)


def array_schema(field_keys):
    return {"type": "ARRAY", "items": {"type": "OBJECT",
            "properties": {k: {"type": "STRING"} for k in field_keys}}}


def shrink_like_phone(path):
    from PIL import Image
    img = Image.open(path).convert("RGB")
    s = min(1.0, 1600 / max(img.size))
    if s < 1.0:
        img = img.resize((round(img.width * s), round(img.height * s)), Image.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=72)
    return base64.b64encode(buf.getvalue()).decode("ascii")


KEY_LINE = "GEMINI_API_KEY"   # the office project; --test-key switches to GEMINI_TEST_KEY


def api_key():
    for line in (XTRACT / "config.txt").read_text(encoding="utf-8").splitlines():
        if line.startswith(KEY_LINE + "="):
            return line.split("=", 1)[1].strip()
    sys.exit(f"No {KEY_LINE}= line in VendorInvoices/config.txt")


def parse_spec(spec):
    """'model=budget:0' | 'model=budget:0@1.0' | 'model=budget:0@1.0#tag' -> (model, think, temps).
    No @temp = the v2.x ladder 0 / 0.4 / 0.8; @T = T on every rung (v3.0 runs @1.0 - Gemini 3 docs).
    #tag is only a label, so two prompt variants of one model stay apart in the summary."""
    model, rest = spec.split("=", 1)
    rest = rest.split("#", 1)[0]
    think, _, temp = rest.partition("@")
    return model, think, ([float(temp)] * len(TEMPS) if temp else TEMPS)


def thinking_config(spec):
    """'budget:0' -> {thinkingBudget: 0}; 'level:low' -> {thinkingLevel: 'low'}; 'none' -> None."""
    if spec == "none":
        return None
    kind, val = spec.split(":", 1)
    return {"thinkingBudget": int(val)} if kind == "budget" else {"thinkingLevel": val}


# ---------------------------------------------------------------- Code.gs parser, ported
def _json_parse(s):
    return json.loads(s, parse_constant=lambda c: (_ for _ in ()).throw(ValueError(c)))


def salvage_objects(s):
    """Port of salvageObjects_: every complete top-level {...}, string-aware."""
    out, depth, start, in_str, esc = [], 0, -1, False, False
    for i, c in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c == "{":
            if depth == 0:
                start = i
            depth += 1
        elif c == "}":
            if depth > 0:
                depth -= 1
                if depth == 0 and start >= 0:
                    try:
                        out.append(_json_parse(s[start:i + 1]))
                    except ValueError:
                        pass
                    start = -1
    return out


def parse_invoices(txt, keys=None):
    """Port of parseInvoices_: returns (list or None, how) - how = array|salvage|object|none.
    keys = the mode's field names (v3.3 isRecord_): an object without any of them is prose, not a bill."""
    def nk(k):  # normKey_: case, _ and spaces ignored
        return re.sub(r"[^a-z0-9]", "", str(k).lower())
    want = {nk(k) for k in (keys or [])}

    def rec(o):
        return isinstance(o, dict) and (not keys or any(nk(k) in want for k in o))
    if not txt:
        return None, "none"
    s = str(txt)
    a = re.search(r"\[[\s\S]*\]", s)
    if a:
        try:
            arr = _json_parse(a.group(0))
            if isinstance(arr, list):
                clean = [o for o in arr if rec(o)]
                if clean:
                    return clean, "array"
        except ValueError:
            pass
    objs = [o for o in salvage_objects(s) if rec(o)]
    if objs:
        return objs, "salvage"
    m = re.search(r"\{[\s\S]*\}", s)
    if m:
        try:
            one = _json_parse(m.group(0))
            if rec(one):
                return [one], "object"
        except ValueError:
            pass
    return None, "none"


# ---------------------------------------------------------------- one API call
_last_call = [0.0]


def call(model, key, parts, gen_config):
    body = json.dumps({"contents": [{"parts": parts}], "generationConfig": gen_config}).encode("utf-8")
    url = API.format(model=model, key=key)
    for attempt in range(len(RETRY_WAITS) + 1):
        wait = MIN_GAP_S - (time.time() - _last_call[0])
        if wait > 0:
            time.sleep(wait)
        _last_call[0] = time.time()
        t0 = time.time()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                out = json.loads(r.read().decode("utf-8"))
            return {"http": 200, "seconds": round(time.time() - t0, 2), "json": out}
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")
            try:
                err = json.loads(msg)["error"]
                msg = err["message"].split(" For more information")[0]
                # a 429 names WHICH quota (per-minute vs per-day) and when to retry
                for d in err.get("details") or []:
                    for v in d.get("violations") or []:
                        msg += f" [quota {v.get('quotaId')} limit {v.get('quotaValue')}]"
                    if d.get("retryDelay"):
                        msg += f" [retry in {d['retryDelay']}]"
            except Exception:
                pass
            per_day = "PerDay" in str(msg)          # a daily cap won't lift in 80 s - don't wait on it
            if e.code in (429, 503) and attempt < len(RETRY_WAITS) and not per_day:
                time.sleep(RETRY_WAITS[attempt])
                continue
            return {"http": e.code, "seconds": round(time.time() - t0, 2), "error": str(msg)[:240]}
        except Exception as e:  # network, timeout - our side (DNS blips seen 2026-09-19), so retry
            if attempt < len(RETRY_WAITS):
                time.sleep(RETRY_WAITS[attempt])
                continue
            return {"http": 0, "seconds": round(time.time() - t0, 2), "error": f"{type(e).__name__}: {e}"[:240]}


def usage(resp):
    u = (resp.get("json") or {}).get("usageMetadata") or {}
    return {"prompt_tokens": u.get("promptTokenCount"), "output_tokens": u.get("candidatesTokenCount"),
            "thought_tokens": u.get("thoughtsTokenCount", 0)}


def reply_text(resp):
    cands = (resp.get("json") or {}).get("candidates") or []
    if not cands:
        fb = ((resp.get("json") or {}).get("promptFeedback") or {}).get("blockReason")
        return "", fb or "NO_CANDIDATES"
    parts = (cands[0].get("content") or {}).get("parts") or []
    return "".join(p.get("text", "") for p in parts), cands[0].get("finishReason", "")


# ---------------------------------------------------------------- scoring
def norm(v):
    return re.sub(r"[^A-Za-z0-9]", "", str(v or "")).upper()


def date_tuple(v):
    m = re.search(r"(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2,4})", str(v or ""))
    if not m:
        return None
    d, mo, y = (int(x) for x in m.groups())
    return (d, mo, y + 2000 if y < 100 else y)


def amount(v):
    s = re.sub(r"[^\d.]", "", str(v or ""))
    try:
        return round(float(s), 2) if s else None
    except ValueError:
        return None


def same(key, want, got):
    if key == "Date":
        dw, dg = date_tuple(want), date_tuple(got)
        return dw is not None and dw == dg
    if key == "Total Invoice Amount":
        aw, ag = amount(want), amount(got)
        return aw is not None and aw == ag
    return norm(want) == norm(got)


def score_reply(raw, field_map, want):
    """Score one reply the way the office would see it: every object = a row; keep the best."""
    lst, how = parse_invoices(raw, list(field_map))
    scored = [k for k in KEYS if norm(want.get(k))]
    best = None
    for obj in lst or []:
        got = {field_map[k]: str(obj.get(k, "") or "") for k in field_map}
        right = [k for k in scored if same(k, want.get(k), got.get(k))]
        if best is None or len(right) > len(best["right"]):
            best = {"got": got, "right": right}
    right = best["right"] if best else []
    wrong = [k for k in scored if k not in right]
    return {"rows": len(lst or []), "parse": how, "hits": len(right), "miss": len(wrong),
            "wrong_fields": wrong, "blank_fields": [k for k in wrong if best is None or not norm(best["got"].get(k))],
            "total_ok": "Total Invoice Amount" in right, "got": best["got"] if best else {}}


def ground_truth():
    from openpyxl import load_workbook
    ws = load_workbook(XTRACT / "Vendor_Invoices.xlsx").active
    hdr = [c.value for c in ws[1]]
    si = hdr.index("Source File")
    truth = {}
    for row in ws.iter_rows(min_row=2, values_only=True):
        src = str(row[si] or "").split(" (#")[0].strip()
        if src.lower().endswith((".jpg", ".jpeg", ".png")):
            truth[src] = {hdr[i]: row[i] for i in range(len(hdr))}
    return truth


# ---------------------------------------------------------------- summary + the pre-registered rule
def summarise(recs):
    summary = {}
    for r in recs:
        s = summary.setdefault(r["config"], {"hits": 0, "miss": 0, "blank": 0, "totals": 0, "bills": 0,
                                             "errors": 0, "split": 0, "salvaged": 0, "maxtok": 0,
                                             "seconds": [], "thought": [], "tot_by_bill": {}, "err_by_bill": {}})
        if r.get("http") != 200:
            s["errors"] += 1
            s["err_by_bill"][r["bill"]] = s["err_by_bill"].get(r["bill"], 0) + 1
            continue
        s["hits"] += r["hits"]
        s["miss"] += r["miss"]
        s["blank"] += len(r["blank_fields"])
        s["totals"] += int(r["total_ok"])
        s["bills"] += 1
        s["split"] += int(r["rows"] > 1)
        s["salvaged"] += int(r["parse"] == "salvage")
        s["maxtok"] += int(r.get("finish") == "MAX_TOKENS")
        s["seconds"].append(r["seconds"])
        s["thought"].append(r.get("thought_tokens") or 0)
        s["tot_by_bill"][r["bill"]] = s["tot_by_bill"].get(r["bill"], 0) + int(r["total_ok"])

    print("\n=== SUMMARY (best row per bill; fields scored only where the verified row has a value) ===")
    print(f"{'config':32} {'right':>5} {'wrong':>5} {'blank':>5} {'totals':>6} {'split':>5} "
          f"{'salv':>4} {'maxtok':>6} {'err':>3} {'med_s':>6} {'max_s':>6} {'thought':>7}")
    for spec, s in summary.items():
        med = statistics.median(s["seconds"]) if s["seconds"] else 0
        mx = max(s["seconds"]) if s["seconds"] else 0
        avg_t = round(sum(s["thought"]) / len(s["thought"])) if s["thought"] else 0
        print(f"{spec:32} {s['hits']:>5} {s['miss']:>5} {s['blank']:>5} "
              f"{str(s['totals']) + '/' + str(s['bills']):>6} {s['split']:>5} {s['salvaged']:>4} "
              f"{s['maxtok']:>6} {s['errors']:>3} {med:>6} {mx:>6} {avg_t:>7}")

    base = summary.get(BASELINE)
    if not base:
        return
    print(f"\n=== PRE-REGISTERED RULE vs {BASELINE} ===")
    print("pass = strictly more fields right, no bill's total right fewer times than 2.5, median <= 2x 2.5's")
    for spec, s in summary.items():
        if spec == BASELINE:
            continue
        if s["errors"] or base["errors"] or s["bills"] != base["bills"]:
            # A lost total on a bill with NO errors on either side is final - the missing
            # calls were other bills and cannot bring it back.
            sure = sorted(b for b, n in base["tot_by_bill"].items() if not s["err_by_bill"].get(b)
                          and not base["err_by_bill"].get(b) and s["tot_by_bill"].get(b, 0) < n)
            if sure:
                print(f"{spec:32} FAIL  totals: NO (lost on {','.join(sure)}) - decided despite "
                      f"{s['errors'] + base['errors']} errored call(s) on other bills")
            else:
                print(f"{spec:32} INCOMPLETE - errors {s['errors']} vs {base['errors']}, "
                      f"bills {s['bills']} vs {base['bills']}; not comparable")
            continue
        lost = [b for b, n in base["tot_by_bill"].items() if s["tot_by_bill"].get(b, 0) < n]
        med_b, med_c = statistics.median(base["seconds"]), statistics.median(s["seconds"])
        checks = [("fields", s["hits"] > base["hits"], f"{s['hits']} vs {base['hits']}"),
                  ("totals", not lost, "none lost" if not lost else "lost on " + ",".join(sorted(lost))),
                  ("speed", med_c <= 2 * med_b, f"median {med_c}s vs {med_b}s")]
        verdict = "PASS" if all(ok for _, ok, _ in checks) else "FAIL"
        print(f"{spec:32} {verdict}  " + "  |  ".join(f"{n}: {'ok' if ok else 'NO'} ({d})" for n, ok, d in checks))


# ---------------------------------------------------------------- commands
def cmd_probe(args):
    key = api_key()
    variants = ["none", "budget:0", "level:minimal", "level:low"]
    print(f"{'model':22} {'thinking':15} {'http':>4} {'sec':>6} {'thought_tok':>11}  note")
    for model in args.model:
        for v in variants:
            gen = {"temperature": 0, "maxOutputTokens": 256}
            tc = thinking_config(v)
            if tc:
                gen["thinkingConfig"] = tc
            r = call(model, key, [{"text": "Reply with the word OK."}], gen)
            text, fin = reply_text(r) if r["http"] == 200 else ("", "")
            note = f"reply={text.strip()[:12]!r} finish={fin}" if r["http"] == 200 else r.get("error", "")
            print(f"{model:22} {v:15} {r['http']:>4} {r['seconds']:>6} "
                  f"{str(usage(r)['thought_tokens']):>11}  {note}", flush=True)


def cmd_bench(args):
    key = api_key()
    prompt, field_map, version, nlines = load_code_gs(args.code_rev, args.code_file)
    schema = array_schema(list(field_map.keys()))
    truth = ground_truth()
    photos = [(src, XTRACT / "processed" / src) for src in truth if (XTRACT / "processed" / src).exists()]
    print(f"Code.gs {version} ({args.code_rev or args.code_file or 'working tree'}): prompt {nlines} lines, "
          f"{len(field_map)} fields asked, 10 scored. Verified photos found: {len(photos)}")
    if len(photos) != 5:
        sys.exit("Expected the 5 verified photos - check VendorInvoices/processed before trusting results")
    images = {src: shrink_like_phone(p) for src, p in photos}
    out = open(args.out, "a", encoding="utf-8") if args.out else None
    recs = []

    for spec in args.config:
        model, think, temps = parse_spec(spec)
        tc = thinking_config(think)
        for run in range(1, args.runs + 1):
            for idx, (src, _) in enumerate(photos, 1):
                parts = [{"text": prompt}, {"inline_data": {"mime_type": "image/jpeg", "data": images[src]}}]
                attempts, secs = [], 0.0
                for temp in temps:                        # Code.gs recitation ladder
                    gen = {"temperature": temp, "maxOutputTokens": 16384}
                    if not args.no_schema:            # 2026-09-21: the schema broke multi-bill PDFs
                        gen.update({"responseMimeType": "application/json", "responseSchema": schema})
                    if tc:
                        gen["thinkingConfig"] = tc
                    r = call(model, key, parts, gen)
                    secs += r["seconds"]
                    if r["http"] != 200:
                        break
                    text, fin = reply_text(r)
                    attempts.append(fin)
                    if parse_invoices(text)[0] or fin != "RECITATION":
                        break
                rec = {"config": spec, "code": version, "run": run, "bill": f"B{idx}", "src": src,
                       "http": r["http"], "seconds": round(secs, 2), "attempts": attempts}
                rec.update(usage(r))
                if r["http"] != 200:
                    rec["error"] = r.get("error")
                    print(f"{spec:32} run{run} B{idx}  HTTP {r['http']}: {rec['error']}", flush=True)
                else:
                    rec.update({"finish": fin, "raw": text,
                                "want": {k: str(truth[src].get(k) or "") for k in KEYS}})
                    rec.update(score_reply(text, field_map, truth[src]))
                    print(f"{spec:32} run{run} B{idx}  {rec['seconds']:>6}s  finish={fin:10} rows={rec['rows']} "
                          f"parse={rec['parse']:7} wrong={','.join(rec['wrong_fields']) or '-'}", flush=True)
                recs.append(rec)
                if out:
                    out.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    out.flush()
    if out:
        out.close()
    summarise(recs)


def cmd_rescore(args):
    """Re-score a saved JSONL from its raw replies - no API calls, no photos sent."""
    _, field_map, _, _ = load_code_gs(args.code_rev)
    recs = []
    lines = [ln for f in args.jsonl for ln in Path(f).read_text(encoding="utf-8").splitlines() if ln.strip()]
    for line in lines:
        r = json.loads(line)
        if r.get("http") == 200:
            if "raw" not in r:
                sys.exit("This JSONL has no raw replies (made by the old script) - it cannot be re-scored")
            r.update(score_reply(r["raw"], field_map, r["want"]))
        recs.append(r)
    summarise(recs)


def cmd_selftest(_args):
    """Offline checks of the ported parser and the scorer - including that they can say NO."""
    fm = {"date": "Date", "invoice_no": "Invoice No.", "total": "Total Invoice Amount"}
    want = {"Date": "05/08/2026", "Invoice No.": "INV-7", "Total Invoice Amount": "1,180.00"}
    ok = True

    def check(name, cond):
        nonlocal ok
        ok &= bool(cond)
        print(f"{'PASS' if cond else 'FAIL'}  {name}")

    full = '[{"date":"05-08-2026","invoice_no":"INV 7","total":"1180"}]'
    cut = '[{"date":"05-08-2026","invoice_no":"INV 7","total":"1180"},{"date":"06-08-2026","invo'
    split = '[{"date":"05-08-2026","invoice_no":"","total":""},{"date":"","invoice_no":"INV-7","total":"1180"}]'
    brace_in_str = '[{"date":"5/8/26","invoice_no":"A}{B","total":"99"}'
    check("clean array parses as 1 row", parse_invoices(full)[0] and parse_invoices(full)[1] == "array")
    lst, how = parse_invoices(cut)
    check("MAX_TOKENS reply salvages the 1 complete object", how == "salvage" and len(lst) == 1)
    check("brace inside a string does not break salvage", parse_invoices(brace_in_str)[0][0]["invoice_no"] == "A}{B")
    # production order: salvage runs before the single-object fallback, so it catches this
    check("bare object becomes 1 row", parse_invoices('{"total":"5"}') == ([{"total": "5"}], "salvage"))
    check("garbage returns nothing", parse_invoices("no json here") == (None, "none"))
    check("NEGATIVE: a prose aside is not a bill (v3.3)",
          parse_invoices('See [p1]\n{"note":"x"}\n{"total":"5"}', ["total"]) == ([{"total": "5"}], "salvage"))
    s = score_reply(full, fm, want)
    check("correct reply scores 3/3", s["hits"] == 3 and s["total_ok"])
    s = score_reply(cut, fm, want)
    check("salvaged reply is scored, not zeroed", s["hits"] == 3 and s["parse"] == "salvage")
    s = score_reply(split, fm, want)
    check("split bill: 2 rows, scored on best row (2/3)", s["rows"] == 2 and s["hits"] == 2)
    s = score_reply('[{"date":"05-08-2026","invoice_no":"INV-7","total":"1118"}]', fm, want)
    check("NEGATIVE: wrong total is caught", not s["total_ok"] and s["wrong_fields"] == ["Total Invoice Amount"])
    s = score_reply('[{"date":"08-05-2026","invoice_no":"INV-7","total":"1180"}]', fm, want)
    check("NEGATIVE: day/month swap is caught", "Date" in s["wrong_fields"])
    s = score_reply("", fm, want)
    check("NEGATIVE: empty reply scores 0 with 0 rows", s["hits"] == 0 and s["rows"] == 0)
    check("spec @1.0#tag -> 1.0 on every rung", parse_spec("m=budget:0@1.0#tight") == ("m", "budget:0", [1.0] * 3))
    check("plain spec keeps the v2.x ladder", parse_spec("m=budget:0") == ("m", "budget:0", TEMPS))
    prompt, fmap, ver, n = load_code_gs()
    check(f"working-tree Code.gs {ver} parses ({n} prompt lines, {len(fmap)} fields)", len(fmap) >= 10)
    prompt, fmap, ver, n = load_code_gs("HEAD")
    check(f"HEAD Code.gs {ver} parses ({n} prompt lines, {len(fmap)} fields)", len(fmap) >= 10)
    print("ALL PASS" if ok else "SELFTEST FAILED")
    sys.exit(0 if ok else 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--test-key", action="store_true",
                    help="use GEMINI_TEST_KEY (Tony's second Google account, separate daily allowance) "
                         "instead of the office key. 3.x models only: 2.5 is closed to new projects")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("selftest")
    p = sub.add_parser("probe")
    p.add_argument("--model", action="append", required=True)
    b = sub.add_parser("bench")
    b.add_argument("--config", action="append", required=True, help="model=budget:N | level:NAME | none")
    b.add_argument("--runs", type=int, default=2)
    b.add_argument("--out", help="JSONL detail file (holds bill values - keep it OUT of the repo)")
    b.add_argument("--code-rev", help="read Code.gs from this git revision instead of the working tree")
    b.add_argument("--code-file", help="read a Code.gs copy (e.g. a prompt variant in a scratch folder)")
    b.add_argument("--no-schema", action="store_true",
                   help="free-form reply: no responseMimeType/responseSchema (tag the config #noschema)")
    rs = sub.add_parser("rescore")
    rs.add_argument("jsonl", nargs="+", help="one or more JSONL files, scored together")
    rs.add_argument("--code-rev")
    args = ap.parse_args()
    if args.test_key:
        # 2026-09-24: on a NEW Google project gemini-2.5-flash answers 404 "no longer available
        # to new users" while the models list still shows it - refuse up front, don't spend calls.
        global KEY_LINE
        KEY_LINE = "GEMINI_TEST_KEY"
        models = args.model if args.cmd == "probe" else (
            [c.split("=", 1)[0] for c in args.config] if args.cmd == "bench" else [])
        old = [m for m in models if m.startswith("gemini-2")]
        if old:
            sys.exit(f"--test-key can't serve {', '.join(old)} (2.x is closed to new projects) - "
                     "bench those on the office key")
    {"selftest": cmd_selftest, "probe": cmd_probe, "bench": cmd_bench, "rescore": cmd_rescore}[args.cmd](args)


if __name__ == "__main__":
    main()
