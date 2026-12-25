from pathlib import Path
from datetime import datetime,date
from types import SimpleNamespace
from unittest.mock import patch,Mock
import copy,importlib.util,json,os,shutil,subprocess,sys,tempfile,unittest,stat
HERE=Path(__file__).resolve().parent;sys.path.insert(0,str(HERE))
import representative_etf_close as c
import publish_representative_etf_close as p
ROOT=HERE.parent
class CloseTests(unittest.TestCase):
 def setUp(self):
  self.folder=Path(tempfile.mkdtemp(prefix='etf-close-test-'));self.obj=json.loads((ROOT/'representative-etf/latest.json').read_bytes());self.catalog=c.read_catalog(ROOT/'representative-etf/catalog.json');self.raw=c.encode(self.obj)
 def tearDown(self):
  target=self.folder.resolve();assert target.parent==Path(tempfile.gettempdir()).resolve() and target.name.startswith('etf-close-test-')
  def writable(function,path,error):
   assert Path(path).resolve().is_relative_to(target);os.chmod(path,stat.S_IWRITE);function(path)
  shutil.rmtree(target,onexc=writable)
 def test_completed_day_guard_holiday_and_year_boundary(self):
  holidays={date(2026,12,25)}
  self.assertEqual(c.resolve_dates(datetime(2026,12,24,17,tzinfo=c.KST),holidays)[0],date(2026,12,23))
  self.assertEqual(c.resolve_dates(datetime(2026,12,24,20,30,tzinfo=c.KST),holidays),(date(2026,12,24),date(2026,12,23)))
  self.assertEqual(c.resolve_dates(datetime(2026,12,25,23,tzinfo=c.KST),holidays),(date(2026,12,24),date(2026,12,23)))
  with patch.object(c,'calendar',side_effect=[({date(2027,1,1)},{},{}),({date(2026,12,31)},{},{})]) as calendar:
   result=c.completed_dates(Path('unused'),datetime(2027,1,4,20,30,tzinfo=c.KST));self.assertEqual(result[:2],(date(2027,1,4),date(2026,12,30)));self.assertEqual(calendar.call_count,2)
 def test_all_nine_closes_and_saved_modes(self):
  self.assertTrue(c.validate_payload(self.obj,self.catalog));self.assertEqual(len(self.obj['items']),9)
  for x in self.obj['items']:self.assertEqual(set(x['charts']),{'1d','1m','5m','30m'})
 def test_missing_duplicate_dates_price_and_percent_fail_without_replacement(self):
  c.atomic(self.folder/'latest.json',self.raw)
  mutations=[lambda x:x['items'].pop(),lambda x:x['items'].__setitem__(1,copy.deepcopy(x['items'][0])),lambda x:x['items'][0].__setitem__('percent',999),lambda x:x['items'][0]['charts']['1d'].append(x['items'][0]['charts']['1d'][-1]),lambda x:x['items'][0]['charts']['5m'][-1].__setitem__('close',0)]
  for change in mutations:
   data=copy.deepcopy(self.obj);change(data)
   with self.assertRaises((AssertionError,KeyError)):c.store(data,self.catalog,self.folder)
   self.assertEqual((self.folder/'latest.json').read_bytes(),self.raw)
 def test_same_values_keep_exact_bytes_and_same_day_conflict_is_held(self):
  c.atomic(self.folder/'latest.json',self.raw);data=copy.deepcopy(self.obj);data['generated_at']='2099-01-01';data['source_hashes']={'new':'fetch'};data['calendar']={'new':'proof'}
  self.assertEqual(c.store(data,self.catalog,self.folder)[0],'VERIFIED_SAME_SOURCE_NOOP');self.assertEqual((self.folder/'latest.json').read_bytes(),self.raw)
  x=data['items'][0];x['close']+=5;x['change']=x['close']-x['previous_close'];x['percent']=x['change']/x['previous_close']*100
  for rows in x['charts'].values():rows[-1].update(open=x['close'],high=x['close'],low=x['close'],close=x['close'])
  with self.assertRaisesRegex(ValueError,'Same-day'):c.store(data,self.catalog,self.folder)
  self.assertEqual((self.folder/'latest.json').read_bytes(),self.raw)
 def test_quote_allowlist_blocks_orders_accounts_and_non_krx(self):
  broker=object.__new__(c.Broker);broker.client=Mock()
  for api,path,code in [('kt10000','/api/dostk/ordr','091160'),('kt00001','/api/dostk/acnt','091160'),('ka10081','/api/dostk/chart','091160_AL'),('ka10081','/api/dostk/acnt','091160')]:
   with self.assertRaises(AssertionError):broker.post(api,path,{'stk_cd':code})
  broker.client.post.assert_not_called()
 def test_lock_reopens_after_exit_and_rejects_second_owner(self):
  lock=self.folder/'lock'
  with c.exclusive(lock):
   with self.assertRaises(BlockingIOError):
    with c.exclusive(lock):pass
  with c.exclusive(lock):pass
  code="import sys,os;sys.path.insert(0,sys.argv[1]);from pathlib import Path;from representative_etf_close import exclusive;guard=exclusive(Path(sys.argv[2]));guard.__enter__();os._exit(17)"
  result=subprocess.run([sys.executable,'-B','-c',code,str(HERE),str(lock)]);self.assertEqual(result.returncode,17)
  with c.exclusive(lock):pass
 def test_partial_collection_keeps_the_normal_candidate(self):
  c.atomic(self.folder/'latest.json',self.raw);first=self.obj['items'][0]
  def post(api,path,body,**kwargs):
   if body['stk_cd']!='091160':raise RuntimeError('intentional second instrument failure')
   if api=='ka10081':return {'return_code':0,'stk_cd':'091160','stk_dt_pole_chart_qry':[dict(dt=r['time'].replace('-',''),open_pric=str(r['open']),high_pric=str(r['high']),low_pric=str(r['low']),cur_prc=str(r['close']),trde_qty=str(r['volume']),pred_pre=str(first['change'])) for r in first['charts']['1d'][::-1]]},{}
   if api=='ka10001':return dict(stk_cd='091160',stk_nm=first['name'],cur_prc=str(first['close']),pred_pre=str(first['change']),flu_rt=str(round(first['percent'],2))),{}
   mode={'1':'1m','5':'5m','30':'30m'}[body['tic_scope']];return {'return_code':0,'stk_cd':'091160','stk_min_pole_chart_qry':[dict(cntr_tm=r['time'][:19].replace('-','').replace(':','').replace('T',''),open_pric=str(r['open']),high_pric=str(r['high']),low_pric=str(r['low']),cur_prc=str(r['close']),trde_qty=str(r['volume'])) for r in first['charts'][mode][::-1]]},{}
  args=SimpleNamespace(catalog=ROOT/'representative-etf/catalog.json',calendar_checker=Path('unused'),trade_date='20261224',output=self.folder,audit_root=self.folder/'audit',broker_root=Path('unused'),refresh=True)
  with patch.object(c,'completed_dates',return_value=(date(2026,12,24),date(2026,12,23),set(),{},{})),patch.object(c,'Broker') as broker:
   broker.return_value.post.side_effect=post
   with self.assertRaisesRegex(RuntimeError,'second instrument'):c.collect(args)
  self.assertEqual((self.folder/'latest.json').read_bytes(),self.raw)
 def test_publisher_uses_isolated_worktree_and_only_two_paths(self):
  root=self.folder/'repo';root.mkdir();bare=self.folder/'remote.git';env={'GIT_AUTHOR_NAME':'ETF test','GIT_AUTHOR_EMAIL':'test@example.invalid','GIT_COMMITTER_NAME':'ETF test','GIT_COMMITTER_EMAIL':'test@example.invalid'}
  def git(repo,*args):return subprocess.check_output(['git','-C',str(repo),*args],stderr=subprocess.DEVNULL).decode().strip()
  with patch.dict(os.environ,env):
   subprocess.run(['git','init','--bare','-q',str(bare)],check=True);git(root,'init','-q','-b','main');(root/'representative-etf').mkdir();shutil.copyfile(ROOT/'representative-etf/catalog.json',root/'representative-etf/catalog.json');(root/'unrelated.txt').write_text('original');git(root,'add','--','representative-etf/catalog.json','unrelated.txt');git(root,'commit','-q','-m','fixture');baseline=git(root,'rev-parse','HEAD');git(root,'remote','add','origin',str(bare));git(root,'push','-q','origin','main');(root/'unrelated.txt').write_text('user change');git(root,'add','--','unrelated.txt');(root/'private-local.txt').write_text('keep')
   candidates=self.folder/'candidate';candidates.mkdir();c.atomic(candidates/'latest.json',self.raw);c.atomic(candidates/'last_attempt.json',c.encode({'status':'READY','as_of':self.obj['as_of'],'payload_sha256':c.digest(self.raw)}));argv=['publish','--repo',str(root),'--candidate-dir',str(candidates),'--worktree-root',str(self.folder/'worktrees')]
   def verified(repo,commit,receipt,timeout):return {**receipt,'status':'PUBLIC_VERIFIED_IN_TEST_FIXTURE'}
   with patch.object(sys,'argv',argv),patch.object(p,'completed_dates',return_value=(date.fromisoformat(self.obj['as_of']),None,None,None,None)),patch.object(p,'verify',side_effect=verified):self.assertEqual(p.main(),0)
   git(root,'fetch','-q','origin','main');changed=git(root,'diff','--name-only',baseline,'origin/main').splitlines();self.assertEqual(sorted(changed),['representative-etf/20261224.json','representative-etf/latest.json']);self.assertEqual((root/'unrelated.txt').read_text(),'user change');self.assertEqual((root/'private-local.txt').read_text(),'keep');self.assertEqual(git(root,'diff','--cached','--name-only'),'unrelated.txt')
   first_commit=git(root,'rev-parse','origin/main');next_data=copy.deepcopy(self.obj);next_data.update(as_of='2026-12-28',previous_trade_date='2026-12-24')
   for item in next_data['items']:
    item.update(previous_close=item['close'],change=0,percent=0)
    for mode,rows in item['charts'].items():rows.append({**rows[-1],'time':'2026-12-28'+rows[-1]['time'][10:]})
   next_raw=c.encode(next_data);c.atomic(candidates/'latest.json',next_raw);c.atomic(candidates/'last_attempt.json',c.encode({'status':'READY','as_of':'2026-12-28','payload_sha256':c.digest(next_raw)}))
   with patch.object(sys,'argv',argv),patch.object(p,'completed_dates',return_value=(date(2026,12,28),None,None,None,None)),patch.object(p,'verify',side_effect=verified):self.assertEqual(p.main(),0)
   git(root,'fetch','-q','origin','main');self.assertEqual(sorted(git(root,'diff','--name-only',first_commit,'origin/main').splitlines()),['representative-etf/20261228.json','representative-etf/latest.json']);self.assertEqual(len(list((self.folder/'worktrees').iterdir())),1);self.assertFalse((self.folder/'worktrees/current/unrelated.txt').exists());self.assertTrue(git(root,'show','origin/main:representative-etf/20261224.json'));self.assertEqual(git(root,'diff','--cached','--name-only'),'unrelated.txt')
if __name__=='__main__':unittest.main()
