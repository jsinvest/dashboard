import copy
from datetime import date, datetime
import unittest

from dashboard_upload_audit import KST, SPECS, completion_exit_code, completion_state, expected_day, json_issues, observed_day


class PositionBandAuditTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 15, 22, tzinfo=KST)
        self.payload = {
            'month': '2027-03', 'asOf': '2026-12-11', 'confirmedThrough': '2026-12-11',
            'institution': [], 'foreignCash': {}, 'index': {'2026-12-11': 776.22},
            'daily': [{'d': '2026-12-11', 'iv': -303320, 'iq': -1581, 'ic': -517785,
                       'fv': 573840, 'fq': 2990, 'fc': -2659931}],
        }

    def test_missing_monday_blocks_tuesday_audit(self):
        spec = next(s for s in SPECS if s[0] == 'position-bands')
        required = expected_day(spec[3], spec[4], self.now, set())
        self.assertEqual(required, date(2026, 12, 14))
        self.assertEqual(json_issues(spec[0], self.payload, self.now), [])
        actual = observed_day(spec[0], self.payload)
        result = completion_state([{'id': spec[0], 'expected_date': str(required),
                                   'remote_date': str(actual),
                                   'issues': ['EXPECTED_DATE_NOT_PUBLISHED'] if actual < required else []}])
        self.assertEqual(completion_exit_code(result), 2)
        self.assertFalse(result['all_required_updates_complete'])

    def test_calendar_day_cutoff_weekends_and_official_holiday(self):
        for d, expected in [(12, 11), (13, 11), (14, 11), (15, 14), (16, 15)]:
            with self.subTest(day=d):
                self.assertEqual(expected_day('previous-trade', 0, self.now.replace(day=d), set()), date(2026, 12, expected))
        self.assertEqual(expected_day('previous-trade', 0, self.now, {date(2026, 12, 14)}), date(2026, 12, 11))
        self.assertEqual(expected_day('previous-trade', 0, self.now.replace(hour=0), set()), date(2026, 12, 14))

    def test_missing_and_duplicate_dates_rejected(self):
        for change in ('empty', 'duplicate', 'asof', 'confirmation'):
            d = copy.deepcopy(self.payload)
            if change == 'empty': d['daily'] = []
            if change == 'duplicate': d['daily'] *= 2
            if change == 'asof': d['asOf'] = '2026-12-14'
            if change == 'confirmation': d['confirmedThrough'] = '2026-12-14'
            with self.subTest(change=change): self.assertTrue(json_issues('position-bands', d, self.now))

    def test_missing_or_noninteger_flow_and_index_rejected(self):
        for change in ('missing_amount', 'bool_contracts', 'fraction_amount', 'missing_index', 'nonfinite_index'):
            d = copy.deepcopy(self.payload)
            if change == 'missing_amount': del d['daily'][0]['fv']
            if change == 'bool_contracts': d['daily'][0]['fq'] = True
            if change == 'fraction_amount': d['daily'][0]['iv'] = 1.5
            if change == 'missing_index': d['index'] = {}
            if change == 'nonfinite_index': d['index']['2026-12-11'] = float('nan')
            with self.subTest(change=change): self.assertTrue(json_issues('position-bands', d, self.now))


if __name__ == '__main__':
    unittest.main()
