"""Build sector rankings from paired daily ETF reports; include dated ETF holdings; never publish."""
import argparse
import csv
import hashlib
import io
import json
import math
import re
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

from openpyxl import load_workbook


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(test, message):
    if not test:
        raise ValueError(message)


def daily(buf, row):
    w = load_workbook(io.BytesIO(buf), read_only=True, data_only=True)
    try:
        data = list(w['섹터요약'].values)
        sectors = {r[1]: dict(zip(data[0],r)) for r in data[1:]}
        require(len(sectors)==len(data)-1 and sectors and None not in sectors,'sector rows')
        table = list(w['조건충족TOP10'].values)
        require(table[3][:3]==('순위','등급','섹터') and len(table)==14,'TOP10 format')
        top = [(r[2],r[1]) for r in table[4:] if r[2]]
        require(all(r[0]==i and bool(r[2])==(i<=len(top)) for i,r in enumerate(table[4:],1)), 'rank order')
        qualified = row['qualified_sectors'].split(',') if row['qualified_sectors'] else []
        require(int(row['top_n'])==10 and len(qualified)==int(row['qualified_count'])
                and len(qualified)==len(set(qualified)),'counts')
        require([f'{s}({g})' for s,g in top]==qualified[:10],'CSV/XLSX ranks differ')
        expected = {f"{s}({v['주도등급']})" for s,v in sectors.items() if v['주도등급'] in ('A급','B급')}
        require(set(qualified)==expected,'sector summary differs')
        return sectors,top
    finally:
        w.close()


def rank(last, hits):
    visible,below,unknown = [],[],[]
    for name,events in hits.items():
        v=last.get(name,{})
        px,ma=v.get('현재가'),v.get('가격20일선')
        if not all(isinstance(x,(int,float)) and math.isfinite(x) and x>0 for x in (px,ma)):
            unknown.append(name)
            continue
        if px < ma:
            below.append(name)
            continue
        require(v['대표ETF'] and re.fullmatch('[A-Z0-9]{6}',str(v['대표코드'])),'ETF identity')
        visible.append(dict(sector=name,etf=v['대표ETF'],code=str(v['대표코드']),price=px,ma20=ma,
                            count=len(events),a=sum(x[2]=='A급' for x in events),
                            first=sum(x[1]==1 for x in events),events=events))
    key=lambda x:(-x['count'],-x['a'],-x['first'])
    visible.sort(key=lambda x:(*key(x),x['sector']))
    for i,x in enumerate(visible):
        x['rank']=visible[i-1]['rank'] if i and key(visible[i-1])==key(x) else i+1
    return visible,len(below),len(unknown)


def build(root, end, calendars, history=None):
    holidays=set()
    years=set()
    for path in calendars:
        dates=[date.fromisoformat(r['calnd_dd']) for r in json.loads(path.read_text('utf-8-sig'))['block1']]
        require(dates and len({d.year for d in dates})==1 and dates[0].year not in years,'KRX calendar')
        holidays.update(dates)
        years.add(dates[0].year)
    data=(root/'sector_market_strength.csv').read_bytes()
    groups=defaultdict(dict)
    duplicates=0
    for row in csv.DictReader(io.StringIO(data.decode('utf-8-sig'))):
        dt=date.fromisoformat(row['date'])
        if dt>end:
            continue
        require(dt.year in years and dt.weekday()<5 and dt not in holidays,'invalid session '+str(dt))
        q=f'{dt.year}-Q{(dt.month-1)//3+1}'
        duplicates+=int(dt in groups[q])
        groups[q][dt]=row
    require(groups and max(groups[max(groups)])==end,'missing requested date')
    quarters=[]
    for q,records in sorted(groups.items(),reverse=True):
        hits=defaultdict(list)
        hashes={}
        zero=0
        for dt,row in sorted(records.items()):
            buf=(root/f"sector_rs_{dt:%Y%m%d}.xlsx").read_bytes()
            try:
                sectors,top=daily(buf,row)
            except Exception as exc:
                raise ValueError(f'{dt}: {exc}') from exc
            if history is not None:
                history[str(dt)] = (sectors, top, int(row["etf_total"]))
            hashes[str(dt)]=sha(buf)
            zero+=int(not top)
            for i,(sector,grade) in enumerate(top,1):
                hits[sector].append([str(dt),i,grade])
        visible,below,unknown=rank(sectors,hits)
        start=date(dt.year,(dt.month-1)//3*3+1,1)
        missing=[]
        while start<=end and (start.year,(start.month-1)//3)==(dt.year,(dt.month-1)//3):
            if start.weekday()<5 and start not in holidays and start not in records:
                missing.append(str(start))
            start+=timedelta(days=1)
        quarters.append(dict(id=q,as_of=str(dt),days=len(records),missing=missing,zero=zero,
                             snapshot_etfs=int(row['etf_total']),below=below,unknown=unknown,
                             rows=visible,source_hashes=hashes))
    return dict(version=1,as_of=str(end),csv_sha256=sha(data),duplicate_dates_removed=duplicates,
                calendar_hashes=[sha(p.read_bytes()) for p in calendars],quarters=quarters)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root',type=Path,required=True)
    p.add_argument('--as-of',required=True,type=date.fromisoformat)
    p.add_argument('--calendar',type=Path,nargs='+',required=True)
    p.add_argument('--output',type=Path,default=Path('etf-weights/quarters.json'))
    p.add_argument('--etf-data', type=Path, default=Path.home()/'Documents/Codex/2026-10-28/time-etf-x20-2/outputs')
    p.add_argument('--strength', type=Path, help='Parent of 한국 for Toss mapping when replaying a snapshot')
    args=p.parse_args()
    history = {}
    result=build(args.root,args.as_of,args.calendar,history)
    if args.output.exists():
        old=json.loads(args.output.read_text('utf8'))
        require(result['as_of']>=old['as_of'],'stale date')
        dates={d for q in result['quarters'] for d in q['source_hashes']}
        require(all(d in dates for q in old['quarters'] for d in q['source_hashes']),'lost history')
    from etf_leader_periods import enrich
    live = Path('etf-weights/quarters.json')
    seed = args.output if args.output.exists() else live
    previous = json.loads(seed.read_bytes())['periodData']
    latest = json.loads(live.with_name('latest.json').read_bytes())
    result['periodData'] = enrich(result, history, args.calendar, args.strength or args.root.parent,
                                  args.etf_data, latest, previous, rank)
    raw = (json.dumps(result,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n').encode()
    if not args.output.exists() or json.loads(args.output.read_bytes()) != result:
        temp = args.output.with_suffix('.json.tmp')
        with temp.open('xb') as stream:
            stream.write(raw)
        temp.replace(args.output)
    print('ETF periods', result['periodData']['periods'])
    for q in result['quarters']:
        print(q['id'],q['as_of'],q['days'],len(q['rows']),q['below'],q['unknown'],q['missing'])


if __name__=='__main__':
    main()
