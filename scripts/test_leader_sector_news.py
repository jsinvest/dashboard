import copy
import unittest
from pathlib import Path

from leader_sector_news import read, validate


class NewsValidationTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(__file__).resolve().parents[1]
        self.payload = read(self.root / 'leader-mapping/news_latest.json')

    def reject(self, mutate):
        p = copy.deepcopy(self.payload)
        mutate(p)
        with self.assertRaises(ValueError):
            validate(p, self.root)

    def test_review(self):
        self.assertEqual(validate(self.payload, self.root)['sector_count'], 10)

    def test_old_date(self):
        self.reject(lambda p: p.update(trade_date='2000-01-01'))

    def test_wrong_source(self):
        self.reject(lambda p: p.update(source_sha256='0' * 64))

    def test_missing_sector(self):
        self.reject(lambda p: p['sectors'].pop())

    def test_changed_stocks(self):
        self.reject(lambda p: p['sectors'][0]['targets'].append('다른 종목'))

    def article_mutation(self, **fields):
        self.reject(lambda p: next(s for s in p['sectors'] if s['articles'])['articles'][0].update(fields))

    def test_future_article(self):
        self.article_mutation(published_at='2099-01-01T10:00:00+09:00')

    def test_stale_article(self):
        self.article_mutation(published_at='2000-01-01T10:00:00+09:00')

    def test_snippet_only(self):
        self.article_mutation(body_reviewed=False)

    def test_unsafe_link(self):
        self.article_mutation(url='javascript:alert(1)')

    def test_wrong_stock(self):
        self.article_mutation(stock='무관한 종목')

    def test_prior_event_as_driver(self):
        self.article_mutation(relationship='REPORTED_DRIVER', event_date='2026-12-08')


if __name__ == '__main__':
    unittest.main()
