import unittest
import pandas as pd
import leader_mapping_data as data


class BusinessUniverse(unittest.TestCase):
    def test_excluded_high_score_cannot_lead_or_change_denominator(self):
        def row(name, code, score):
            r = {f'c{i}': 0 for i in range(17)}
            r.update(c1='지주·종합상사', c4=name, c5=code, c6='KOSPI', c7=score,
                     c8=2, c9=1, c10=100, c12=1, c13='위', c14='위')
            return r
        stock = pd.DataFrame([row('정상기업', '000001', 40),
                              row('대신 KOSPI200인덱스 X클래스', '0106J0', 99),
                              row('테스트스팩', '000002', 99)])
        original = stock.copy(deep=True)
        stats = data.sector_stats(stock)
        self.assertEqual(stats['KOSPI'][0]['sample'], 1)
        self.assertEqual(stats['KOSPI'][0]['leader'], '정상기업')
        self.assertEqual([r['name'] for r in data.stock_rows(stock, 'KOSPI', '지주·종합상사', 5, {})], ['정상기업'])
        history = data.cumulative({'20261210': stats}, ['20261210'])
        self.assertEqual(history['KOSPI']['history']['지주·종합상사']['l'], [('정상기업', 1)])
        pd.testing.assert_frame_equal(stock, original)

    def test_do_not_drop_real_operating_names(self):
        for name in ['삼성에스디에스', 'SV인베스트먼트', '에이전트AI', '인덱스솔루션']:
            self.assertEqual(data.business_exclusion_reason(name), '')


if __name__ == '__main__':
    unittest.main()
