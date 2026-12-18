"""Build the dashboard's Toss classification view from same-day local evidence only."""
from collections import defaultdict
from datetime import datetime, timedelta
from hashlib import sha256
from pathlib import Path
import argparse
import json
import math
import re
from zoneinfo import ZoneInfo

import leader_mapping_data as base

KST = ZoneInfo('Asia/Seoul')
START = '20261210'
MARKETS = ('KOSPI', 'KOSDAQ')
TAG = '<script type="application/json" id="tossLeaderData">'


def check(ok, why):
    if not ok:
        raise ValueError(why)


def load(path):
    return json.loads(path.read_bytes().decode('utf-8-sig'))


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def same_day(stamp, day):
    t = datetime.fromisoformat(stamp)
    return t.tzinfo is not None and t.astimezone(KST).strftime('%Y%m%d') == day


def validated_tree(folder, day, book, stock, excluded):
    src = folder/'sector_tree'/day/'tree.json'
    tree = load(src)
    tree_hash = digest(src)
    check(tree_hash == src.with_suffix('.sha256').read_text().strip() and
          tree['day'] == day and same_day(tree['received_kst'], day), 'tree date/hash')
    # A later completed run replaces the earlier run for that date. Never accumulate reruns.
    proofs = sorted((folder/'leader_categories'/day).glob('*/validation.json'))
    check(proofs, 'no category validation')
    proof = load(proofs[-1])
    raw = proofs[-1].with_name('categories.json')
    data = load(raw)
    check(proof['status'] == 'OK' and proof['sha256']['categories.json'] == digest(raw)
          and data['trade_date'] == proof['trade_date'] == day and data['country'] == 'KR'
          and data['source'] == 'https://openapi.tossinvest.com'
          and proof['received_kst'] == data['received_kst'] == tree['received_kst']
          and data['catalog'] == tree['catalog'] and data['requests'] == tree['calls']
          and data['stats'] == proof['stats'], 'membership proof')
    book_hash = digest(book)
    check([h for p,h in data['source_sha256'].items() if Path(p).name == book.name] == [book_hash],
          'workbook hash mismatch')
    catalog, members = tree['catalog'], tree['members']
    check(set(catalog) == set(members) and {v['depth'] for v in catalog.values()} == {0,1,2},
          'incomplete hierarchy')
    calls = tree['calls']
    check(len(calls) == len(catalog)+1 and all(c['http']==200 and same_day(c['received_kst'], day)
          and (c['path']=='/api/v1/sectors' or c['query'].get('marketCountry')=='KR') for c in calls)
          and {c['path'] for c in calls} == {'/api/v1/sectors'} | {'/api/v1/sectors/'+s+'/stocks' for s in catalog},
          'incomplete KR responses')
    paths = defaultdict(set)
    for sid, row in catalog.items():
        parent, depth = row['parentSectorId'], row['depth']
        check(row['sectorId']==sid and sid.isdigit() and row['name'].strip() and
              ((depth == 0 and parent is None) or (depth>0 and catalog[parent]['depth']==depth-1
                and set(members[sid]) <= set(members[parent]))), 'invalid parent')
        for code in members[sid]:
            check(re.fullmatch('[0-9A-Z]{6}',code) and members[sid][code].strip(),'invalid symbol')
            paths[code].add(sid)
    items = {r['code']:r for r in data['stocks']}
    check(len(items)==len(data['stocks']) and {r['code'] for r in items.values() if r['state']=='분석'}==set(stock.c5)
          and {r['code'] for r in items.values() if r['state']=='제외'}==set(excluded.c0), 'sample mismatch')
    for r in stock.itertuples(index=False):
        ref = items[r.c5]
        check(ref['market']==r.c6 and ref['name']==r.c4 and ref['original']==r.c1
              and {k for route in ref['sector_paths'] for k in route}==paths[r.c5]
              and all(members[k][r.c5]==r.c4 for k in paths[r.c5]), 'stock mismatch '+r.c5)
    return catalog, paths, dict(tree=tree_hash, workbook=book_hash, mapping=digest(raw))


def branch_leaves(catalog, memberships, sid):
    """Keep only terminal memberships beneath the ranked sector for this stock."""
    parents = {catalog[k]['parentSectorId'] for k in memberships}
    leaves = []
    for leaf in memberships - parents:
        node = leaf
        while node and node != sid:
            node = catalog[node]['parentSectorId']
        if node == sid:
            leaves.append(leaf)
    check(leaves, 'missing leader classification '+sid)
    return sorted(leaves, key=int)


def daily(root, folder, day):
    book = root/'한국/55개섹터_주도주'/f'sector_stock_leaders_{day}.xlsx'
    stamp = datetime.fromtimestamp(book.stat().st_mtime,KST)
    check(stamp.strftime('%Y%m%d')==day, 'workbook date')
    before = digest(book)
    stock = base.pd.read_excel(book,sheet_name=1,dtype={5:str})
    excluded = base.pd.read_excel(book,sheet_name=2,dtype={0:str})
    check(list(stock.columns[4:11])==['종목','코드','시장','주도점수','1일등락%','시장대비RS%p','거래대금(억)']
          and stock.columns[12]=='거래대금배수', 'workbook schema')
    for frame in (stock,excluded):
        frame.columns = [f'c{i}' for i in range(len(frame.columns))]
    check(set(stock.c6)==set(MARKETS) and len(set(stock.c5)|set(excluded.c0))==len(stock)+len(excluded)
          and not stock.iloc[:,:16].isna().any().any()
          and all(math.isfinite(float(x)) for j in (7,8,9,10,12) for x in stock[f'c{j}']), 'workbook sample')
    catalog, paths, proof = validated_tree(folder,day,book,stock,excluded)
    check(before==proof['workbook'],'workbook changed')
    business = base.business_rows(stock)
    matched = business[business.c5.map(lambda c:bool(paths[c]))].copy()
    multi = sum(sum(catalog[s]['depth']==0 for s in paths[c])>1 for c in matched.c5)
    matched['sid'] = matched.c5.map(lambda c:sorted(paths[c],key=int))
    expanded = matched.explode('sid')
    check(not expanded.duplicated(['sid','c5']).any(), 'duplicate sector inclusion')
    # A rank compares sectors of the same depth and market. Keep the published scoring formula.
    expanded['c1'] = expanded.sid
    out, leader_paths = {}, {}
    codes = {(r.c6,r.c4):r.c5 for r in matched.itertuples(index=False)}
    check(len(codes)==len(matched), 'ambiguous leader name')
    for depth in range(3):
        level = expanded[expanded.sid.map(lambda sid:catalog[sid]['depth']==depth)]
        result = base.sector_stats(level)
        for m in MARKETS:
            for stat in result[m]:
                sid = stat['sector']
                code = codes[m,stat['leader']]
                leader_paths.setdefault(sid,{})[m] = branch_leaves(catalog,paths[code],sid)
                out.setdefault(sid,{})[m] = [stat['rank'],stat['leader'],stat['sample']]
                if depth == 0 and stat['rank'] <= 5:
                    top = level[(level.sid==sid)&(level.c6==m)].sort_values(['c7','c10'],ascending=False)
                    check(top.iloc[0].c4==stat['leader'],'leader mismatch')
                    out[sid][m].append(top.c4.head(3).tolist())
    return catalog,dict(clock=stamp.strftime('%H:%M'), total=len(business), matched=len(matched),
                        multi=multi, ranks=out, leaderPaths=leader_paths, hashes=proof)


def build(root, day, calendar):
    check(calendar['status']=='VERIFIED' and calendar['trade_date']==day and calendar['is_regular_trading_day']
          and digest(Path(calendar['raw_path']))==calendar['raw_sha256'], 'calendar')
    folder = root.parent/'restapi/toss_sectors/output'
    holidays = {r['calnd_dd'].replace('-','') for r in load(Path(calendar['raw_path']))['block1']}
    days, missing, categories = {}, [], {}
    start = datetime.strptime(START,'%Y%m%d')
    end = datetime.strptime(day,'%Y%m%d')
    check(start<=end and end.year==start.year==int(calendar['calendar_year']), 'calendar coverage')
    for i in range((end-start).days+1):
        t=start+timedelta(days=i)
        key=t.strftime('%Y%m%d')
        if t.weekday()>=5 or key in holidays:
            continue
        if not (folder/'sector_tree'/key/'tree.json').exists() and key!=day:
            missing.append(key)
            continue
        try:
            cat, sample=daily(root,folder,key)
        except Exception as exc:
            raise ValueError(f'{key} Toss classification: {exc}') from exc
        for sid,item in cat.items():
            entry=[item['name'],item['parentSectorId'],item['depth']]
            check(categories.setdefault(sid,entry)==entry, 'category redefinition '+sid)
        days[key]=sample
    check(day in days, 'current classification missing')
    return dict(date=day,categories=categories,days=days,missing=missing)


def embed(html, data):
    check(html.count(TAG)==1,'classification slot missing')
    start=html.index(TAG)+len(TAG)
    end=html.index('</script>',start)
    previous=json.loads(html[start:end] or '{}')
    check(set(previous.get('days',{}))<=set(data['days']), 'history regression')
    raw=json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')).replace('<',r'\u003c')
    return html[:start]+raw+html[end:]


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--source-root',type=Path,required=True)
    parser.add_argument('--calendar',type=Path,required=True)
    parser.add_argument('--html',type=Path,default=Path('index.html'))
    args=parser.parse_args()
    calendar=load(args.calendar)
    result=build(args.source_root,datetime.now(KST).strftime('%Y%m%d'),calendar)
    original=args.html.read_bytes().decode('utf8')
    updated=embed(original,result)
    check(json.loads(updated.split(TAG)[1].split('</script>')[0])==result,'serialization')
    if updated!=original:
        args.html.write_bytes(updated.encode('utf8'))
    print(result['date'],len(result['categories']),len(result['days']),result['missing'])
