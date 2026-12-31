import copy
from datetime import date, datetime
import json
from pathlib import Path
import unittest

from verify_cta_trend import KST, due_week, payload, validate
import dashboard_upload_audit as audit


class CTAWeeklyPublicationTests(unittest.TestCase):
    def setUp(self):
        self.week = date(2026, 11, 27)
        # Fix the fixture period instead of treating later real releases as
        # November data. Production history remains untouched.
        data = payload((Path(__file__).resolve().parents[1] / 'cta-trend/index.html').read_bytes())
        for item in data.values():
            item['weeks'] = [row for row in item['weeks'] if date.fromisoformat(row[0]) <= self.week]
        self.body = b'<script type="application/json" id="data">' + json.dumps(data).encode() + b'</script>'

    def altered(self, edit):
        d = copy.deepcopy(payload(self.body)); edit(d)
        return b'<script type="application/json" id="data">' + json.dumps(d).encode() + b'</script>'

    def test_sunday_deadline(self):
        self.assertEqual(due_week(datetime(2026, 11, 29, 9, 59, tzinfo=KST)), date(2026, 11, 20))
        self.assertEqual(due_week(datetime(2026, 11, 29, 10, tzinfo=KST)), self.week)
        self.assertEqual(due_week(datetime(2026, 12, 1, 9, tzinfo=KST)), self.week)

    def test_two_markets_current_and_historical_prefix(self):
        checked = validate(self.body, self.week)
        self.assertEqual(set(checked['markets']), {'kospi', 'nasdaq'})
        revised = self.altered(lambda d: d['kospi']['weeks'][0].__setitem__(5, 0))
        with self.assertRaisesRegex(ValueError, 'history changed'):
            validate(revised, self.week, self.body)

    def test_stale_duplicate_and_future_bars_rejected(self):
        for edit in [lambda d: d['nasdaq'].update(status='stale'),
                     lambda d: d['kospi']['weeks'].append(d['kospi']['weeks'][-1]),
                     lambda d: d['nasdaq']['weeks'][-1].__setitem__(0, '2026-12-04')]:
            with self.assertRaises(ValueError):
                validate(self.altered(edit), self.week)
        with self.assertRaisesRegex(ValueError, 'completed week missing'):
            validate(self.body, date(2026, 12, 4))

    def test_auditor_detects_cta_and_tampered_html(self):
        self.assertIn('cta', {row[0] for row in audit.SPECS})
        status = validate(self.body, self.week)
        read = lambda p: self.body if p.endswith('html') else json.dumps(status).encode()
        audit.publication_evidence(read, 'cta', 'cta-trend/status.json')
        with self.assertRaisesRegex(ValueError, '불일치'):
            audit.publication_evidence(lambda p: self.body + b' ' if p.endswith('html') else json.dumps(status).encode(),
                                       'cta', 'cta-trend/status.json')


if __name__ == '__main__':
    unittest.main()
