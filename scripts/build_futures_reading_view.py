"""Dated futures reading view. No collection, market judgement, orders or delivery."""
import argparse,copy,hashlib,json,math,re,statistics
from datetime import date,datetime
from decimal import Decimal,ROUND_HALF_UP
from pathlib import Path

SCHEMA='futures-reading-analysis-v1'
def digest(raw):return hashlib.sha256(raw).hexdigest()
def check_day(value):return date.fromisoformat(value)
def safe_text(value):
    text=json.dumps(value,ensure_ascii=False)
    if re.search(r'(?i)((?<![a-z])[A-Z]:[\\/]|file://|users[/\\]|authorization.{0,8}bearer|telegram\.org/bot|api[_-]?key\s*[=:])',text):
        raise ValueError('Private path or credential-like text in public reading view')

def neutral(edition):
    return {'schema':SCHEMA,'as_of':edition['as_of'],'contract':edition['futures_contract'],
      'code':edition['contract_code'],'source_generated_at':edition['generated_at'],
      'period':{'kind':'daily','start':None,'end':None,'label':'다음 거래일 · 판단 보류'},
      'direction':{'priority':'withhold','label':'판단 보류','summary':'새 기준일의 방향 판단 자료가 충분하지 않습니다. 이전 전망과 가격선을 이어 쓰지 않습니다.'},
      'headline':'새 자료 확인 후, 방향을 다시 판단합니다','lead':'현재 검증된 같은 월물 일봉만 표시합니다. 상세 원자료는 아래에서 확인할 수 있습니다.',
      'conditions':[],'levels':[],'schedule':[],'flow_cards':[],'external':[],
      'quality':{'limitations':['새 분석 표지가 없어 방향·지지저항·위클리 판단을 보류했습니다.'],'sources':[]}}

def prepare(edition,history,analysis=None):
    assert history['schema']=='futures-price-history-v1' and history['source_validated']
    assert edition['as_of']==history['as_of'] and edition['futures_contract']==history['contract'] and edition['contract_code']==history['code'],'Price history basis mismatch'
    assert edition['data_validation']['ready_for_editorial_review'] is True
    bars=history['bars'];assert 2<=len(bars)<=60
    seen=set();previous=''
    for b in bars:
        check_day(b['date']);assert previous<b['date']<=edition['as_of'] and b['date'] not in seen
        previous=b['date'];seen.add(b['date'])
        assert all(isinstance(b[k],(int,float)) and math.isfinite(b[k]) and b[k]>0 for k in ['open','high','low','close'])
        assert b['low']<=min(b['open'],b['close'])<=max(b['open'],b['close'])<=b['high'] and b['volume']>0
    assert bars[-1]['date']==edition['as_of'] and bars[-1]['close']==float(edition['current_price'])
    a=copy.deepcopy(analysis) if analysis is not None else neutral(edition)
    assert a['schema']==SCHEMA
    for key,target in [('as_of','as_of'),('contract','futures_contract'),('code','contract_code'),('source_generated_at','generated_at')]:
        assert a[key]==edition[target],f'Stale analysis: {key}'
    assert a['direction']['priority'] in ['lower_test','upper_test','balanced','withhold']
    assert a['direction']['label'] and a['direction']['summary']
    period=a['period'];assert period['kind'] in ['daily','weekly']
    if period.get('start'):
        assert check_day(period['start'])>check_day(a['as_of']) and check_day(period['end'])>=check_day(period['start'])
    else:assert a['direction']['priority']=='withhold'
    by={b['date']:b for b in bars};ids=set()
    for level in a.get('levels',[]):
        assert level['id'] not in ids;ids.add(level['id'])
        assert level['side'] in ['support','resistance'] and level['role'] in ['primary','candidate','reference']
        assert math.isfinite(level['price']) and level['price']>0 and abs(level['price']*20-round(level['price']*20))<1e-6
        anchors=level['anchors'];assert anchors,'Price line without raw anchors'
        for anchor in anchors:
            assert anchor['date'] in by and anchor['field'] in ['open','high','low','close']
            assert by[anchor['date']][anchor['field']]==anchor['value'],'Unverified line anchor'
        expected=statistics.median(x['value'] for x in anchors) if level.get('method')=='median' else anchors[0]['value']
        assert abs(expected-level['price'])<1e-6,'Line price does not match stated derivation'
    night=a.get('night')
    if night:
        assert night['contract']==a['contract'] and night['code']==a['code'] and night['reference_date']==a['as_of']
        assert night['reference']==float(edition['current_price']) and night['price']>0
        assert night['status'] in ['VERIFIED_COMPLETED_SESSION','LAST_VERIFIED_SNAPSHOT']
        stamp=datetime.fromisoformat(night['timestamp']);assert stamp.tzinfo is not None and stamp.date()>=check_day(a['as_of'])
    for event in a.get('schedule',[]):check_day(event['date'])
    for expiry in a.get('options',{}).get('expiries',[]):
        check_day(expiry['date']);assert check_day(expiry['date'])>check_day(a['as_of'])
        assert expiry['underlying']=='KOSPI200_CASH' and expiry.get('received_at')
        strikes=set()
        for row in expiry['rows']:
            assert row['strike']>0 and row['strike'] not in strikes;strikes.add(row['strike'])
            for cp in ['call','put']:
                r=row[cp];assert r['status'] in ['RETURNED_UNVERIFIED','VERIFIED_DATED','EXCLUDED_CONFLICT','MISSING']
                if r['status']=='MISSING':assert r.get('oi') is None;continue
                assert isinstance(r['oi'],int) and r['oi']>=0
                if r.get('delta') is not None:assert isinstance(r['delta'],int)
                if r.get('daily_volume') is not None and abs(r.get('delta') or 0)>r['daily_volume']:
                    r['status']='EXCLUDED_CONFLICT';r['reason']='OI 증감과 일별 거래량 집계 충돌 · 판단 제외'
                r['usable_for_direction']=False # OI alone never identifies a directional inventory.
    ranges=[Decimal(str(b['high']))-Decimal(str(b['low'])) for b in bars[-10:]]
    avg=sum(ranges)/len(ranges)
    a['chart']={'schema':history['schema'],'as_of':history['as_of'],'contract':history['contract'],'code':history['code'],
        'source':history['source'],'bars':bars,'default_window':60,'windows':[30,60],
        'range_latest':str(ranges[-1]),'range_mean':str(avg),'range_count':len(ranges),
        'range_mean_display':str(avg.quantize(Decimal('.01'),rounding=ROUND_HALF_UP))}
    a['regular']={'date':edition['as_of'],'price':float(edition['current_price']),'time':'정규장 종가'}
    safe_text(a);return a

def verify_files(manifest,edition,output_dir):
    p=Path(output_dir)
    assert manifest['schema']=='futures-reading-manifest-v1'
    assert manifest['as_of']==edition['as_of'] and manifest['contract']==edition['futures_contract'] and manifest['code']==edition['contract_code']
    assert manifest['source_generated_at']==edition['generated_at']
    for key in ['html','data']:
        name=manifest[key]['file'];assert re.fullmatch(r'[a-zA-Z0-9_.-]+',name)
        raw=(p/name).read_bytes();assert digest(raw)==manifest[key]['sha256'];safe_text(raw.decode('utf-8'))
    doc=json.loads((p/manifest['data']['file']).read_text(encoding='utf-8'))
    assert doc['as_of']==edition['as_of'] and doc['code']==edition['contract_code']
    return True

def stage(edition,history,output_dir,analysis=None,edition_sha256=None):
    a=prepare(edition,history,analysis);p=Path(output_dir);p.mkdir(parents=True,exist_ok=True)
    template=Path(__file__).with_name('futures-reading-template.html').read_text(encoding='utf-8')
    payload=json.dumps(a,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')
    content=template.replace('__READING_DATA__',payload)
    assert content!=template and '__READING_DATA__' not in content
    raw=content.encode('utf-8');tag=digest(raw)[:12]
    stem=f"futures_reading_{a['contract']}_{a['as_of'].replace('-','')}_{(a['period'].get('start') or a['as_of']).replace('-','')}_{tag}"
    data=(json.dumps(a,ensure_ascii=False,indent=2)+'\n').encode('utf-8')
    for name,value in [(stem+'.html',raw),(stem+'.json',data)]:
        target=p/name
        if target.exists():assert target.read_bytes()==value,'Preserve dated reading output'
        else:target.write_bytes(value)
    manifest={'schema':'futures-reading-manifest-v1','as_of':a['as_of'],'contract':a['contract'],'code':a['code'],
      'source_generated_at':a['source_generated_at'],'source_edition_sha256':edition_sha256,
      'status':'JUDGEMENT_WITHHELD' if a['direction']['priority']=='withhold' else 'READY_WITH_LIMITATIONS',
      'period':a['period'],'html':{'file':stem+'.html','sha256':digest(raw)},'data':{'file':stem+'.json','sha256':digest(data)}}
    verify_files(manifest,edition,p)
    temp=p/'reading_view_latest.json.tmp';temp.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8');temp.replace(p/'reading_view_latest.json')
    return manifest

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--edition',type=Path,required=True);ap.add_argument('--history',type=Path,required=True);ap.add_argument('--analysis',type=Path);ap.add_argument('--output-dir',type=Path,required=True);ap.add_argument('--check',action='store_true');args=ap.parse_args()
    eraw=args.edition.read_bytes();edition=json.loads(eraw)
    if args.check:
        verify_files(json.loads((args.output_dir/'reading_view_latest.json').read_text(encoding='utf-8')),edition,args.output_dir);print('VERIFIED_READING_VIEW')
    else:
        m=stage(edition,json.loads(args.history.read_text(encoding='utf-8')),args.output_dir,json.loads(args.analysis.read_text(encoding='utf-8')) if args.analysis else None,digest(eraw));print(json.dumps(m,ensure_ascii=False))
