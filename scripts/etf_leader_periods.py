"""Monthly and quarterly ETF leader panels. Keep the publication atomic with quarters.json."""
from collections import defaultdict, Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta, datetime
from hashlib import sha256
from pathlib import Path
import json
import math
import re
import sys
import time

import leader_toss as toss

load = toss.load
digest = toss.digest


def require(ok, message):
    if not ok:
        raise ValueError(message)


def keys(day):
    return day[:7], day[:4]+'-Q'+str((int(day[5:7])-1)//3+1)


def periods(q, daily, calendar, rank):
    selected, months, windows, union, sessions = [], [], {}, {}, {}
    previous = None
    first = date.fromisoformat(min(daily))
    day = date(first.year, (first.month-1)//3*3+1, 1)
    end = date.fromisoformat(q['as_of'])
    hashes = {d:h for qr in q['quarters'] for d,h in qr['source_hashes'].items()}
    missing = {d for qr in q['quarters'] for d in qr['missing']}
    while day <= end or str(day) in calendar:
        d = str(day)
        day += timedelta(days=1)
        if date.fromisoformat(d).weekday() >= 5:
            continue
        if d in calendar:
            sessions[d] = dict(status='holiday',name=calendar[d])
            continue
        if d not in daily:
            require(d in missing, 'unknown session '+d)
            sessions[d] = dict(status='missing')
        else:
            sectors, top, _ = daily[d]
            active = []
            for i,(name,g) in enumerate(top,1):
                code = str(sectors[name]['대표코드'])
                require(re.fullmatch('[0-9A-Z]{6}', code), 'ETF code '+d)
                active.append([d,name,code,i,g,sectors[name]['대표ETF']])
            selected.extend(active)
            outside = [s for s,v in sectors.items() if v['주도등급'] in ('A급','B급') and s not in {z[1] for z in active}]
            raw = dict(date=d,source_sha256=hashes[d],top=active,outside=outside,universe=sorted(sectors))
            sessions[d] = dict(status='ok',previous=previous,outside=outside,universe=sorted(sectors),
                               raw=sha256(json.dumps(raw,ensure_ascii=False).encode()).hexdigest())
        previous = d
    selected.sort(key=lambda x: -(int(x[0][:4])*4+(int(x[0][5:7])-1)//3))
    require(len(selected)==len({(x[0],x[2]) for x in selected}), 'duplicate ETF selection')
    for key in sorted({k for d in daily for k in keys(d)},reverse=True):
        dates = sorted(d for d in daily if key in keys(d))
        hits = defaultdict(list)
        for x in selected:
            if key in keys(x[0]):
                hits[x[1]].append(x)
        last, _, count = daily[dates[-1]]
        rows, below, unknown = rank(last,{s:[[x[0],x[3],x[4]] for x in xs] for s,xs in hits.items()})
        part = dict(id=key,days=len(dates),as_of=dates[-1],rows=rows,below=below,unknown=unknown,
                    zero=sum(not daily[d][1] for d in dates),snapshot_etfs=count)
        if 'Q' in key:
            qr = next(x for x in q['quarters'] if x['id']==key)
            require(all(qr[k]==v for k,v in part.items()), 'quarter mismatch '+key)
        else:
            part['missing'] = sorted(d for d in missing if d.startswith(key))
            months.append(part)
        def metric(s):
            return (-len(hits[s]),-sum(x[4]=='A급' for x in hits[s]),-sum(x[3]==1 for x in hits[s]))
        order = sorted(hits,key=lambda s:(*metric(s),s))
        ranks = {x['sector']:x['rank'] for x in rows}
        union[key] = []
        for i,s in enumerate(order):
            if not i or metric(order[i-1])!=metric(s):
                position = i+1
            union[key].append(dict(name=s,unionRank=position,rank=ranks.get(s),count=len(hits[s]),latest=hits[s][-1]))
        windows[key] = dict(start=dates[0],end=dates[-1],allHits=sum(map(len,hits.values())))
    return dict(version=1,sessions=sessions,union=union,as_of=q['as_of'],csv=q['csv_sha256'],
                quarterHashes={x['id']:x['source_hashes'] for x in q['quarters']},
                months=months,periods=windows,selected=selected)


def weekly_sources(work, latest, old, end):
    # Only signed-off archive versions and the published weekly file, never a pending rerun.
    approved = dict(old['weeklySources'])
    require(approved and max(approved)<=end, 'weekly history mismatch')
    reports = {}
    for f in (work/'etf_weekly_comparison/runs').glob('*/report.json'):
        h = digest(f)
        if h not in approved.values() and not (max(approved)<latest['end_date']<=end):
            continue
        r = load(f)
        d = r['end_date']
        if approved.get(d)!=h and not (r==latest and d>max(approved)):
            continue
        validation = load(f.with_name('validation.json'))
        require(validation['report_sha256']==h and validation['errors']==r['errors'], 'weekly checksum '+d)
        if d not in approved:
            sc=r.get('scope')
            expected=20
            if sc:
                active, rep=sc['active_codes'],sc['representative_codes']
                added=[c for c in rep if c not in set(active)]
                overlaps=[c for c in rep if c in set(active)]
                expected=len(active)+len(added)
                require(sc['version']==1 and sc['priority']=='ACTIVE_FIRST_BY_CODE' and len(set(active))==len(active)==20 and len(set(rep))==len(rep)==sc["representative_count"] and sc['active_count']==20 and sc['representative_count'] in (31,32) and sc['added_count']==len(added) and sc['overlap_count']==len(overlaps) and sc['added_codes']==added and sc['overlap_codes']==overlaps and sc['expected_count']==expected and validation['scope']==sc and [f['code'] for f in r['funds']]==active+added and all(f.get('scope_group')=='REPRESENTATIVE' for f in r['funds'][20:]), 'weekly scope mismatch '+d)
            require(validation['compared_funds']==expected and validation['expected_funds']==expected and len(r['funds'])==expected and not r['errors'] and r['status']=='COMPARED','weekly validation '+d)
            require(r['start_date']==max(approved), 'review missing weekly interval before advancing')
            approved[d] = h
        reports[d] = (f,r,validation['compared_funds'])
    require(set(approved)==set(reports) and not (max(approved)<latest['end_date']<=end), 'missing approved weekly archive')
    events, intervals = [], []
    for d,(_,r,count) in sorted(reports.items()):
        events.extend(dict(start=r['start_date'],end=d,**e) for e in r['events'])
        intervals.append([r['start_date'],d,count])
    require(len(events)==len({(e['end'],e['etf_code'],e['stock_code']) for e in events}), 'duplicate weekly event')
    return approved, events, intervals, reports[max(reports)][0].parent/'raw/universe.json'


def mapping(root, day):
    folder = root.parent/'restapi/toss_sectors/output'
    cat, sample = toss.daily(root,folder,day)
    tree = load(folder/'sector_tree'/day/'tree.json')
    paths = defaultdict(set)
    def path(s):
        a = cat[s]
        return (path(a['parentSectorId'])+' / ' if a['depth'] else '')+a['name']
    for k,items in tree['members'].items():
        for c in items:
            paths[c].add(k)
    return {c:[[path(k) for k in sorted(ks,key=int) if cat[k]['depth']==z] for z in range(3)] for c,ks in paths.items()}


def summarize(events, intervals, maps, fixed):
    def classify(c,level=0,day=fixed):
        paths = maps[day].get(c,[[],[],[]])[level]
        return paths or ['미매핑' if level==0 else '해당 단계 없음']
    def group(es,level,mode):
        buckets=defaultdict(list)
        for e in es:
            date=e['end'].replace('-','') if mode=='same' else fixed
            if date not in maps:continue
            for cat in classify(e['stock_code'],level,date):buckets[cat].append(e)
        return buckets
    def top(items,k=2):
        return ' · '.join(n+(' ×'+str(i) if i>1 else '') for n,i in sorted(Counter(items).items(),key=lambda x:(-x[1],x[0]))[:k])
    def stats(cat,es):
        a,b,x,y=[[e for e in es if e['event']==k] for k in ['NEW','EXIT','UP','DOWN']]
        def distinct(ls):return len({e['stock_code'] for e in ls})
        def delta(ls):return round(math.fsum(e['delta_pp'] for e in ls),6)
        def examples(ls):return top(e['stock_name'] for e in ls)
        def recurring(ls):return top(e['etf_name'] for e in ls if e['etf_name'] in repeated)
        repeated={e['etf_name'] for e in a if len({z['end'] for z in a if z['etf_code']==e['etf_code']})>=2}
        return [cat,len(a),distinct(a),len(b),distinct(b),len(a)-len(b),len(x),len(y),delta(x),delta(y),delta(a),delta(b),delta(es),sum(e['delta_pp']>=.10 for e in x),sum(e['delta_pp']<=-.10 for e in y),examples(a),examples(b),examples(x),recurring(a),examples(y),sum(e['quantity_delta']>0 for e in x)]
    def types(es):
        return [stats(k,v) for k,v in sorted(es.items(),key=lambda i:i[0])]
    agg={}
    for k in sorted({p for e in intervals for p in keys(e[1])}):
        sub=[e for e in events if k in keys(e['end'])]
        valid=[x for x in intervals if k in keys(x[1])]
        agg[k]={}
        for mode in ('fixed','same'):
            data=[e for e in sub if mode=='fixed' or e['end'].replace('-','') in maps]
            windows=[x for x in valid if mode=='fixed' or x[1].replace('-','') in maps]
            if not windows:continue
            bins=[types(group(data,i,mode)) for i in range(3)]
            multi=[e for e in data if len(classify(e['stock_code'],0,e['end'].replace('-','') if mode=='same' else fixed))>1]
            total=stats('전체',data)
            agg[k][mode]=dict(bins=bins,total=total,multi=stats('복수 소속',multi),intervals=windows,unmapped=len({e['stock_code'] for e in data if classify(e['stock_code'],0,e['end'].replace('-','') if mode=='same' else fixed)==['미매핑']}),multiCodes=len({e['stock_code'] for e in multi}),unique=len({e['stock_code'] for e in data}))
    return agg, classify

def holdings(work, universe, data, old):
    sys.path.insert(0,str(work))
    import etf_weekly_compare as compare
    import requests
    require(digest(universe)==load(universe.with_suffix('.meta.json'))['sha256'], 'ETF universe hash')
    catalog = load(universe)
    lookup = {x['shortCode']:x for x in catalog['content']}
    require(len(lookup)==len(catalog['content'])==catalog['totalElements'], 'ETF universe')
    targets = set()
    for d,s,c,*_ in data['selected']:
        targets.add((d,c))
        for k in keys(d):
            w = data['periods'][k]
            targets.update([(w['start'],c),(w['end'],c)])
    if any(c not in lookup for _,c in targets):
        url = compare.BASE+'/api/public/product/etf/search/list?targetMarket=KR&size=2000'
        response = requests.get(url,timeout=25)
        response.raise_for_status()
        live = response.json()
        extra = {x['shortCode']:x for x in live['content']}
        require(len(extra)==len(live['content'])==live['totalElements'], 'new ETF universe')
        lookup = {**extra,**lookup}
    archive = work/'etf_period_20261228/evidence'
    cache = work/'etf_leader_evidence'
    cache.mkdir(exist_ok=True)

    def read(target):
        d,c = target
        fund = lookup[c]
        if fund['etfTypeNm'].startswith('해외') or c=='483320' or fund['setDate']>d.replace('-',''):
            return None
        url = compare.BASE+'/api/public/product/view/etfpdf?'+compare.urlencode(
            dict(itemId=fund['itemId'],fundCd=fund['fundCd'],etfPdfYmd=d.replace('-','')))
        name = d+'_'+c+'.json'
        f = archive/name if (archive/name).exists() else cache/name
        new = not f.exists()
        if new:
            for attempt in range(3):
                try:
                    time.sleep(0.25+attempt)
                    res = requests.get(url,headers={'User-Agent':'Mozilla/5.0','Referer':compare.BASE+'/'},timeout=18)
                    res.raise_for_status()
                    raw = res.content
                    require(json.loads(raw), 'empty response '+name)
                    break
                except (requests.RequestException,ValueError):
                    if attempt==2:
                        raise
            obj = dict(url=url,sha=sha256(raw).hexdigest(),raw=raw.decode(),time=datetime.now().astimezone().isoformat())
        else:
            obj = load(f)
        require(obj['url']==url and sha256(obj['raw'].encode()).hexdigest()==obj['sha'], 'ETF evidence '+name)
        rows = compare.normalize(json.loads(obj['raw']),fund['itemId'],set(lookup))
        stocks = {}
        for isin,z in rows.items():
            sc = z['code']
            if isin=='KR8840280000' and sc==isin:
                sc = '950260'
            if (not z['is_stock'] and sc!='950260') or z['quantity_per_cu']<=0:
                continue
            require(re.fullmatch('[0-9A-Z]{6}',sc) and sc not in stocks and z['weight']>=0,'stock '+name)
            stocks[sc] = (z['name'],round(z['weight'],10))
        if new:
            with f.open('x',encoding='utf8') as stream:
                json.dump(obj,stream,ensure_ascii=False)
        return stocks

    names, weights, funds = {}, {}, {}
    with ThreadPoolExecutor(3) as pool:
        ordered = sorted(targets)
        for (d,c),stocks in zip(ordered,pool.map(read,ordered)):
            if stocks:
                funds[c] = lookup[c]['fundName']
                weights[d+'/'+c] = {sc:x[1] for sc,x in stocks.items()}
                names.update({sc:x[0] for sc,x in stocks.items()})
    needed = defaultdict(set)
    for d,s,c,*_ in data['selected']:
        needed[c].update(weights.get(d+'/'+c,{}))
    for k,w in data['periods'].items():
        w['covered'] = sum(d+'/'+c in weights for d,s,c,*_ in data['selected'] if k in keys(d))
    data['weights'] = {dc:{sc:y for sc,y in stocks.items() if sc in needed[dc.split('/')[1]]} for dc,stocks in weights.items()}
    data['funds'] = funds
    prior = {d+'/'+c for d,s,c,*_ in old['selected']}
    for dc,prev in old['weights'].items():
        if dc in prior:
            require(data['weights'].get(dc)==prev,'review historical constituents '+dc)
    return names


def enrich(q, daily, calendars, root, work, latest, old, rank):
    calendar = {x['calnd_dd']:x['holdy_nm'] for f in calendars for x in load(f)['block1']}
    data = periods(q,daily,calendar,rank)
    history = {x[0] for x in old['selected']}
    require([x for x in data['selected'] if x[0] in history]==old['selected'],'review revised selection history')
    sources, events, intervals, universe = weekly_sources(work,latest,old,q['as_of'])
    fixed = q['as_of'].replace('-','')
    folder = root.parent/'restapi/toss_sectors/output/sector_tree'
    maps = {day:mapping(root,day) for day in sorted({fixed}|{d.replace('-','') for _,d,_ in intervals})
            if (folder/day/'tree.json').exists()}
    require(fixed in maps, 'missing verified Toss classification '+fixed)
    weekly, classify = summarize(events,intervals,maps,fixed)
    names = holdings(work,universe,data,old)
    data.update(weekly=weekly,weeklySources=sources,mapDate=q['as_of'],
                stocks={c:[n,classify(c)] for c,n in names.items()})
    return data
