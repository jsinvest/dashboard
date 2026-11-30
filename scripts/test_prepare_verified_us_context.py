"""Quality gates for independently displayed recent US reference windows."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path.home() / "Desktop/trading_strength"))
import pandas as pd
try:
    import us_index_mtf_daily as us
except ModuleNotFoundError:
    us = None
from prepare_verified_us_context import prepare, recent_complete_window


@unittest.skipIf(us is None, "Requires the local US index producer module")
class RecentWindowTests(unittest.TestCase):
    def setUp(self):
        self.target = us.date(2026, 11, 27)
        self.days = us.sessions(us.date(2026, 11, 16), self.target)
        stamps = pd.DatetimeIndex([])
        for day in self.days:
            index = pd.date_range(us.datetime.combine(day, us.time(9, 30), us.NY), us.close_time(day), freq="5min")
            stamps = stamps.append(index)
        self.five = pd.DataFrame({"open": 100., "high": 101., "low": 99., "close": 100., "volume": 0.}, index=stamps)
        self.daily = pd.DataFrame({"close": 100.}, index=pd.to_datetime(self.days))

    def test_reset_after_historical_gap_retains_gap_and_short_session(self):
        bad = self.five.drop(pd.Timestamp("2026-11-19 12:15", tz=us.NY))
        bars, analysis, gaps = recent_complete_window(bad, self.daily, self.target, us)
        window = analysis["analysis_window"]
        self.assertEqual(window["complete_sessions"], 5)
        self.assertEqual(window["bars_10m"], 177)
        self.assertEqual(window["filled_bars"], 0)
        self.assertFalse(window["source_gap_recovered"])
        self.assertEqual(window["gap_excluded_through"], "2026-11-19")
        self.assertEqual(bars.index[0].date(), us.date(2026, 11, 20))
        self.assertEqual(gaps[0]["missing_5m_count"], 1)
        self.assertEqual((bars.index.date == self.target).sum(), 21)

    def test_latest_gap_and_entire_latest_session_fail(self):
        for bad in [self.five.drop(pd.Timestamp("2026-11-27 12:15", tz=us.NY)), self.five[self.five.index.date < self.target]]:
            with self.assertRaises(ValueError):
                recent_complete_window(bad, self.daily, self.target, us)

    def test_too_short_and_wrong_timestamp_fail(self):
        for bad in [self.five[self.five.index.date >= us.date(2026, 11, 23)],
                    pd.concat([self.five, self.five.iloc[:1].set_axis(pd.DatetimeIndex([pd.Timestamp("2026-11-27 13:05", tz=us.NY)]))])]:
            with self.assertRaises(ValueError):
                recent_complete_window(bad, self.daily, self.target, us)

    def test_partial_is_rejected_without_explicit_display_option(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "validation_latest.json").write_text(json.dumps({"status": "PARTIAL", "can_use_for_context": False}))
            with self.assertRaises(AssertionError):
                prepare(root, root, root, None)
            self.assertFalse((root / "market-analysis").exists())


if __name__ == "__main__":
    unittest.main()
