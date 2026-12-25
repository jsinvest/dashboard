"""Build chart-only same-contract OHLC from an already collected Kiwoom daily source."""
import argparse
import hashlib
import json
import math
from datetime import datetime
from pathlib import Path


def build(source, edition):
    assert source['validation']['valid'] is True, 'Source not validated'
    assert source['trade_date'] == edition['as_of'].replace('-', ''), 'Source date mismatch'
    assert source['trcode'] == 'opt50030', 'Wrong daily source'
    assert source['contract']['expiry'] == edition['futures_contract'][1:], 'Wrong expiry'
    assert source['contract']['code'] == edition['contract_code'], 'Wrong code'
    assert edition['data_validation']['ready_for_editorial_review'] is True
    regular = edition['session_references']['regular']
    assert regular['is_final'] is True
    bars, seen, omitted = [], set(), []
    for row in source['rows']:
        day = datetime.strptime(row['일자'], '%Y%m%d').strftime('%Y-%m-%d')
        assert day not in seen and day <= edition['as_of'], 'Duplicate or future date'
        seen.add(day)
        volume = int(row['누적거래량'])
        assert volume >= 0
        if volume == 0:
            omitted.append(day)
            continue
        b = {'date': day, 'volume': volume}
        for key, field in [('open','시가'),('high','고가'),('low','저가'),('close','현재가')]:
            value = float(row[field])
            assert math.isfinite(value) and value > 0 and abs(value*20-round(value*20)) < 1e-6
            b[key] = value
        assert b['low'] <= min(b['open'], b['close']) <= max(b['open'], b['close']) <= b['high']
        bars.append(b)
    bars.sort(key=lambda b: b['date'])
    assert len(bars) >= 2 and bars[-1]['date'] == edition['as_of']
    assert all(bars[-1][k] == float(regular[k]) for k in ['open','high','low','close'])
    assert bars[-1]['close'] == float(edition['current_price'])
    return {'schema':'futures-price-history-v1','as_of':edition['as_of'],
            'contract':edition['futures_contract'],'code':edition['contract_code'],
            'source':'키움 opt50030 · 동일 월물 정규장 일봉',
            'source_validated':True,'source_total_rows':len(source['rows']),
            'positive_volume_rows':len(bars),'zero_volume_dates_excluded':omitted,
            'requested_windows':[30,60],'default_window':60,'bars':bars[-60:]}


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--source',type=Path,required=True)
    p.add_argument('--edition',type=Path,required=True)
    p.add_argument('--output-dir',type=Path,required=True)
    p.add_argument('--reading-analysis',type=Path,help='Fresh dated direction/levels; absent means judgement withheld')
    args=p.parse_args()
    raw=args.source.read_bytes()
    result=build(json.loads(raw),json.loads(args.edition.read_text(encoding='utf-8-sig')))
    result['source_sha256']=hashlib.sha256(raw).hexdigest()
    args.output_dir.mkdir(parents=True,exist_ok=True)
    name=f"futures_price_history_{result['contract']}_{result['as_of'].replace('-','')}.json"
    target=args.output_dir/name
    content=json.dumps(result,ensure_ascii=False,indent=2)+'\n'
    if target.exists():
        assert target.read_text(encoding='utf-8')==content, 'Preserve existing different history'
    else:
        target.write_text(content,encoding='utf-8')
    # Every actual history publication also stages the stable reading layout.
    # Missing fresh judgement never falls back to an earlier directional view.
    from build_futures_reading_view import stage
    edition_raw=args.edition.read_bytes()
    analysis=json.loads(args.reading_analysis.read_text(encoding='utf-8-sig')) if args.reading_analysis else None
    reading=stage(json.loads(edition_raw),result,args.output_dir,analysis,hashlib.sha256(edition_raw).hexdigest())
    print(json.dumps({'status':'VERIFIED','file':name,'bars':len(result['bars']),
                      'first':result['bars'][0]['date'],'last':result['bars'][-1]['date'],
                      'reading_manifest':'reading_view_latest.json','reading_html':reading['html']['file'],
                      'reading_data':reading['data']['file'],'reading_status':reading['status']},ensure_ascii=False))
