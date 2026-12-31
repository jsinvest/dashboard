"""Offline calendar and malformed-bar regressions; no price collection/posting."""
from datetime import date, datetime, timedelta
import copy
import json
import unittest
import hashlib
from pathlib import Path
import tempfile

from cta_market_calendar import completed_sessions, load_nasdaq_calendar, NASDAQ_URL
from dashboard_upload_audit import VerifiedHolidays
from verify_cta_trend import validate


class CompletedMarketWeeks(unittest.TestCase):
    def setUp(self):
        self.krx = VerifiedHolidays(); self.krx.years.update({2026, 2027})
        self.krx.update({date(2026, 12, 25), date(2026, 12, 31), date(2027, 1, 1)})
        self.nasdaq = {'years': {2026, 2027}, 'closed': {date(2026, 12, 25), date(2027, 1, 1)},
                       'early': {date(2026, 12, 24): 13}}
        self.minimum = date(2026, 12, 25)
        # Clearly synthetic OHLC for validator exercise, never real prices.
        common = [['2010-01-08', 10, 12, 9, 11, -5], ['2026-12-24', 10, 12, 9, 11, -4]]
        self.data = {'kospi': {'status': 'ok', 'weeks': common + [['2026-12-30', 10, 12, 9, 11, -3]]},
                     'nasdaq': {'status': 'ok', 'weeks': copy.deepcopy(common)}}

    def clock(self, value):
        return datetime.fromisoformat(value)

    def caps(self, clock):
        return completed_sessions(self.clock(clock), self.krx, self.nasdaq)

    def body(self, data=None):
        return b'<script type="application/json" id="data">' + json.dumps(data or self.data).encode() + b'</script>'

    def test_year_end_markets_are_independent(self):
        caps = self.caps('2026-12-31T22:00:00+09:00')
        self.assertEqual(caps, {'kospi': date(2026, 12, 30), 'nasdaq': date(2026, 12, 24)})
        out = validate(self.body(), self.minimum, completed_sessions=caps)
        self.assertEqual(out['week_ending'], '2026-12-25')
        self.assertEqual(out['markets']['kospi']['last_session'], '2026-12-30')

    def test_legacy_default_stays_fail_closed(self):
        with self.assertRaises(ValueError):
            validate(self.body(), self.minimum)

    def test_nasdaq_new_year_cash_close_boundary(self):
        self.assertEqual(self.caps('2026-12-31T20:59:59+00:00')['nasdaq'], date(2026, 12, 24))
        self.assertEqual(self.caps('2026-12-31T21:00:00+00:00')['nasdaq'], date(2026, 12, 31))
        self.assertEqual(self.caps('2027-01-04T12:00:00+09:00')['nasdaq'], date(2026, 12, 31))

    def test_nasdaq_christmas_early_close_boundary(self):
        self.assertEqual(self.caps('2026-12-24T17:59:59+00:00')['nasdaq'], date(2026, 12, 18))
        self.assertEqual(self.caps('2026-12-24T18:00:00+00:00')['nasdaq'], date(2026, 12, 24))

    def test_normal_friday_and_same_day_krx_not_inferred(self):
        self.assertEqual(self.caps('2027-01-08T20:59:59+00:00')['nasdaq'], date(2026, 12, 31))
        self.assertEqual(self.caps('2027-01-08T21:00:00+00:00')['nasdaq'], date(2027, 1, 8))
        self.assertEqual(self.caps('2026-12-30T22:00:00+09:00')['kospi'], date(2026, 12, 24))

    def test_missing_adjacent_calendar_year_is_not_normalized(self):
        self.krx.years.remove(2027)
        with self.assertRaisesRegex(ValueError, 'calendar years'):
            self.caps('2026-12-31T22:00:00+09:00')

    def test_ongoing_nasdaq_week_and_partial_week_row_rejected(self):
        caps = self.caps('2026-12-31T22:00:00+09:00')
        for market, value in [('nasdaq', '2026-12-30'), ('kospi', '2026-12-29')]:
            data = copy.deepcopy(self.data)
            if market == 'nasdaq':
                data[market]['weeks'].append([value, 10, 12, 9, 11, -3])
            else:
                data[market]['weeks'][-1][0] = value
            with self.assertRaises(ValueError):
                validate(self.body(data), self.minimum, completed_sessions=caps)

    def test_prices_duplicates_and_prefix_guards_preserved(self):
        caps = self.caps('2026-12-31T22:00:00+09:00')
        for mutate in [lambda d: d['kospi']['weeks'][-1].__setitem__(3, -1),
                       lambda d: d['kospi']['weeks'].append(d['kospi']['weeks'][-1])]:
            data = copy.deepcopy(self.data); mutate(data)
            with self.assertRaises(ValueError):
                validate(self.body(data), self.minimum, completed_sessions=caps)
        changed = copy.deepcopy(self.data); changed['kospi']['weeks'][0][5] = -7
        with self.assertRaisesRegex(ValueError, 'history changed'):
            validate(self.body(changed), self.minimum, self.body(), completed_sessions=caps)

    def test_calendar_capture_hash_and_future_observation_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); raw = root / 'OFFLINE_FACT_FIXTURE.txt'
            raw.write_text('OFFLINE_TEST_NOT_MARKET_EVIDENCE', encoding='utf-8')
            record = {'status': 'VERIFIED', 'market': 'NASDAQ regular cash', 'source_url': NASDAQ_URL,
                      'checked_at': '2026-12-31T21:00:00+09:00', 'calendar_years': [2026, 2027],
                      'fact_capture_path': str(raw), 'fact_capture_sha256': '0' * 64,
                      'retrieval_method': 'OFFLINE_TEST'}
            p = root / 'record.json'; p.write_text(json.dumps(record))
            with self.assertRaisesRegex(ValueError, 'hash mismatch'):
                load_nasdaq_calendar(p, self.clock('2026-12-31T22:00:00+09:00'))
            record['fact_capture_sha256'] = hashlib.sha256(raw.read_bytes()).hexdigest()
            record['checked_at'] = '2027-01-01T08:00:00+09:00'; p.write_text(json.dumps(record))
            with self.assertRaisesRegex(ValueError, 'source/time'):
                load_nasdaq_calendar(p, self.clock('2026-12-31T22:00:00+09:00'))


if __name__ == '__main__':
    unittest.main()
