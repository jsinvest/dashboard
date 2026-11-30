import json
import tempfile
import unittest
from pathlib import Path

import attach_leader_new_high as consumer


class AttachmentTests(unittest.TestCase):
    def fixture(self, root):
        integration = root / 'integration'
        integration.mkdir()
        source = root / 'source.csv'
        source.write_text('unchanged source', encoding='utf-8')
        dashboard = root / 'index.html'
        dashboard.write_text('<b>시장 기준일 2026-11-27</b><div class="daily-sector-detail" id="dailySectorDetail"></div><script>const score=42;</script>', encoding='utf-8')
        published = root / 'validation.json'
        published.write_text(json.dumps({'status': 'INTRADAY_CONTENT_VALIDATED', 'trade_date': '20261127', 'source_sha256': 'leaderhash', 'rows': 1, 'excluded': 0}), encoding='utf-8')
        data = {'trade_date': '20261127', 'new_high_date': '20261127', 'new_high_usable': True,
                'new_high_validation': {'usable': True, 'declared_status': 'OK'},
                'input_hashes': {str(source): consumer.digest(source)},
                'leader_validation': {'content_status': 'OK', 'unaccounted': [], 'sha256': 'leaderhash', 'rows': 1, 'excluded': 0, 'can_cross_check': False},
                'stocks': [{'market': 'KOSPI', 'code': '000001', 'score_adjustment': 0, 'cross_check': {'status': '자료 불일치'}}],
                'issues': ['주도주 생성기 증빙 미확보']}
        (integration / 'latest.json').write_text(json.dumps(data), encoding='utf-8')
        (integration / 'report.html').write_text('<h1>independent prices</h1>', encoding='utf-8')
        validation = {'status': 'OK', 'process_exit_code': 0, 'original_files_unchanged': True, 'trade_date': '20261127',
                      'latest_sha256': consumer.digest(integration / 'latest.json'), 'report_sha256': consumer.digest(integration / 'report.html'),
                      'stock_count': 1, 'score_adjustments': 0, 'duplicate_stock_keys': 0, 'data_status': '자료 불일치'}
        (integration / 'validation_latest.json').write_text(json.dumps(validation), encoding='utf-8')
        return integration, published, dashboard, source

    def rewrite(self, integration, field, value):
        path = integration / 'latest.json'
        data = consumer.read_json(path)
        data[field] = value
        path.write_text(json.dumps(data), encoding='utf-8')
        vp = integration / 'validation_latest.json'
        validation = consumer.read_json(vp)
        validation['latest_sha256'] = consumer.digest(path)
        vp.write_text(json.dumps(validation), encoding='utf-8')

    def test_price_only_attachment_preserves_baseline_and_unverified_status(self):
        with tempfile.TemporaryDirectory() as temp:
            integration, published, dashboard, source = self.fixture(Path(temp))
            original = dashboard.read_text(encoding='utf-8')
            output = Path(temp) / 'release/index.html'
            result = consumer.attach(integration, published, dashboard, output)
            self.assertEqual(dashboard.read_text(encoding='utf-8'), original)
            self.assertEqual(result['combined_data_status'], '자료 불일치')
            self.assertFalse(result['leader_cross_check_usable'])
            self.assertIn('<script>const score=42;</script>', output.read_text(encoding='utf-8'))
            self.assertEqual(consumer.digest(output.parent / 'leader-mapping/new-high-report.html'), consumer.digest(integration / 'report.html'))

    def test_source_tamper_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            integration, published, dashboard, source = self.fixture(Path(temp))
            source.write_text('changed', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'source hash'):
                consumer.verify(integration, published)

    def test_public_report_redaction_preserves_original_and_separate_hashes(self):
        with tempfile.TemporaryDirectory() as temp:
            integration, published, dashboard, source = self.fixture(Path(temp))
            private = 'C:' + chr(92) + chr(92).join(['Users', 'fixture', 'source.csv'])
            report = integration / 'report.html'
            original = ('<p>data</p><span>' + private + '</span>').encode()
            report.write_bytes(original)
            validation_path = integration / 'validation_latest.json'
            validation = consumer.read_json(validation_path)
            validation['report_sha256'] = consumer.digest(report)
            validation_path.write_text(json.dumps(validation), encoding='utf-8')
            output = Path(temp) / 'release/index.html'
            result = consumer.attach(integration, published, dashboard, output)
            exported = output.parent / 'leader-mapping/new-high-report.html'
            self.assertEqual(report.read_bytes(), original)
            self.assertNotIn(private.encode(), exported.read_bytes())
            self.assertEqual(consumer.leaks(exported.name, exported.read_bytes()), [])
            self.assertEqual(result['source_report_sha256'], consumer.digest(report))
            self.assertEqual(result['report_sha256'], consumer.digest(exported))
            self.assertTrue(result['privacy_transform_performed'])

    def test_mismatched_date_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            integration, published, _, _ = self.fixture(Path(temp))
            self.rewrite(integration, 'new_high_date', '20261130')
            with self.assertRaisesRegex(ValueError, 'dates'):
                consumer.verify(integration, published)

    def test_public_report_hash_uses_git_lf_bytes_without_changing_source(self):
        with tempfile.TemporaryDirectory() as temp:
            integration, published, dashboard, source = self.fixture(Path(temp))
            report = integration / 'report.html'
            original = b'<h1>prices</h1>\r\n<p>verified</p>\r\n'
            report.write_bytes(original)
            validation_path = integration / 'validation_latest.json'
            validation = consumer.read_json(validation_path)
            validation['report_sha256'] = consumer.digest(report)
            validation_path.write_text(json.dumps(validation), encoding='utf-8')
            output = Path(temp) / 'release/index.html'
            result = consumer.attach(integration, published, dashboard, output)
            exported = output.parent / 'leader-mapping/new-high-report.html'
            self.assertEqual(exported.read_bytes(), original.replace(b'\r\n', b'\n'))
            self.assertEqual(report.read_bytes(), original)
            self.assertEqual(result['report_sha256'], consumer.digest(exported))
            self.assertEqual(result['source_report_sha256'], consumer.digest(report))

    def test_nonzero_score_adjustment_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            integration, published, _, _ = self.fixture(Path(temp))
            stocks = consumer.read_json(integration / 'latest.json')['stocks']
            stocks[0]['score_adjustment'] = 1
            self.rewrite(integration, 'stocks', stocks)
            with self.assertRaisesRegex(ValueError, 'Scores'):
                consumer.verify(integration, published)


if __name__ == '__main__':
    unittest.main()
