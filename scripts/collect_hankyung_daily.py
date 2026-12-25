"""Collect source-labelled target changes. Never send messages or publish Git."""
import argparse
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone, date
from pathlib import Path
from urllib.parse import urlencode, urlparse, parse_qs, urljoin
from urllib.request import Request, urlopen
from bs4 import BeautifulSoup

BASE = 'https://consensus.hankyung.com/analysis/list'
KST = timezone(timedelta(hours=9))

def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), 'utf-8')

def listed_summary(cell):
    """Use only the site's own hover-summary bullets, never invent PDF content."""
    lines = [re.sub(r'\s+', ' ', li.get_text(' ', strip=True)).strip()
             for li in cell.select('.layerPop ul li')]
    lines = list(dict.fromkeys(line for line in lines if line))
    return ' · '.join(lines) if lines else '한경 컨센서스 목록 내용 미제공'

def parse(raw, day, direction, url):
    soup = BeautifulSoup(raw, 'html.parser')
    query = parse_qs(urlparse(url).query)
    end = query.get('edate', [day])[0]
    for name in ('sdate', 'edate'):
        field = soup.select_one(f'input[name="{name}"]')
        if field is None or field.get('value') != (end if name == 'edate' else day):
            raise ValueError('Source date mismatch')
    table = soup.select_one('table')
    headers = ('작성일','적정가격','투자의견','제공출처') if direction == 'business' else ('현재목표', '이전목표', '적정주가')
    if table is None or not all(x in table.get_text() for x in headers):
        raise ValueError('Source schema mismatch')
    pages = [int(parse_qs(urlparse(a['href']).query).get('now_page', ['1'])[0])
             for a in soup.select('.paging a[href]') if not a['href'].startswith('javascript:')]
    current=soup.select_one('.paging span')
    requested=int(query.get('now_page',['1'])[0])
    if current and current.get_text(strip=True)!=str(requested):
        raise ValueError('Source pagination mismatch')
    if not table.select('tbody tr'): raise ValueError('Empty table without explicit no-results row')
    records = []
    for tr in table.select('tbody tr'):
        cells = tr.find_all('td', recursive=False)
        if len(cells) == 1 and '없' in cells[0].get_text():
            continue
        if len(cells) != (9 if direction == 'business' else 6):
            raise ValueError('Unexpected source row')
        values = [c.get_text(' ', strip=True) for c in cells]
        title_link = cells[1].find('a')
        match = re.fullmatch(r'(.+?)\(([0-9A-Z]{6})\)\s*(.+)', title_link.get_text(' ', strip=True) if title_link else '')
        if not match or not day <= values[0] <= end or not values[5 if direction == 'business' else 3]:
            raise ValueError('Incomplete report identity')
        date.fromisoformat(values[0])
        if direction == 'business':
            value = values[2].replace(',', '')
            if value not in ('', '-', 'N/A', '0') and not value.isdigit():
                raise ValueError('Unknown target price format: '+value)
            price = int(value) if value.isdigit() and int(value)>0 else None
            records.append(dict(date=values[0], name=match[1], code=match[2], title=match[3],
                broker=values[5], author=values[4], price=price, previous_price=None,
                status='기업 리포트', source=url, report_url=urljoin(BASE,title_link['href']),
                opinion=values[3], summary=listed_summary(cells[1]),
                comparison_verified=False, validation_issue='' if match[2].isdigit() else '영문 포함 종목코드: 기존 6자리 숫자 스키마에서 보류'))
            continue
        prices = [int(v.replace(',', '')) if re.fullmatch(r'[0-9,]+', v) else 0 for v in values[4:6]]
        issue = '목표가 결측·0원 또는 방향 불일치: 확인 보류' if min(prices) <= 0 or (prices[0] > prices[1]) != (direction == 'up') or prices[0] == prices[1] else ''
        if not match[2].isdigit(): issue='영문 포함 종목코드: 기존 6자리 숫자 스키마에서 보류'
        records.append(dict(date=day, name=match[1], code=match[2], title=match[3],
                            broker=values[3], author=values[2], price=prices[0], previous_price=prices[1],
                            status='목표주가 상향' if direction == 'up' else '목표주가 하향', source=url,
                            summary=listed_summary(cells[1]),
                            comparison_verified=False, validation_issue=issue))
    return records, max(pages, default=1)

def verify_coverage(sources, days, business_range):
    """Require every requested category/date/page, not merely a successful HTTP response."""
    expected={('business',*business_range)}
    expected.update((skin,day,day) for day in days for skin in ('stock_good','stock_bad'))
    found={}
    for s in sources:
        q=parse_qs(urlparse(s['url']).query)
        group=(q['skinType'][0],q['sdate'][0],q['edate'][0])
        page=int(q['now_page'][0]); raw=Path(s['path']).read_bytes()
        if hashlib.sha256(raw).hexdigest()!=s['sha256']: raise ValueError('Source hash mismatch')
        direction={'business':'business','stock_good':'up','stock_bad':'down'}[group[0]]
        rows,last=parse(raw,group[1],direction,s['url'])
        if len(rows)!=s['count']: raise ValueError('Source count mismatch')
        pages=found.setdefault(group,{})
        if page in pages: raise ValueError('Duplicate source page')
        pages[page]=last
    if set(found)!=expected: raise ValueError('Missing source category/date coverage')
    for pages in found.values():
        last=max(pages.values())
        if set(pages)!=set(range(1,last+1)) or len(set(pages.values()))!=1:
            raise ValueError('Incomplete or changing source pagination')

def collect(root, start, end, archive, business_start=None):
    now = datetime.now(KST)
    run = archive / now.strftime('%Y%m%d_%H%M%S_%f')
    run.mkdir(parents=True)
    sources, days = [], {}
    target = root / 'daily-reports/latest.json'
    before = target.read_bytes()
    data = json.loads(before)
    if data.get('latest_date', '') > end.isoformat():
        raise ValueError('Refusing to replace newer published observations')
    try:
        day = start
        while day <= end:
            rows, seen, duplicates = [], set(), 0
            for direction, skin in [('up', 'stock_good'), ('down', 'stock_bad')]:
                page, last = 1, 1
                while page <= last:
                    if page > 100:
                        raise ValueError('Page limit')
                    url = BASE + '?' + urlencode(dict(skinType=skin, sdate=day.isoformat(), edate=day.isoformat(), pagenum=80, now_page=page))
                    with urlopen(Request(url, headers={'User-Agent':'Mozilla/5.0'}), timeout=30) as response:
                        raw = response.read()
                    path = run / f'{day}_{direction}_{page}.html'
                    path.write_bytes(raw)
                    items, last = parse(raw, day.isoformat(), direction, url)
                    assert parse(path.read_bytes(), day.isoformat(), direction, url)[0] == items
                    sources.append(dict(url=url, path=str(path.resolve()), sha256=hashlib.sha256(raw).hexdigest(), count=len(items)))
                    for row in items:
                        key = tuple(row[k] for k in ('date','code','name','price','title','broker'))
                        if key in seen:
                            duplicates += 1
                        else:
                            seen.add(key); rows.append(row)
                    page += 1
            valid=[r for r in rows if not r['validation_issue']]
            days[day.isoformat()] = dict(source_count=len(rows)+duplicates, duplicate_count=duplicates,
                up=sum(r['status']=='목표주가 상향' for r in valid), down=sum(r['status']=='목표주가 하향' for r in valid),
                reports=valid, held_reports=[r for r in rows if r['validation_issue']], source_name='한경 컨센서스', source_scope='한경 상향·하향 목록 수집분', seibro_status='조회 검증 미완료')
            day += timedelta(days=1)
        # General company reports are an independent mandatory source, even when
        # there are no upgrades/downgrades. Fetch a range to backfill efficiently.
        coverage=json.loads((root/'report_data.json').read_text('utf-8')).get('meta',{}).get('general_report_coverage',{})
        business_start = business_start or min(start,date.fromisoformat(coverage['range'][1]) if coverage.get('range') else date(2026,8,22))
        page, last = 1, 1
        business_rows = []
        while page <= last:
            if page > 1000: raise ValueError('Business page limit')
            url = BASE+'?'+urlencode(dict(skinType='business',sdate=business_start.isoformat(),edate=end.isoformat(),pagenum=80,now_page=page))
            with urlopen(Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=30) as response:
                raw=response.read()
            path=run/f'business_{page}.html';path.write_bytes(raw)
            items,last=parse(raw,business_start.isoformat(),'business',url)
            sources.append(dict(url=url,path=str(path.resolve()),sha256=hashlib.sha256(raw).hexdigest(),count=len(items)))
            business_rows.extend(items);page+=1
        write(run/'business_rows.json',business_rows)
        verify_coverage(sources,days,[business_start.isoformat(),end.isoformat()])
        write(run/'before.json', data)
        old_days = data['days'].copy()
        data['days'].update(days)
        assert all(data['days'][k] == v for k,v in old_days.items() if k not in days)
        data.update(collected_at=now.isoformat(), latest_date=max(data['days']), source=BASE,
                    classification='한경 컨센서스 상향·하향 목록 기준 · 전체 증권사 전수 아님 · SEIBro 대조 미완료')
        write(run/'proposed.json', data)
        if target.read_bytes() != before:
            raise ValueError('Concurrent daily data change; rebuild against latest data')
        pending = target.with_suffix('.pending.json')
        write(pending, data)
        pending.replace(target)
        result = dict(status='PASS', collected_at=now.isoformat(), sources=sources,
                      business_range=[business_start.isoformat(),end.isoformat()], business_count=len(business_rows),
                      days={k:{a:v[a] for a in ('up','down','source_count')} for k,v in days.items()},
                      preserved_other_dates=True, output_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                      source_run=str(run.resolve()), cross_source_validation='NOT_VERIFIED', messages_sent=0)
        write(run/'validation.json', result)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as exc:
        write(run/'validation.json', dict(status='FAILED', error=str(exc), sources=sources))
        raise

if __name__ == '__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    ap.add_argument('--archive', type=Path, required=True)
    ap.add_argument('--start', type=date.fromisoformat)
    ap.add_argument('--end', type=date.fromisoformat)
    ap.add_argument('--business-start', type=date.fromisoformat, help='Backfill general company reports independently of signal dates')
    args=ap.parse_args(); today=datetime.now(KST).date()
    end=args.end or today
    previous=json.loads((args.root/'daily-reports/latest.json').read_text('utf-8'))['latest_date']
    start=args.start or max(date(2026,11,4),min(end-timedelta(days=4),date.fromisoformat(previous)))
    if not start <= end <= today: ap.error('Invalid/future date range')
    if args.business_start and args.business_start>end: ap.error('Invalid business range')
    collect(args.root.resolve(), start, end, args.archive.resolve(), args.business_start)
