"""Evidence-backed ceilings for independently completed regular cash weeks.

These ceilings permit already completed data above the Sunday minimum; they
never move that publication deadline or turn a daily observation into a week.
"""
from datetime import date, datetime, time, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
from zoneinfo import ZoneInfo

NASDAQ_URL = 'https://www.nasdaq.com/market-activity/stock-market-holiday-schedule'
KST = timezone(timedelta(hours=9))
MONTHS = {name: i for i, name in enumerate(('January February March April May June July August September October November December').split(), 1)}


def parse_nasdaq_facts(raw):
    text = raw.decode('utf-8-sig')
    if 'Closes: 4:00 pm Eastern Time Zone' not in text:
        raise ValueError('Nasdaq regular cash closing-time evidence missing')
    closed, early, seen, years = set(), {}, set(), set()
    for line in text.splitlines():
        m = re.search(r'\|\s*([A-Za-z]+) (\d{1,2}), (\d{4})\s*\|\s*(Closed|1:00 p\.m\.(?: ET)?)\s*$', line)
        if not m:
            continue
        value = date(int(m[3]), MONTHS[m[1]], int(m[2]))
        if value in seen:
            raise ValueError('Duplicate Nasdaq calendar fact')
        seen.add(value); years.add(value.year)
        if m[4] == 'Closed':
            closed.add(value)
        else:
            early[value] = 13
    if not years or any(sum(d.year == y for d in closed) < 9 for y in years):
        raise ValueError('Incomplete Nasdaq annual holiday facts')
    return {'closed': closed, 'early': early, 'years': years}


def load_nasdaq_calendar(path, now):
    p = Path(path); record = json.loads(p.read_text(encoding='utf-8-sig'))
    checked = datetime.fromisoformat(record['checked_at'])
    if (record.get('status') != 'VERIFIED' or record.get('source_url') != NASDAQ_URL
            or record.get('market') != 'NASDAQ regular cash' or checked.utcoffset() is None
            or not timedelta(0) <= now - checked <= timedelta(days=7)):
        raise ValueError('Nasdaq official calendar source/time not verified')
    raw = Path(record['fact_capture_path']).read_bytes()
    if hashlib.sha256(raw).hexdigest() != record['fact_capture_sha256']:
        raise ValueError('Nasdaq calendar fact-capture hash mismatch')
    calendar = parse_nasdaq_facts(raw)
    if calendar['years'] != set(record['calendar_years']):
        raise ValueError('Nasdaq calendar year mismatch')
    calendar['evidence'] = {'path': str(p), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest(),
                            'source_url': NASDAQ_URL, 'fact_capture_sha256': record['fact_capture_sha256'],
                            'retrieval_method': record['retrieval_method'], 'checked_at': record['checked_at']}
    return calendar


def last_session(friday, closed, verified_years):
    days = [friday - timedelta(days=i) for i in range(4, -1, -1)]
    if any(d.year not in verified_years for d in days):
        raise ValueError('Completed cash week needs all relevant official calendar years')
    sessions = [d for d in days if d not in closed]
    if not sessions:
        raise ValueError('Cash week has no verified regular session')
    return sessions[-1]


def completed_sessions(now, krx_holidays, nasdaq):
    if now.utcoffset() is None or not hasattr(krx_holidays, 'years'):
        raise ValueError('Verified calendars and an aware observation time are required')
    korea = now.astimezone(KST)
    friday = korea.date() + timedelta(days=4 - korea.weekday())
    ks = last_session(friday, krx_holidays, krx_holidays.years)
    # The daily producer uses the previous local session. Do not infer a
    # same-day KRX closing time from a holiday-only calendar.
    if ks >= korea.date():
        ks = last_session(friday - timedelta(days=7), krx_holidays, krx_holidays.years)
    eastern = now.astimezone(ZoneInfo('America/New_York'))
    friday = eastern.date() + timedelta(days=4 - eastern.weekday())
    ns = last_session(friday, nasdaq['closed'], nasdaq['years'])
    close = datetime.combine(ns, time(nasdaq['early'].get(ns, 16)), ZoneInfo('America/New_York'))
    if eastern < close:
        ns = last_session(friday - timedelta(days=7), nasdaq['closed'], nasdaq['years'])
    return {'kospi': ks, 'nasdaq': ns}
