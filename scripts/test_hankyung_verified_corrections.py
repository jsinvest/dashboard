import copy
import unittest

from hankyung_verified_corrections import apply_verified_corrections


class VerifiedCorrectionsTests(unittest.TestCase):
    def test_two_reports_only_and_idempotent(self):
        tlb = {'날짜': '2026-12-30', '종목코드': '356860', '종목명': '티엘비',
               '기관': '메리츠증권', '제목': '메모리 기판, 새로운 업사이클의 주인공', '목표주가': None}
        kumho = {'날짜': '2026-12-30', '종목코드': '073240', '종목명': '금호타이어',
                 '기관': '대신증권', '제목': '선반영된 악재, 재반영될 호재', '목표주가': 8000}
        older = {**kumho, '날짜': '2026-10-30', '제목': '외생변수로 인한 부담과 기회'}
        db = {'details': [tlb, kumho, older], 'summary': [], 'meta': {}}
        sig = {'up': [], 'down': [{**kumho, '구분': '목표주가 하향', '방향': 'DOWN'}], 'meta': {}}
        day = {'reports': [{'date': '2026-12-30', 'code': '073240', 'name': '금호타이어',
                            'broker': '대신증권', 'author': '김귀연, 박서영',
                            'title': '선반영된 악재, 재반영될 호재', 'price': 8000,
                            'previous_price': 9200, 'status': '목표주가 하향'}],
               'held_reports': [{'date': '2026-12-30', 'code': '356860', 'name': '티엘비',
                                 'broker': '메리츠증권', 'author': '양승수',
                                 'title': '메모리 기판, 새로운 업사이클의 주인공',
                                 'price': 0, 'previous_price': 47000, 'status': '목표주가 하향'}]}
        daily = {'days': {'2026-10-30': {'reports': [{'code': '073240', 'status': '목표주가 하향'}]},
                          '2026-12-30': day}}
        old_day = copy.deepcopy(daily['days']['2026-10-30'])
        result = apply_verified_corrections(db, sig, daily)
        self.assertEqual([(x['code'], x['status']) for x in result],
                         [('356860', '목표주가 상향'), ('073240', '목표주가 유지')])
        self.assertEqual([(r['종목코드'], r['목표주가']) for r in db['details'] if r['날짜'] == '2026-12-30'],
                         [('073240', 8000), ('356860', 56000)])
        self.assertEqual((len(sig['up']), len(sig['down'])), (1, 0))
        self.assertEqual((day['up'], day['down'], len(day['held_reports'])), (1, 0, 0))
        self.assertEqual([(r['code'], r['status']) for r in day['non_directional_reports']],
                         [('073240', '목표주가 유지')])
        self.assertEqual(daily['days']['2026-10-30'], old_day)
        snapshot = copy.deepcopy((db, sig, daily))
        apply_verified_corrections(db, sig, daily)
        self.assertEqual((db, sig, daily), snapshot)
        # A later collector may encounter the same erroneous list rows again.
        db['details'].append(tlb.copy())
        sig['down'].append({**kumho, '구분': '목표주가 하향', '방향': 'DOWN'})
        day['held_reports'].append({'date': '2026-12-30', 'code': '356860', 'name': '티엘비',
                                    'broker': '메리츠증권', 'author': '양승수',
                                    'title': '메모리 기판, 새로운 업사이클의 주인공',
                                    'price': 0, 'previous_price': 47000, 'status': '목표주가 하향'})
        day['reports'].append({'date': '2026-12-30', 'code': '073240', 'name': '금호타이어',
                               'broker': '대신증권', 'author': '김귀연, 박서영',
                               'title': '선반영된 악재, 재반영될 호재', 'price': 8000,
                               'previous_price': 9200, 'status': '목표주가 하향'})
        apply_verified_corrections(db, sig, daily)
        self.assertEqual((db, sig, daily), snapshot)

    def test_identity_mismatch_fails(self):
        db = {'details': [], 'summary': [], 'meta': {}}
        sig = {'up': [], 'down': [], 'meta': {}}
        daily = {'days': {'2026-12-30': {'reports': [], 'held_reports': []}}}
        with self.assertRaises(AssertionError):
            apply_verified_corrections(db, sig, daily)


if __name__ == '__main__':
    unittest.main()
