"""Publication decisions: schedules, provisional editions, and public-only ZIPs."""
import json
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import dashboard_upload_audit as a


class YearBoundaryCalendars(unittest.TestCase):
    """Offline date fixtures only; no future execution or market observations."""

    def record(self, root, year, checked, trade_date=None):
        folder = root / str(year)
        folder.mkdir(exist_ok=True)
        closed = (["2026-01-01", "2026-03-02", "2026-05-05", "2026-12-25", "2026-12-31"]
                  if year == 2026 else ["2027-01-01", "2027-02-08", "2027-03-01", "2027-05-05", "2027-12-31"])
        raw = folder / "raw.json"
        raw.write_text(json.dumps({"block1": [{"calnd_dd": d, "holdy_nm": "OFFLINE_FIXTURE"} for d in closed]}))
        d = {"status": "VERIFIED", "calendar_year": year, "market": "KRX",
             "checked_at_kst": checked, "raw_path": str(raw), "raw_sha256": a.sha(raw.read_bytes()),
             "holiday_count": len(closed),
             "source_url": "https://open.krx.co.kr/contents/MKD/01/0110/01100305/MKD01100305.jsp",
             "data_url": "https://open.krx.co.kr/contents/OPN/99/OPN99000001.jspx"}
        if trade_date:
            d["trade_date"] = trade_date
        p = folder / "calendar_validation_fixture.json"
        p.write_text(json.dumps(d), encoding="utf-8")
        return p

    def calendars(self, root, clock="2027-01-04T22:00:00+09:00"):
        now = a.datetime.fromisoformat(clock)
        current = self.record(root, 2027, clock, now.strftime("%Y%m%d"))
        previous = self.record(root, 2026, "2026-12-27T22:00:00+09:00", "20261227")
        return now, current, previous

    def mocked_audit(self, root, now, current, previous):
        bodies = {}
        for key, label, path, cadence, hour in a.SPECS:
            d = {"as_of": now.date().isoformat(), "file": "fixture.zip", "html_sha256": a.sha(b"fixture"),
                 "start_date": "2026-12-24", "end_date": "2026-12-30"}
            bodies[path] = json.dumps(d).encode()
        def git(root, *args):
            if args[0] in {"rev-parse", "log"}:
                return b"offline-fixture"
            raise AssertionError("Unexpected Git operation")
        def observed(key, payload):
            return (a.date(2026, 12, 30) if key == "etf" else
                    a.date(2026, 12, 30) if key == "position-bands" else now.date())
        with (patch.object(a, "git", side_effect=git),
              patch.object(a, "publication_evidence", side_effect=lambda read, key, path: (path, None, bodies[path], {})),
              patch.object(a, "read_object", side_effect=lambda root, ref, path: bodies[path]),
              patch.object(a, "fetch", side_effect=lambda base, path, stamp: b"fixture" if path == "cta-trend/index.html" else bodies.get(path, b"{}")),
              patch.object(a, "observed_day", side_effect=observed),
              patch.object(a, "json_issues", return_value=[]),
              patch.object(a, "check_assets", return_value=[]),
              patch.object(a, "validate_cta"), patch.object(a, "verify_bundle")):
            return a.audit(root, root, root, "fixture", "https://offline.invalid/", now, current, previous)

    def test_actual_week_ends_across_both_verified_years(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for clock, expected_start, expected_end in [
                    ("2027-01-02T08:59:59+09:00", "2026-12-18", "2026-12-24"),
                    ("2027-01-02T09:00:00+09:00", "2026-12-24", "2026-12-30"),
                    ("2027-01-04T22:00:00+09:00", "2026-12-24", "2026-12-30"),
                    ("2027-01-09T22:00:00+09:00", "2026-12-30", "2027-01-08"),
                    ("2027-01-16T08:59:59+09:00", "2026-12-30", "2027-01-08"),
                    ("2027-01-16T09:00:00+09:00", "2027-01-08", "2027-01-15")]:
                now, current, previous = self.calendars(root, clock)
                holidays, evidence = a.calendar_evidence(current, now, previous)
                self.assertEqual(holidays.years, {2026, 2027})
                start, end, nominal = a.weekly_source_period(now, holidays)
                self.assertEqual((start.isoformat(), end.isoformat()), (expected_start, expected_end))
                self.assertEqual(a.expected_day("weekly", 9, now, holidays), end)
            now = a.datetime.fromisoformat("2027-01-04T22:00:00+09:00")
            self.assertEqual(a.expected_day("previous-trade", 0, now, holidays), a.date(2026, 12, 30))
            self.assertEqual(a.expected_day("trade", 21, now, holidays), a.date(2027, 1, 4))

    def test_full_eighteen_rows_continue_with_missing_previous_year(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            now, current, previous = self.calendars(root)
            result = self.mocked_audit(root, now, current, root / "missing.json")
            self.assertEqual(result["summary"]["items"], 18)
            self.assertEqual(result["summary"]["exit_code"], 2)
            rows = {x["id"]: x for x in result["items"]}
            self.assertEqual(rows["etf"]["expected_date_status"], "UNRESOLVED")
            self.assertEqual(rows["position-bands"]["expected_date_status"], "UNRESOLVED")
            for key in ["market-ai", "cash", "news", "reports", "cta"]:
                self.assertEqual(rows[key]["issues"], [])

    def test_bad_prior_raw_hash_blocks_only_dependent_rows(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            now, current, previous = self.calendars(root)
            d = json.loads(previous.read_text())
            Path(d["raw_path"]).write_bytes(b"tampered")
            result = self.mocked_audit(root, now, current, previous)
            self.assertEqual(result["summary"]["items"], 18)
            self.assertEqual(result["summary"]["exit_code"], 2)
            self.assertIn("해시 불일치", result["calendar"]["errors"]["2026"])
            self.assertFalse(next(x for x in result["items"] if x["id"] == "market-ai")["issues"])

    def test_missing_current_year_cannot_use_verified_previous_year(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            now, current, previous = self.calendars(root)
            result = self.mocked_audit(root, now, root / "missing.json", previous)
            self.assertEqual(result["summary"]["items"], 18)
            rows = {x["id"]: x for x in result["items"]}
            self.assertEqual(rows["cash"]["calendar_status"], "UNRESOLVED")
            self.assertEqual(rows["market-ai"]["calendar_status"], "UNRESOLVED")
            self.assertEqual(rows["news"]["issues"], [])

    def test_full_audit_with_verified_pair_and_adjacent_discovery(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            now, current, previous = self.calendars(root)
            result = self.mocked_audit(root, now, current, None)
            self.assertEqual(result["summary"]["items"], 18)
            self.assertEqual(result["summary"]["exit_code"], 0)
            self.assertEqual(set(result["calendar"]["years"]), {"2026", "2027"})

    def test_wrong_year_source_and_stale_current_proof_are_not_accepted(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            now, current, previous = self.calendars(root)
            d = json.loads(previous.read_text())
            d["calendar_year"] = 2027
            previous.write_text(json.dumps(d))
            holidays, evidence = a.calendar_evidence(current, now, previous)
            self.assertEqual(holidays.years, {2027})
            with self.assertRaises(ValueError):
                a.expected_day("weekly", 9, now, holidays)
            d = json.loads(current.read_text())
            d["checked_at_kst"] = "2027-01-03T22:00:00+09:00"
            current.write_text(json.dumps(d))
            holidays, evidence = a.calendar_evidence(current, now, previous)
            with self.assertRaises(ValueError):
                a.expected_day("trade", 21, now, holidays)


class PublicationDecisions(unittest.TestCase):
    def test_shortened_week_uses_actual_thursday_end(self):
        now = a.datetime.fromisoformat("2026-12-26T22:00:00+09:00")
        holidays = {a.date(2026, 12, 25)}
        required, scheduled, shortened = a.weekly_source_schedule(now, holidays)
        self.assertEqual(required, a.date(2026, 12, 24))
        self.assertEqual(scheduled, a.date(2026, 12, 25))
        self.assertEqual(shortened, [{"week_ending": "2026-12-25", "last_regular_session": "2026-12-24"}])
        self.assertEqual(a.weekly_source_period(now, holidays)[:2], (a.date(2026, 12, 18), a.date(2026, 12, 24)))
        self.assertEqual(a.expected_day("trade", 21, now, holidays), a.date(2026, 12, 24))

    def test_closed_prior_friday_uses_that_weeks_actual_session(self):
        now = a.datetime.fromisoformat("2026-04-11T22:00:00+09:00")
        self.assertEqual(a.weekly_source_period(now, {a.date(2026, 4, 3)})[:2],
                         (a.date(2026, 4, 2), a.date(2026, 4, 10)))

    def test_entirely_closed_week_does_not_guess_or_skip_to_prior_week(self):
        now = a.datetime.fromisoformat("2026-04-11T22:00:00+09:00")
        holidays = {a.date(2026, 4, n) for n in range(6, 11)}
        with self.assertRaisesRegex(ValueError, "주 전체"):
            a.expected_day("weekly", 9, now, holidays)

    def test_regular_weekly_deadline_and_missing_publication_remain_required(self):
        before = a.datetime.fromisoformat("2026-12-19T08:59:59+09:00")
        due = before.replace(hour=9, minute=0, second=0)
        self.assertEqual(a.expected_day("weekly", 9, before, set()), a.date(2026, 12, 11))
        self.assertEqual(a.expected_day("weekly", 9, due, set()), a.date(2026, 12, 18))
        result = a.completion_state([{"id": "etf", "expected_date": "2026-12-18",
                                     "public_date": "2026-12-11", "issues": ["EXPECTED_DATE_NOT_PUBLISHED"]}])
        self.assertEqual(a.completion_exit_code(result), 2)

    def test_weekly_source_pair_cannot_assume_previous_year_calendar(self):
        now = a.datetime.fromisoformat("2027-01-02T22:00:00+09:00")
        with self.assertRaisesRegex(ValueError, "직전 연도"):
            a.expected_day("weekly", 9, now, {a.date(2027, 1, 1)})

    def test_cash_uses_its_22_hour_deadline_independently_of_market(self):
        specs = {row[0]: row for row in a.SPECS}
        for clock, cash_day in [("21:00:00", "2026-12-02"), ("21:59:59", "2026-12-02"), ("22:00:00", "2026-12-03")]:
            now = a.datetime.fromisoformat("2026-12-03T" + clock + "+09:00")
            self.assertEqual(a.expected_day(*specs['cash'][3:], now, set()).isoformat(), cash_day)
            self.assertEqual(a.expected_day(*specs['market-ai'][3:], now, set()).isoformat(), "2026-12-03")

    def test_identical_published_bytes_do_not_clear_overdue_cash(self):
        row = {"id": "cash", "expected_date": "2026-11-18", "public_date": "2026-11-12",
               "pages_matches_commit": True, "issues": ["EXPECTED_DATE_NOT_PUBLISHED"]}
        for expected in ("2026-11-18", "2026-11-19"):
            result = a.completion_state([dict(row, expected_date=expected)])
            self.assertEqual(result["status"], "ACTION_REQUIRED")
            self.assertFalse(result["all_required_updates_complete"])
            self.assertEqual(a.completion_exit_code(result), 2)

    def test_optional_exclusions_do_not_block_independent_production(self):
        result = a.completion_state([
            {"id": "research", "issues": ["SOURCE_HASH_MISMATCH"]},
            {"id": "us-index", "issues": ["VALIDATION_EXCLUDED"]},
            {"id": "leaders", "issues": ["LEADER_AUXILIARY:자료 불일치"]},
            {"id": "market-ai", "issues": ["FINAL_PENDING"]},
            {"id": "cash", "issues": []}])
        self.assertEqual(a.completion_exit_code(result), 0)
        self.assertTrue(result["required_publication_checks_pass"])
        self.assertFalse(result["publication_recovery_verified"])
        self.assertIsNone(result["all_required_updates_complete"])
        self.assertEqual(len(result["excluded_or_pending_items"]), 4)

    def test_current_dates_do_not_clear_schema_or_publication_errors(self):
        for issue in ("PAGES_DIFFERS_FROM_PINNED_COMMIT", "SCHEMA:market_views.evidence", "FINAL_NOT_PUBLISHED"):
            result = a.completion_state([{"id": "market-ai", "issues": [issue]}])
            self.assertEqual(a.completion_exit_code(result), 2)

    def review_publication(self, manifest_date="20261111", tamper=False):
        name = "futures_public_review_20261111.zip"
        futures = {"as_of": "20261111", "futures_contract": "F202612",
                   "charts": [{"file": "chart.png"}], "downloads": [{"file": name}]}
        public = {"latest.json": json.dumps(futures, indent=2).encode(), "chart.png": b"reviewed chart"}
        records = [{"file": n, "sha256": a.sha(b)} for n, b in public.items()]
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w") as z:
            for n, b in public.items():
                z.writestr(n, b"tampered" if tamper and n == "chart.png" else b)
            z.writestr("review_manifest_20261111.json", json.dumps({
                "as_of": manifest_date, "contract": "F202612", "files": records}))
        return {**{"supply-zone/" + n: b for n, b in public.items()},
                "supply-zone/" + name: output.getvalue(),
                "legacy.json": b'{"as_of":"20261110"}'}

    def test_explicit_current_review_zip_wins_over_hidden_legacy_descriptor(self):
        files = self.review_publication()
        path, member, body, metadata = a.publication_evidence(files.__getitem__, "futures-zip", "legacy.json")
        self.assertEqual(path, "supply-zone/futures_public_review_20261111.zip")
        self.assertEqual(a.observed_day("futures-zip", a.evidence_json(body, member)), a.date(2026, 11, 11))
        self.assertEqual(metadata["bundle_format"], "dated_public_review")

    def test_invalid_current_review_zip_never_falls_back_to_legacy(self):
        for files in [self.review_publication(manifest_date="20261110"), self.review_publication(tamper=True)]:
            with self.assertRaises(ValueError):
                a.publication_evidence(files.__getitem__, "futures-zip", "legacy.json")

    def test_unlinked_review_zip_does_not_override_legacy(self):
        files = self.review_publication()
        d = json.loads(files["supply-zone/latest.json"])
        d["downloads"] = []
        files["supply-zone/latest.json"] = json.dumps(d).encode()
        self.assertEqual(a.publication_evidence(files.__getitem__, "futures-zip", "legacy.json")[:2], ("legacy.json", None))

    def test_git_eol_conversion_is_reported_without_changing_archive_hash_checks(self):
        files = self.review_publication()
        files["supply-zone/latest.json"] = files["supply-zone/latest.json"].replace(b"\n", b"\r\n")
        path, member, body, metadata = a.publication_evidence(files.__getitem__, "futures-zip", "legacy.json")
        self.assertEqual(metadata["eol_normalized_members"], ["latest.json"])
        # Semantic JSON equivalence alone is insufficient: changed whitespace
        # other than line endings, values, or binary image bytes still fail.
        for name, replacement in [("latest.json", b"{}"), ("chart.png", b"reviewed chart\r\n")]:
            changed = dict(files, **{"supply-zone/" + name: replacement})
            with self.assertRaises((ValueError, KeyError)):
                a.verify_review_bundle(body, files["supply-zone/latest.json"], path.split("/")[-1], lambda n: changed["supply-zone/" + n])

    def test_daily_deadline_and_holiday(self):
        holidays = {a.date(2026, 10, 9)}
        self.assertEqual(a.expected_day("trade", 21, a.datetime(2026, 10, 12, 20, tzinfo=a.KST), holidays), a.date(2026, 10, 8))
        self.assertEqual(a.expected_day("trade", 21, a.datetime(2026, 10, 12, 21, tzinfo=a.KST), holidays), a.date(2026, 10, 12))
        self.assertEqual(a.expected_day("trade", 17, a.datetime(2026, 10, 11, 21, tzinfo=a.KST), holidays), a.date(2026, 10, 8))

    def test_weekly_schedule_does_not_expect_daily_etf(self):
        for now, expected in [("2026-11-10T21:00:00+09:00", "2026-11-06"), ("2026-11-14T08:59:00+09:00", "2026-11-06"), ("2026-11-14T09:00:00+09:00", "2026-11-13")]:
            self.assertEqual(a.expected_day("weekly", 9, a.datetime.fromisoformat(now), set()).isoformat(), expected)
        self.assertIsNone(a.expected_day("source", 20, a.datetime.now(a.KST), set()))

    def test_today_does_not_mean_final(self):
        d = {name: [] for name in ["executive_summary", "market_views", "risk_flags", "next_session_checks", "candidate_stocks", "final_picks"]}
        d.update(elliott_wave_view={}, data_validation={"phase": "PROVISIONAL"})
        self.assertEqual(a.json_issues("market-ai", d, a.datetime(2026, 11, 10, 20, tzinfo=a.KST)), ["FINAL_PENDING"])
        self.assertEqual(a.json_issues("market-ai", d, a.datetime(2026, 11, 10, 21, tzinfo=a.KST)), ["FINAL_NOT_PUBLISHED"])

    def test_both_news_editions_required(self):
        d = {"reports": [{"edition": "morning", "cutoff": "2026-11-10T07:00:00+09:00"}]}
        self.assertEqual(a.json_issues("news", d, a.datetime(2026, 11, 10, 9, tzinfo=a.KST)), [])
        self.assertEqual(a.json_issues("news", d, a.datetime(2026, 11, 10, 21, tzinfo=a.KST)), ["NEWS_EDITION_MISSING"])

    def test_bundle_repair_uses_committed_public_files_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            subprocess.run(["git", "config", "user.email", "audit@example.invalid"], cwd=root, check=True)
            subprocess.run(["git", "config", "user.name", "Audit Test"], cwd=root, check=True)
            folder = root / "supply-zone"
            folder.mkdir()
            image = b"committed public chart"
            d = {"as_of": "2026-11-10", "futures_contract": "F202612", "data_validation": {"trade_date": "20261110", "ready_for_editorial_review": True},
                 "charts": [{"file": "chart.png", "sha256": a.sha(image)}], "downloads": []}
            (folder / "latest.json").write_text(json.dumps(d), encoding="utf8")
            (folder / "chart.png").write_bytes(image)
            subprocess.run(["git", "add", "--", "supply-zone/latest.json", "supply-zone/chart.png"], cwd=root, check=True)
            subprocess.run(["git", "commit", "-qm", "public source"], cwd=root, check=True)
            (folder / "chart.png").write_bytes(b"uncommitted unrelated dirty chart")
            (folder / "private_account.csv").write_text("private", encoding="utf8")
            result = a.repair_bundle(root, "HEAD", a.datetime(2026, 11, 10, 21, tzinfo=a.KST))
            archive = (folder / result["file"]).read_bytes()
            a.verify_bundle(result, archive, d, lambda n: a.read_object(root, "HEAD", "supply-zone/" + n))
            self.assertEqual(result["file_count"], 2)
            self.assertEqual((folder / "chart.png").read_bytes(), b"uncommitted unrelated dirty chart")
            subprocess.run(["git", "add", "--", "supply-zone/data_bundle_latest.json", "supply-zone/futures_options_data_bundle_latest.zip"], cwd=root, check=True)
            subprocess.run(["git", "commit", "-qm", "bundle"], cwd=root, check=True)
            self.assertEqual(a.repair_bundle(root, "HEAD", a.datetime.now(a.KST))["status"], "UNCHANGED")
            altered = dict(result, as_of="20261109")
            with self.assertRaisesRegex(ValueError, "기준일 불일치"):
                a.verify_bundle(altered, archive, d, lambda n: a.read_object(root, "HEAD", "supply-zone/" + n))

    def test_zip_path_traversal_rejected(self):
        with self.assertRaises(ValueError):
            a.public_files({"downloads": [{"file": "../private.csv"}]})

    def market_publication(self, research_date="20261110"):
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w") as archive:
            archive.writestr("index_multitimeframe_validation_latest.json", json.dumps({"status": "OK", "trade_date": "20261110", "can_use_for_decision": True}))
            archive.writestr("validation/mandatory_audit.json", json.dumps({
                "status": "OK", "trade_date": "20261110",
                "sources": [{"path": "C:/source/index_direction_research_latest.json", "sha256": "a" * 64}],
                "research_handoff": {"status": "RESEARCH_ONLY", "trade_date": research_date,
                                     "automatic_effect": {"final_market_view": "NONE"}}}))
        bundle = output.getvalue()
        return {
            "market-analysis/latest.json": json.dumps({"as_of": "20261110", "data_bundle": {
                "file": "market_data_bundle_latest.zip", "as_of": "20261110", "sha256": a.sha(bundle)}}).encode(),
            "market-analysis/market_data_bundle_latest.zip": bundle,
            "legacy.json": json.dumps({"trade_date": "20261109"}).encode()}

    def test_current_linked_bundle_wins_over_retained_legacy_file(self):
        files = self.market_publication()
        for key in ("index-mtf", "research"):
            path, member, body, metadata = a.publication_evidence(files.__getitem__, key, "legacy.json")
            self.assertEqual(path, "market-analysis/market_data_bundle_latest.zip")
            self.assertEqual(a.observed_day(key, a.evidence_json(body, member)), a.date(2026, 11, 10))
            self.assertEqual(metadata["legacy_path"], "legacy.json")
        self.assertEqual(metadata["research_status"], "RESEARCH_ONLY")
        self.assertEqual(metadata["source_research_sha256"], "a" * 64)

    def test_bad_bundle_hash_cannot_fall_back_to_a_good_looking_date(self):
        files = self.market_publication()
        files["market-analysis/market_data_bundle_latest.zip"] += b"tampered"
        with self.assertRaisesRegex(ValueError, "해시 불일치"):
            a.publication_evidence(files.__getitem__, "research", "legacy.json")

    def test_same_day_bundle_does_not_make_old_research_current(self):
        files = self.market_publication(research_date="20261109")
        with self.assertRaisesRegex(ValueError, "연구 인계자료 기준일/상태 불일치"):
            a.publication_evidence(files.__getitem__, "research", "legacy.json")

    def test_legacy_publication_remains_supported(self):
        files = self.market_publication()
        files["market-analysis/latest.json"] = b'{"as_of":"20261109"}'
        path, member, body, metadata = a.publication_evidence(files.__getitem__, "index-mtf", "legacy.json")
        self.assertEqual((path, member, metadata), ("legacy.json", None, {}))
        self.assertEqual(a.evidence_json(body)["trade_date"], "20261109")


if __name__ == "__main__":
    unittest.main()
