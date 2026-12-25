"""Quote-only, all-or-nothing KRX ETF close collector. No orders/accounts/messages."""
from pathlib import Path
from datetime import datetime,date,timedelta,timezone
import argparse,contextlib,hashlib,io,json,os,re,shutil,subprocess,sys,time

KST=timezone(timedelta(hours=9));ROOT=Path(__file__).resolve().parents[1]
ALLOWED={('ka10081','/api/dostk/chart'),('ka10080','/api/dostk/chart'),('ka10001','/api/dostk/stkinfo')}
def digest(data):return hashlib.sha256(data).hexdigest()
def encode(obj):return json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode('utf-8')
def atomic(path,raw):
 path.parent.mkdir(parents=True,exist_ok=True);temp=path.with_name(path.name+'.'+str(os.getpid())+'.tmp');temp.write_bytes(raw);os.replace(temp,path)
@contextlib.contextmanager
def exclusive(path):
 path.parent.mkdir(parents=True,exist_ok=True);handle=path.open('a+b');handle.seek(0,2)
 if handle.tell()==0:handle.write(b'0');handle.flush()
 handle.seek(0)
 try:
  if os.name=='nt':
   import msvcrt
   msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
  else:
   import fcntl
   fcntl.flock(handle.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
 except OSError:
  handle.close();raise BlockingIOError('Existing ETF task holds the lock') from None
 try:yield
 finally:
  handle.seek(0)
  if os.name=='nt':msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)
  else:fcntl.flock(handle.fileno(),fcntl.LOCK_UN)
  handle.close()
def number(value,price=False):
 text=str(value).strip().replace(',','');assert re.fullmatch(r'[+-]?\d+',text),'Missing/non-integer number';n=int(text)
 if price:return abs(n)
 assert n>=0,'Negative volume';return n
def day(value):return datetime.strptime(value,'%Y%m%d').date()
def read_catalog(path):
 obj=json.loads(path.read_text(encoding='utf-8'));items=obj['items'];codes=[x['code'] for x in items]
 assert obj['schema_version']==1 and len(items)==9 and len(set(codes))==9 and all(re.fullmatch(r'[0-9A-Z]{6}',x) for x in codes),'ETF catalog mismatch'
 assert all(x['name'].strip() for x in items);return items
def calendar(checker,run_date):
 pwsh=shutil.which('pwsh');assert pwsh and checker.is_file(),'Existing official calendar checker required'
 result=subprocess.run([pwsh,'-NoProfile','-File',str(checker),'-TradeDate',run_date.strftime('%Y%m%d')],capture_output=True,text=True,encoding='utf-8',timeout=90,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 assert result.returncode==0,'Official KRX calendar lookup failed';proof=json.loads(result.stdout);raw=Path(proof['raw_path']).read_bytes()
 assert proof['status']=='VERIFIED' and proof['raw_sha256']==digest(raw) and proof['calendar_year']==run_date.year,'Official calendar proof mismatch'
 rows=json.loads(raw)['block1'];holidays={date.fromisoformat(x['calnd_dd']) for x in rows};assert len(holidays)==len(rows)>=5
 return holidays,{'source_url':proof['source_url'],'raw_sha256':digest(raw),'calendar_year':run_date.year,'holiday_count':len(rows),'checked_on':run_date.isoformat()},proof
def resolve_dates(now,holidays):
 current=now.date()
 if current.weekday()>=5 or current in holidays or (now.hour,now.minute)<(18,10):current-=timedelta(days=1)
 while current.weekday()>=5 or current in holidays:current-=timedelta(days=1)
 previous=current-timedelta(days=1)
 while previous.weekday()>=5 or previous in holidays:previous-=timedelta(days=1)
 return current,previous
def completed_dates(checker,now):
 holidays,cal,proof=calendar(checker,now.date());target,previous=resolve_dates(now,holidays)
 if target.year!=now.year or previous.year!=now.year:
  older,older_cal,older_proof=calendar(checker,date(now.year-1,12,31));holidays|=older;cal['previous_year']=older_cal;proof={'current':proof,'previous_year':older_proof};target,previous=resolve_dates(now,holidays)
 assert previous.year>=now.year-1 and target.year>=now.year-1,'Official calendar coverage is insufficient'
 return target,previous,holidays,cal,proof
class Broker:
 def __init__(self,root):
  sys.path.insert(0,str(root))
  with contextlib.redirect_stdout(io.StringIO()):
   from foreign_institution_k200_tracker import KiwoomRestClient,find_credentials
   self.client=KiwoomRestClient(*find_credentials({}),interval=.65)
 def post(self,api,path,body,**kwargs):
  assert (api,path) in ALLOWED and re.fullmatch(r'[0-9A-Z]{6}',body.get('stk_cd','')),'Quote allowlist only'
  try:return self.client.post(api,path,body,**kwargs)
  except Exception as exc:raise RuntimeError(api+' quote request failed: '+type(exc).__name__) from None
def daily_rows(obj,code,target):
 assert obj.get('return_code') in (0,'0') and obj.get('stk_cd')==code,'Daily identity mismatch'
 raw=obj['stk_dt_pole_chart_qry'];assert len(raw)>=2 and raw[0]['dt']==target,'Missing latest completed day'
 rows=[];seen=set();last='99999999'
 for r in raw:
  d=r['dt'];day(d);assert d<last and d not in seen,'Daily duplicates/order';seen.add(d);last=d
  o,h,l,c=[number(r[k],True) for k in ['open_pric','high_pric','low_pric','cur_prc']];assert 0<l<=min(o,c)<=max(o,c)<=h,'Invalid daily OHLC'
  rows.append({'time':day(d).isoformat(),'open':o,'high':h,'low':l,'close':c,'volume':number(r['trde_qty'])})
 return rows[::-1]
def minute_rows(pages,code,target,earliest):
 rows=[];seen=set();last='99999999999999';excluded=0
 for obj in pages:
  assert obj.get('return_code') in (0,'0') and obj.get('stk_cd')==code,'Minute identity mismatch'
  for r in obj['stk_min_pole_chart_qry']:
   tm=r['cntr_tm'];stamp=datetime.strptime(tm,'%Y%m%d%H%M%S');assert tm<last and tm not in seen,'Minute duplicate/order';seen.add(tm);last=tm
   if tm[:8]>target or tm[:8]<earliest or not '090000'<=tm[8:]<='153000':excluded+=1;continue
   o,h,l,c=[number(r[k],True) for k in ['open_pric','high_pric','low_pric','cur_prc']];assert 0<l<=min(o,c)<=max(o,c)<=h,'Invalid minute OHLC'
   rows.append({'time':stamp.replace(tzinfo=KST).isoformat(),'open':o,'high':h,'low':l,'close':c,'volume':number(r['trde_qty'])})
 assert rows and rows[0]['time'][:10]==day(target).isoformat() and rows[0]['time'][11:19]=='15:30:00','Closing auction bar missing'
 return rows[::-1],excluded
def validate_payload(obj,catalog):
 assert obj['schema_version']==1 and obj['session']=='KRX_REGULAR_CLOSE' and obj['provider']=='Kiwoom REST' and obj['price_unit']=='KRW'
 assert [x['code'] for x in obj['items']]==[x['code'] for x in catalog] and obj['previous_trade_date']<obj['as_of']
 for item in obj['items']:
  d=item['charts']['1d'];assert len(d)>=2 and d[-1]['time']==obj['as_of'] and d[-2]['time']==obj['previous_trade_date']
  assert item['close']==d[-1]['close'] and item['previous_close']==d[-2]['close'] and item['change']==item['close']-item['previous_close']
  assert abs(item['percent']-item['change']/item['previous_close']*100)<1e-10
  for interval,rows in item['charts'].items():
   assert rows and len({r['time'] for r in rows})==len(rows) and all(rows[i]['time']<rows[i+1]['time'] for i in range(len(rows)-1))
   assert rows[-1]['time'][:10]==obj['as_of'] and rows[-1]['close']==item['close']
   for r in rows:assert 0<r['low']<=min(r['open'],r['close'])<=max(r['open'],r['close'])<=r['high'] and r['volume']>=0
 return True
def material(obj):return {k:v for k,v in obj.items() if k not in ['generated_at','source_hashes','calendar']}
def store(payload,catalog,out):
 validate_payload(payload,catalog);raw=encode(payload);latest=out/'latest.json'
 if latest.exists():
  old=json.loads(latest.read_bytes());validate_payload(old,catalog)
  assert old['as_of']<=payload['as_of'],'Never roll back the published/candidate date'
  if material(old)==material(payload):return 'VERIFIED_SAME_SOURCE_NOOP',digest(latest.read_bytes())
  if old['as_of']==payload['as_of']:raise ValueError('Same-day values changed; keep last good and review source correction')
 atomic(out/(payload['as_of'].replace('-','')+'.json'),raw);atomic(latest,raw);return 'READY',digest(raw)
def collect(args):
 now=datetime.now(KST);catalog=read_catalog(args.catalog);target,previous,holidays,cal,cal_proof=completed_dates(args.calendar_checker,now)
 if args.trade_date!='auto':assert day(args.trade_date)==target,'Requested day is not the latest completed regular session'
 target_text=target.strftime('%Y%m%d');previous_text=previous.strftime('%Y%m%d')
 latest=args.output/'latest.json'
 if not args.refresh and (now.date() in holidays or now.weekday()>=5) and latest.exists():
  old=json.loads(latest.read_bytes());validate_payload(old,catalog)
  if old['as_of']==target.isoformat():return {'status':'HOLIDAY_KEEP_LAST','as_of':old['as_of'],'payload_sha256':digest(latest.read_bytes()),'count':9}
 run=args.audit_root/target_text/now.strftime('%Y%m%dT%H%M%S%f');run.mkdir(parents=True,exist_ok=False);atomic(run/'calendar-proof.json',encode(cal_proof));broker=Broker(args.broker_root);items=[];hashes={};counts={}
 def query(api,path,body,label,**kwargs):
  response,headers=broker.post(api,path,body,**kwargs);raw=encode({'api_id':api,'request':body,'response':response});atomic(run/(label+'.json'),raw);hashes[label]=digest(raw);return response,headers
 for index,meta in enumerate(catalog):
  code=meta['code'];obj,_=query('ka10081','/api/dostk/chart',{'stk_cd':code,'base_dt':target_text,'upd_stkpc_tp':'0'},code+'-daily');daily=daily_rows(obj,code,target_text);assert daily[-2]['time']==previous.isoformat(),'Previous valid trading day missing'
  quote,_=query('ka10001','/api/dostk/stkinfo',{'stk_cd':code},code+'-identity');assert quote.get('stk_cd')==code and quote.get('stk_nm','').strip(),'ETF identity missing'
  close=daily[-1]['close'];prior=daily[-2]['close'];change=close-prior;percent=change/prior*100
  assert number(quote['cur_prc'],True)==close and int(str(quote['pred_pre']).replace(',',''))==change,'Quote/daily close or prior-day change mismatch'
  assert abs(float(quote['flu_rt'])-percent)<=.011,'Quote/daily percent mismatch'
  assert int(str(obj['stk_dt_pole_chart_qry'][0]['pred_pre']).replace(',',''))==change,'Daily prior close arithmetic mismatch'
  charts={'1d':daily};counts[code]={}
  for interval,tick,back in [('1m','1',7),('5m','5',14),('30m','30',45)]:
   earliest=(target-timedelta(days=back)).strftime('%Y%m%d');pages=[];cont='N';key='';seen=set()
   for page in range(8):
    data,headers=query('ka10080','/api/dostk/chart',{'stk_cd':code,'tic_scope':tick,'upd_stkpc_tp':'0'},code+'-'+interval+'-'+str(page),cont_yn=cont,next_key=key);pages.append(data);records=data.get('stk_min_pole_chart_qry',[]);assert records,'Empty minute response'
    if records[-1]['cntr_tm'][:8]<=earliest or headers.get('cont-yn')!='Y':break
    nxt=headers.get('next-key');assert nxt and nxt not in seen,'Minute pagination did not advance';seen.add(nxt);cont='Y';key=nxt
   else:raise ValueError('Minute history was truncated')
   bars,excluded=minute_rows(pages,code,target_text,earliest);assert bars[-1]['close']==close,'Minute closing auction/daily close mismatch';charts[interval]=bars;counts[code][interval]={'rows':len(bars),'outside_regular_or_window_excluded':excluded}
  items.append({**meta,'source_name':quote['stk_nm'].strip(),'close':close,'previous_close':prior,'change':change,'percent':percent,'charts':charts});print(json.dumps({'progress':index+1,'total':9,'code':code,'close':close,'previous':prior,'percent':percent,'rows':{k:len(v) for k,v in charts.items()}},ensure_ascii=True),flush=True)
 payload={'schema_version':1,'as_of':target.isoformat(),'previous_trade_date':previous.isoformat(),'generated_at':now.isoformat(),'provider':'Kiwoom REST','venue':'KRX','session':'KRX_REGULAR_CLOSE','price_unit':'KRW','price_adjustment':'UNADJUSTED','source_api_ids':['ka10081','ka10080','ka10001'],'source_url':'https://openapi.kiwoom.com/guide/apiGuideContents/07/ka10081','calendar':cal,'source_hashes':hashes,'items':items}
 status,sha=store(payload,catalog,args.output);result={'status':status,'as_of':target.isoformat(),'previous_trade_date':previous.isoformat(),'count':9,'payload_sha256':sha,'provider':payload['provider'],'session':payload['session'],'audit_run':str(run),'chart_counts':counts,'checked_at':datetime.now(KST).isoformat()};atomic(run/'validation.json',encode(result));return result
def main():
 p=argparse.ArgumentParser(description=__doc__);home=Path.home();p.add_argument('--catalog',type=Path,default=ROOT/'representative-etf/catalog.json');p.add_argument('--trade-date',default='auto');p.add_argument('--broker-root',type=Path,default=home/'Desktop/restapi');p.add_argument('--calendar-checker',type=Path,default=home/'Documents/New project/scripts/verify_krx_trading_calendar.ps1');p.add_argument('--output',type=Path,default=home/'Desktop/trading_strength/output/representative_etf_close');p.add_argument('--audit-root',type=Path,default=home/'Desktop/trading_strength/output/representative_etf_close/audit');p.add_argument('--refresh',action='store_true');args=p.parse_args();args.output.mkdir(parents=True,exist_ok=True)
 lock=args.output/'collector.lock'
 try:
  with exclusive(lock):
   result=collect(args);result.setdefault('checked_at',datetime.now(KST).isoformat());atomic(args.output/'last_attempt.json',encode(result));print(json.dumps(result,ensure_ascii=True));return 0
 except BlockingIOError:print('{"status":"ALREADY_RUNNING"}');return 3
 except Exception as exc:
  result={'status':'FAILED_KEEP_LAST','error_type':type(exc).__name__,'reason':str(exc)[:240],'checked_at':datetime.now(KST).isoformat()};atomic(args.output/'last_attempt.json',encode(result));print(json.dumps(result,ensure_ascii=True));return 2
if __name__=='__main__':raise SystemExit(main())
