"""Prepare and validate reviewed sector news. Never collect or infer news automatically."""
import argparse
import hashlib
import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

KST = ZoneInfo('Asia/Seoul')


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def map_context(root):
    html = (root / 'index.html').read_text(encoding='utf-8')
    match = re.search(r'const DAILY_SECTOR_STOCKS_(\d{8}) = (\{.*?\n\});', html, re.S)
    if not match:
        raise ValueError('Daily map data not found')
    day = datetime.strptime(match[1], '%Y%m%d').date().isoformat()
    sectors = []
    for value in json.loads(match[2]).values():
        markets = {stock['market'] for stock in value['stocks']}
        if len(markets) != 1:
            raise ValueError('Mixed market sector')
        sectors.append({'market': markets.pop(), 'sector': value['name'],
                        'targets': [stock['name'] for stock in value['stocks']]})
    audit = read(root / 'leader-mapping/validation_latest.json')
    if audit['trade_date'] != day.replace('-', ''):
        raise ValueError('Map/validation date mismatch')
    return day, sectors, audit


def stamp(value):
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError('Timezone required')
    return parsed.astimezone(KST)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate(payload, root):
    day, expected, audit = map_context(root)
    require(payload.get('schema_version') == 1, 'Unsupported schema')
    require(payload.get('trade_date') == day, 'News/map date mismatch')
    require(payload.get('source_sha256') == audit['source_sha256'], 'Source hash mismatch')
    reviewed = stamp(payload['reviewed_at'])
    require(reviewed <= datetime.now(KST) + timedelta(minutes=5), 'Future review time')
    cutoff = stamp(payload['news_cutoff'])
    require(cutoff.date().isoformat() == day and cutoff <= reviewed, 'Invalid news cutoff')
    require(payload.get('lookback_days') == 7, 'Use a seven-day maximum lookback')
    entries = payload.get('sectors', [])
    require(len(entries) == len(expected), 'Every displayed sector needs a review')
    actual = {(v['market'], v['sector']): v for v in entries}
    require(len(actual) == len(entries), 'Duplicate market/sector')
    article_count = 0
    for context in expected:
        key = (context['market'], context['sector'])
        require(key in actual, 'Missing sector review')
        entry = actual[key]
        require(entry['targets'] == context['targets'], 'Representative stocks changed')
        require(entry.get('status') in ('REVIEWED', 'NOT_VERIFIED'), 'Review not completed')
        require(isinstance(entry.get('queries'), list) and len(entry['queries']) >= 2
                and all(isinstance(q, str) and q.strip() for q in entry['queries']), 'Search evidence missing')
        require(isinstance(entry.get('note'), str) and 0 < len(entry['note']) <= 500, 'Review note required')
        articles = entry.get('articles', [])
        require(isinstance(articles, list) and len(articles) <= 3, 'At most three articles per sector')
        require(bool(articles) == (entry['status'] == 'REVIEWED'), 'Review status/article mismatch')
        urls = set()
        for article in articles:
            for field in ('title', 'publisher', 'summary', 'theme', 'stock', 'evidence_summary'):
                require(isinstance(article.get(field), str) and 0 < len(article[field]) <= 500,
                        'Missing or excessive article text: ' + field)
            require(article['stock'] in context['targets'], 'Article stock is not displayed in this sector')
            require(article.get('body_reviewed') is True, 'Search snippet alone is not verified')
            url = urlparse(article['url'])
            require(url.scheme == 'https' and bool(url.hostname) and not url.username and not url.password,
                    'Unsafe article URL')
            require(article['url'] not in urls, 'Duplicate article URL')
            urls.add(article['url'])
            published = stamp(article['published_at'])
            event_day = date.fromisoformat(article['event_date'])
            require(cutoff - timedelta(days=7) <= published <= cutoff, 'Stale or future article')
            require(event_day <= cutoff.date(), 'Future event cannot explain this map')
            require(article['relationship'] in ('REPORTED_DRIVER', 'RELATED_NEWS', 'DISCLOSURE'),
                    'Unknown relationship')
            if article['relationship'] == 'REPORTED_DRIVER':
                require(event_day.isoformat() == day and published.date().isoformat() == day,
                        'Older event is background, not a same-day driver')
            article_count += 1
    return {'status': 'VALIDATED', 'trade_date': day, 'sector_count': len(entries),
            'article_count': article_count, 'unverified_sectors': sum(v['status'] == 'NOT_VERIFIED' for v in entries)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path('.'))
    parser.add_argument('--init', type=Path, help='Create a new review draft; refuses to overwrite')
    parser.add_argument('--review', type=Path)
    parser.add_argument('--publish', action='store_true', help='Write validated news JSON locally (does not deploy)')
    args = parser.parse_args()
    root = args.root.resolve()
    if args.init:
        day, sectors, audit = map_context(root)
        for entry in sectors:
            entry.update(status='PENDING', queries=[], note='', articles=[])
        payload = {'schema_version': 1, 'trade_date': day, 'source_sha256': audit['source_sha256'],
                   'reviewed_at': datetime.now(KST).isoformat(), 'news_cutoff': day + 'T23:59:59+09:00',
                   'lookback_days': 7, 'sectors': sectors}
        with args.init.open('x', encoding='utf-8') as out:
            json.dump(payload, out, ensure_ascii=False, indent=2)
        print('DRAFT_ONLY: complete actual searches and article-body review before validation')
        return
    require(args.review is not None, '--review required')
    payload = read(args.review)
    result = validate(payload, root)
    if args.publish:
        target = root / 'leader-mapping/news_latest.json'
        target.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        result['sha256'] = hashlib.sha256(target.read_bytes()).hexdigest()
        result['validated_at'] = datetime.now(KST).isoformat()
        (target.parent / 'news_validation_latest.json').write_text(
            json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
