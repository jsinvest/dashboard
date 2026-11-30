import json
from pathlib import Path
import tempfile
import unittest

import prepare_verified_research as export


class ResearchExportTests(unittest.TestCase):
    def fixture(self, root):
        source, repo = root / 'source', root / 'repo'
        folder = source / 'output/index_direction_model'
        folder.mkdir(parents=True)
        raw = source / 'raw_20261127.csv'
        raw.write_text('preserved original', encoding='utf-8')
        model = {'trade_date': '20261127', 'research_status': 'RESEARCH_ONLY',
                 'data_quality': {'source_files': {str(raw): export.sha(raw)}},
                 'prediction_records': [{'number': 42}], 'f202609_adx_regime_research_audit': {'original': '26/36 and 30/66'}}
        csv = source / 'signals.csv'; csv.write_text('original signals', encoding='utf-8')
        squeeze = {'trade_date': '20261130', 'status': 'OK_RESEARCH_ONLY',
                   'usage_policy': {'current_status': 'RESEARCH_ONLY'},
                   'latest_signals': {m: {'trade_date': '2026-11-30', 'source_quality': 'OK',
                       'last_completed_bar': '2026-11-30T15:20:00', 'direction': 'NEUTRAL',
                       'squeeze_release_within_last_3_bars': False} for m in ['KOSPI', 'KOSDAQ']},
                   'files': {'sources': {str(raw): export.sha(raw)}, 'daily_signal_csv': str(csv), 'daily_signal_csv_sha256': export.sha(csv)}}
        self.write(folder / export.MODEL, model); self.write(folder / export.SQUEEZE, squeeze)
        self.refresh_validation(folder)
        fear = export.required_sources(source, '20261130')[-1]
        fear.parent.mkdir(parents=True); fear.write_text('genuine repaired fear source', encoding='utf-8')
        return source, repo, folder, raw

    def write(self, path, data):
        path.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')

    def refresh_validation(self, folder):
        model = export.read(folder / export.MODEL)
        self.write(folder / 'validation_latest.json', {'status': 'OK_RESEARCH_ONLY', 'research_status': 'RESEARCH_ONLY',
             'can_use_for_decision': False, 'source_hashes_match': True, 'trade_date': model['trade_date'],
             'analysis_sha256': export.sha(folder / export.MODEL), 'source_count_verified': len(model['data_quality']['source_files'])})

    def test_prior_export_hashes_privacy_missing_and_original_values(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, folder, raw = self.fixture(Path(temp))
            before = export.sha(folder / export.MODEL)
            result = export.prepare(repo, source, '20261130', True)
            self.assertEqual(len(result['missing_current_required_sources']), 3)
            self.assertEqual(result['current_combined_research_status'], 'WAITING_SOURCE')
            self.assertFalse(result['current_signal_usable'])
            self.assertEqual(export.sha(folder / export.MODEL), before)
            out = repo / 'market-analysis'
            for name, expected in result['output_sha256'].items():
                self.assertEqual(export.sha(out / name), expected)
                self.assertFalse(export.leaks(name, (out / name).read_bytes()))
            public = export.read(out / export.MODEL)
            self.assertEqual(public['prediction_records'], [{'number': 42}])
            self.assertEqual(public['trade_date'], '20261127')
            self.assertTrue(all(key.startswith('source-file://') for key in public['data_quality']['source_files']))
            self.assertNotIn('publication_verified', result)

    def test_explicit_prior_option_required(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, _, _ = self.fixture(Path(temp))
            with self.assertRaisesRegex(ValueError, 'allow-prior-snapshot'):
                export.prepare(repo, source, '20261130')

    def test_original_hash_tamper_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, _, raw = self.fixture(Path(temp)); raw.write_text('tampered')
            with self.assertRaisesRegex(ValueError, 'SHA256'):
                export.prepare(repo, source, '20261130', True)

    def test_future_model_date_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, folder, _ = self.fixture(Path(temp)); model = export.read(folder / export.MODEL)
            model['trade_date'] = '20261201'; self.write(folder / export.MODEL, model)
            with self.assertRaisesRegex(ValueError, 'Future'):
                export.prepare(repo, source, '20261130', True)

    def test_duplicate_normalized_source_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, folder, raw = self.fixture(Path(temp)); model = export.read(folder / export.MODEL)
            model['data_quality']['source_files'][str(raw.parent / '.' / '..' / raw.parent.name / raw.name)] = export.sha(raw)
            self.write(folder / export.MODEL, model); self.refresh_validation(folder)
            with self.assertRaisesRegex(ValueError, 'Duplicate source'):
                export.prepare(repo, source, '20261130', True)

    def test_recompute_required_when_current_files_exist(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, _, _ = self.fixture(Path(temp))
            for path in export.required_sources(source, '20261130'):
                path.parent.mkdir(parents=True, exist_ok=True); path.write_text('present')
            with self.assertRaisesRegex(ValueError, 'recompute current'):
                export.prepare(repo, source, '20261130', True)

    def test_current_squeeze_bad_quality_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, folder, _ = self.fixture(Path(temp)); squeeze = export.read(folder / export.SQUEEZE)
            squeeze['latest_signals']['KOSDAQ']['source_quality'] = 'GAP'; self.write(folder / export.SQUEEZE, squeeze)
            with self.assertRaisesRegex(ValueError, 'quality/date'):
                export.prepare(repo, source, '20261130', True)

    def test_duplicate_json_key_and_future_source_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); raw = root / 'bad.json'; raw.write_text('{"x":1,"x":2}')
            with self.assertRaisesRegex(ValueError, 'Duplicate JSON'):
                export.read(raw)
            future = root / 'future_20261201.csv'; future.write_text('future')
            with self.assertRaisesRegex(ValueError, 'Future-dated source'):
                export.verify_sources({str(future): export.sha(future)}, '20261130')

    def test_future_squeeze_completed_bar_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            source, repo, folder, _ = self.fixture(Path(temp)); squeeze = export.read(folder / export.SQUEEZE)
            squeeze['latest_signals']['KOSPI']['last_completed_bar'] = '2026-12-01T09:00:00'
            self.write(folder / export.SQUEEZE, squeeze)
            with self.assertRaisesRegex(ValueError, 'quality/date'):
                export.prepare(repo, source, '20261130', True)


if __name__ == '__main__':
    unittest.main()
