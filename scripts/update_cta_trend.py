"""Rebuild the two-market CTA panel in a private working copy."""
import argparse
import csv
import hashlib
import json
import math
import os
import tempfile
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from update_nasdaq_positions import ndx_prices, reference_closes, trend_scores


SECTION = Path(__file__).resolve().parents[1] / "cta-trend"
FIRST_WEEK = date(2010, 1, 4)
KIWOOM = Path.home() / "Desktop/trading_strength/output/index_multitimeframe"
FIELDS = ("open", "high", "low", "close")


def read_json(path):
    return json.loads(path.read_bytes().decode("utf-8-sig"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def indexed(rows):
    result = {}
    for day, values in rows:
        if day in result or day.weekday() > 4:
            raise ValueError(f"Duplicate or weekend session {day}")
        op, hi, lo, cl, ref = values
        if not all(math.isfinite(v) and v > 0 for v in values) or not lo <= min(op, cl) <= max(op, cl) <= hi:
            raise ValueError(f"Invalid prices on {day}")
        result[day] = values
    return result


def baseline(market, manifest):
    source = SECTION / "data" / (market + ".csv")
    if sha(source) != manifest["sha256"][market]:
        raise ValueError(f"Changed baseline {market}")
    with source.open(encoding="ascii", newline="") as stream:
        data = indexed((date.fromisoformat(r["date"]), tuple(float(r[k]) for k in (*FIELDS, "model_close")))
                       for r in csv.DictReader(stream))
    if max(data).isoformat() != manifest["through"]:
        raise ValueError("Baseline end date mismatch")
    return data


def kiwoom_tail(folder):
    stamp = folder.name
    manifest = {r["path"]: r["sha256"] for r in read_json(folder / f"manifest_{stamp}.json")["files"]}

    def checked(path):
        if sha(path) != manifest[path.relative_to(folder).as_posix()]:
            raise ValueError(f"Invalid source hash for {path.name}")
        return path

    validation = read_json(checked(folder / f"validation_{stamp}.json"))
    audit = validation["instruments"]["KOSPI"]
    official = audit["official_close_crosscheck"]
    intraday = audit["daily_intraday_close_crosscheck"]
    if (validation["trade_date"] != stamp or not audit["can_use_for_decision"] or
            audit["status"] != "OK" or official["status"] != "MATCH" or intraday["status"] != "MATCH"):
        raise ValueError("KOSPI session or official close verification failed")
    daily = next(a for a in audit["source_audits"] if a["interval"] == "daily")
    rawpath = checked(next(folder.rglob(daily["raw_file"])))
    source = read_json(rawpath)
    if sha(rawpath) != daily["raw_sha256"] or source["api_id"] != "ka20006" or source["request"]["inds_cd"] != "001":
        raise ValueError("Incorrect KOSPI source")
    result = indexed((date.fromisoformat(r["dt"]), tuple(abs(int(r[k])) / 100 for k in
                      ("open_pric", "high_pric", "low_pric", "cur_prc", "cur_prc"))) for r in source["rows"])
    if (len(result) != daily["usable_rows"] or max(result) != date.fromisoformat(stamp) or
            result[max(result)][3] != official["official_close"] or result[max(result)][3] != intraday["intraday_close"]):
        raise ValueError("Incomplete KOSPI source")
    return result


def extend(market, data, end, args):
    last = max(data)
    if end <= last:
        return
    start = last - timedelta(days=8)
    if market == "kospi":
        folder = args.kospi_snapshot
        if folder is None:
            current_stamp = read_json(KIWOOM / "validation_latest.json")["trade_date"]
            folder = KIWOOM / current_stamp
        fresh = kiwoom_tail(folder)
        if max(fresh) < end and max(fresh) != args.kospi_last_session:
            raise ValueError(f"KOSPI source ends on {max(fresh)}. Verify holiday or obtain final session.")
        if args.kospi_last_session and max(d for d in fresh if d <= end) != args.kospi_last_session:
            raise ValueError("KOSPI holiday session mismatch")
    else:
        ref = reference_closes(start, end, args.ndx_reference)
        if max(ref) != end:
            raise ValueError("NDX reference does not cover the requested Friday")
        prices = [(date.fromisoformat(d), p) for d, p in ndx_prices(args.ndx_prices, start, end)
                  if start.isoformat() <= d <= end.isoformat()]
        if {d for d, _ in prices} != {d for d, value in ref.items() if value is not None}:
            raise ValueError("NDX trading dates differ from reference")
        fresh = indexed((d, (*[round(float(n), 2) for n in p], float(ref[d]))) for d, p in prices)
    overlap = {d for d in data if start <= d <= last}
    if not overlap or any(d not in fresh or fresh[d] != data[d] for d in overlap):
        raise ValueError(f"Prior {market} data revised or missing. Reconcile with the dated source.")
    data.update({d: v for d, v in fresh.items() if last < d <= end})


def completed_weeks(data, end):
    weeks = defaultdict(list)
    for d in sorted(data):
        if FIRST_WEEK <= d <= end:
            weeks[d - timedelta(days=d.weekday())].append(d)
    if not weeks or min(weeks) != FIRST_WEEK:
        raise ValueError("Missing start of 2010 history")
    scores = trend_scores({d: v[-1] for d, v in data.items() if d <= end}, {days[-1] for days in weeks.values()})
    result = []
    for days in weeks.values():
        d = days[-1]
        if abs(data[d][3] - data[d][4]) > .020001:
            raise ValueError(f"Weekly close differs from reference on {d}")
        values = [data[day] for day in days]
        result.append([d.isoformat(), values[0][0], max(r[1] for r in values),
                       min(r[2] for r in values), data[d][3], scores[d]])
    return result


def main():
    today = datetime.now(timezone(timedelta(hours=9))).date()
    friday = today - timedelta(days=(today.weekday() - 4) % 7 or 7)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--week-ending", type=date.fromisoformat, default=friday)
    parser.add_argument("--output", required=True, type=Path, help="Private preview HTML path")
    parser.add_argument("--kospi-snapshot", type=Path)
    parser.add_argument("--kospi-last-session", type=date.fromisoformat, help="Independently confirmed KRX holiday-week final session")
    parser.add_argument("--ndx-prices", type=Path)
    parser.add_argument("--ndx-reference", type=Path)
    args = parser.parse_args()
    if args.week_ending.weekday() != 4 or args.week_ending > friday:
        parser.error("Use a completed Friday in Asia/Seoul")
    manifest = read_json(SECTION / "data/provenance.json")
    payload = {}
    for market in ("kospi", "nasdaq"):
        data = baseline(market, manifest)
        try:
            extend(market, data, args.week_ending, args)
            payload[market] = {"weeks": completed_weeks(data, args.week_ending), "status": "ok"}
        except (OSError, ValueError, KeyError, StopIteration) as error:
            # Keep an earlier verified view visible if only one source failed.
            print(f"{market}: {error}")
            fallback = baseline(market, manifest)
            series = completed_weeks(fallback, min(args.week_ending, max(fallback)))
            for path in (args.output, SECTION / "index.html"):
                if path.exists():
                    previous = path.read_text(encoding="utf-8").split('<script type="application/json" id="data">', 1)
                    if len(previous) == 2:
                        saved = json.loads(previous[1].split("</script>", 1)[0])[market]["weeks"]
                        if saved and series[-1][0] < saved[-1][0] <= args.week_ending.isoformat():
                            series = saved
            payload[market] = {"weeks": series, "status": "stale"}
    template = (SECTION / "panel.template.html").read_text(encoding="utf-8")
    content = template.replace("__CTA_DATA__", json.dumps(payload, separators=(",", ":"), allow_nan=False))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=args.output.parent, mode="w", encoding="utf-8", delete=False) as f:
        f.write(content)
    os.replace(f.name, args.output)
    for market, result in payload.items():
        bars = result["weeks"]
        print(market, len(bars), bars[0][0], bars[-1], "rank", 1 + sum(b[5] < bars[-1][5] for b in bars))
    return int(any(item["status"] != "ok" for item in payload.values()))


if __name__ == "__main__":
    raise SystemExit(main())
