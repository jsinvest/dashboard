"""Validate completed-week CTA data without changing the historical model."""
import argparse
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import re

KST = timezone(timedelta(hours=9))


def due_week(now=None):
    now = now or datetime.now(KST)
    sunday = now.date() - timedelta(days=(now.weekday() - 6) % 7)
    if now.weekday() == 6 and now.hour < 10:
        sunday -= timedelta(days=7)
    return sunday - timedelta(days=2)


def payload(body):
    found = re.search(rb'<script type="application/json" id="data">(.*?)</script>', body, re.S)
    if not found:
        raise ValueError('CTA payload missing')
    return json.loads(found[1])


def validate(body, week, previous=None, *, completed_sessions=None):
    data = payload(body)
    old = payload(previous) if previous else None
    result = {}
    if set(data) != {'kospi', 'nasdaq'} or week.weekday() != 4:
        raise ValueError('CTA markets or completed week invalid')
    if completed_sessions is not None and set(completed_sessions) != set(data):
        raise ValueError('Both market completion ceilings are required')
    for market, item in data.items():
        ceiling = completed_sessions[market] if completed_sessions is not None else week
        if (ceiling.weekday() > 4 or ceiling < week - timedelta(days=4)
                or ceiling > week + timedelta(days=7)):
            raise ValueError(f'{market}: invalid verified completion ceiling')
        rows = item['weeks']
        if item['status'] != 'ok' or not rows or rows[0][0] != '2010-01-08':
            raise ValueError(f'{market}: incomplete history/status')
        dates = []
        for row in rows:
            if len(row) != 6:
                raise ValueError('Invalid weekly schema')
            d = date.fromisoformat(row[0]); dates.append(d)
            op, hi, lo, cl, score = row[1:]
            if (d.weekday() > 4 or d > ceiling or (d > week and d != ceiling) or
                not all(isinstance(v, (int, float)) and math.isfinite(v) for v in row[1:]) or
                not 0 < lo <= min(op, cl) <= max(op, cl) <= hi or not -100 <= score <= 100):
                raise ValueError(f'{market}: invalid prices/date/score on {d}')
        if dates != sorted(set(dates)):
            raise ValueError('Duplicate or unordered weekly data')
        if dates[-1] - timedelta(days=dates[-1].weekday()) < week - timedelta(days=4):
            raise ValueError(f'{market}: requested completed week missing')
        if (completed_sessions is not None
                and dates[-1] - timedelta(days=dates[-1].weekday()) == ceiling - timedelta(days=ceiling.weekday())
                and dates[-1] != ceiling):
            raise ValueError(f'{market}: latest row is not the verified final regular session')
        if old and rows[:len(old[market]['weeks'])] != old[market]['weeks']:
            raise ValueError(f'{market}: previously published history changed')
        result[market] = {'last_session': rows[-1][0], 'weeks': len(rows), 'score': rows[-1][5],
                          'change': round(rows[-1][5] - rows[-2][5], 1),
                          'low_rank': 1 + sum(r[5] < rows[-1][5] for r in rows)}
    return {'status': 'OK', 'model_status': 'RESEARCH_ONLY', 'week_ending': week.isoformat(),
            'model': '21/63/126-session price trend proxy; not observed CTA positions',
            'html_sha256': hashlib.sha256(body).hexdigest(), 'markets': result}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--html', type=Path, default=Path(__file__).resolve().parents[1] / 'cta-trend/index.html')
    p.add_argument('--previous', type=Path)
    p.add_argument('--week-ending', type=date.fromisoformat, default=due_week())
    p.add_argument('--status-output', type=Path)
    args = p.parse_args()
    if args.week_ending > due_week():
        p.error('Weekly publication is due Sunday 10:00 KST after completed sessions')
    result = validate(args.html.read_bytes(), args.week_ending, args.previous.read_bytes() if args.previous else None)
    if args.status_output:
        args.status_output.parent.mkdir(parents=True, exist_ok=True)
        args.status_output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
