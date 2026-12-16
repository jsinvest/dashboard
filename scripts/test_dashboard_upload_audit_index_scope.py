import copy
import io
import json
import unittest
import zipfile

from dashboard_upload_audit import completion_exit_code, completion_state, publication_evidence, scoped_index_publication, sha


class ScopedIndexEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.original = {'trade_date': '20261216', 'status': 'OK', 'can_use_for_decision': True,
                         'instruments': {m: {'can_use_for_decision': True, 'source_sha256': m + '-source'}
                                         for m in ['KOSPI', 'KOSDAQ', 'NIKKEI225']}}
        self.published = copy.deepcopy(self.original)
        self.published['instruments']['NIKKEI225']['can_use_for_decision'] = False
        self.published['publication_scope'] = {
            'status': 'DOMESTIC_VALID_NIKKEI_NATIVE_DAILY_EXCLUDED', 'native_nikkei_missing_date': '20261215',
            'native_nikkei_daily_dependent_statistics_excluded': True,
            'official_independent_chart': 'nikkei_official_context_20261216.png',
            'domestic_sources_retained': True, 'original_native_status_preserved_as_evidence': True}

    def test_only_exclusion_overlay_accepted_without_modifying_original(self):
        self.assertEqual(scoped_index_publication(self.original, self.published), self.published['publication_scope'])
        self.assertTrue(self.original['instruments']['NIKKEI225']['can_use_for_decision'])
        self.assertNotIn('publication_scope', self.original)

    def test_domestic_or_source_changes_rejected(self):
        for market in ['KOSPI', 'KOSDAQ', 'NIKKEI225']:
            d = copy.deepcopy(self.published)
            d['instruments'][market]['source_sha256'] = 'changed'
            with self.subTest(market=market): self.assertIsNone(scoped_index_publication(self.original, d))
        d = copy.deepcopy(self.published)
        d['instruments']['KOSPI']['can_use_for_decision'] = False
        self.assertIsNone(scoped_index_publication(self.original, d))

    def test_native_source_cannot_be_promoted(self):
        d = copy.deepcopy(self.published)
        d['instruments']['NIKKEI225']['can_use_for_decision'] = True
        self.assertIsNone(scoped_index_publication(self.original, d))

    def test_incomplete_scope_wrong_chart_and_future_gap_rejected(self):
        changes = [('domestic_sources_retained', False), ('native_nikkei_missing_date', '20261216'),
                   ('official_independent_chart', '../other.png'), ('unknown_extra', True)]
        for k, v in changes:
            d = copy.deepcopy(self.published); d['publication_scope'][k] = v
            with self.subTest(field=k): self.assertIsNone(scoped_index_publication(self.original, d))

    def test_scope_exclusion_remains_visible_without_blocking_domestic(self):
        result = completion_state([{'id': 'index-mtf', 'issues': ['INDEX_AUXILIARY:NIKKEI_NATIVE_DAILY_EXCLUDED']}])
        self.assertEqual(completion_exit_code(result), 0)
        self.assertEqual(len(result['excluded_or_pending_items']), 1)

    def test_actual_linked_wrapper_and_raw_member_are_both_followed(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as z:
            z.writestr('09_지수다중시간대/validation_20261216.json', json.dumps(self.original))
        bundle = stream.getvalue()
        manifest = {'as_of': '20261216', 'data_bundle': {'file': 'market.zip', 'sha256': sha(bundle), 'as_of': '20261216'},
                    'index_multitimeframe': {'validation_file': 'kospi_kosdaq_nikkei_mtf_validation.json'}}
        files = {'market-analysis/latest.json': json.dumps(manifest).encode(), 'market-analysis/market.zip': bundle,
                 'market-analysis/kospi_kosdaq_nikkei_mtf_validation.json': json.dumps(self.published).encode(),
                 'market-analysis/nikkei_official_context_20261216.png': b'\x89PNG\r\n\x1a\nfixture'}
        p, member, body, meta = publication_evidence(files.__getitem__, 'index-mtf', 'unused.json')
        self.assertEqual(p, 'market-analysis/kospi_kosdaq_nikkei_mtf_validation.json')
        self.assertIsNone(member)
        self.assertFalse(json.loads(body)['instruments']['NIKKEI225']['can_use_for_decision'])
        self.assertEqual(meta['source_zip_member'], '09_지수다중시간대/validation_20261216.json')
        del files['market-analysis/nikkei_official_context_20261216.png']
        with self.assertRaises(KeyError): publication_evidence(files.__getitem__, 'index-mtf', 'unused.json')


if __name__ == '__main__':
    unittest.main()
