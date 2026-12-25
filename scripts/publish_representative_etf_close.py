"""Publish only a verified representative-ETF close in an isolated worktree."""
from pathlib import Path
from datetime import datetime
import argparse,json,subprocess,sys,time,urllib.request
from representative_etf_close import read_catalog,validate_payload,material,exclusive,atomic,encode,digest,completed_dates,KST

ROOT=Path(__file__).resolve().parents[1]
def git(repo,*args,check=True):
 r=subprocess.run(['git','-C',str(repo),*args],capture_output=True,check=check)
 return r.stdout if r.returncode==0 else None
def published(repo,ref):
 raw=git(repo,'show',ref+':representative-etf/latest.json',check=False)
 return json.loads(raw) if raw else None
def verify(repo,commit,receipt,timeout):
 until=time.monotonic()+timeout;run=None
 while time.monotonic()<until:
  rows=json.loads(subprocess.check_output(['gh','run','list','--repo','jsinvest/dashboard','--branch','main','--limit','30','--json','databaseId,headSha,status,conclusion,workflowName']))
  run=next((x for x in rows if x['headSha']==commit and x['workflowName']=='pages-build-deployment'),None)
  if run and run['status']=='completed':
   assert run['conclusion']=='success','Pages deployment failed';break
  time.sleep(5)
 else:raise TimeoutError('Pages verification pending; resume --verify-only without another push')
 checks=[]
 for path in receipt['files']:
  expected=git(repo,'show',commit+':'+path);request=urllib.request.Request('https://jsinvest.github.io/dashboard/'+path+'?verify='+str(time.time_ns()),headers={'Cache-Control':'no-cache','User-Agent':'Mozilla/5.0'})
  with urllib.request.urlopen(request,timeout=30) as response:raw=response.read()
  assert raw==expected,'Public ETF bytes do not match the commit';checks.append({'file':path,'sha256':digest(raw)})
 candidate=receipt['candidate'];cmd=['node',str(repo/'scripts/verify_representative_etf_public.cjs'),'--expected',candidate,'--as-of',receipt['as_of']]
 subprocess.run(cmd,check=True)
 receipt.update(status='PUBLIC_VERIFIED',pages=run,public_files=checks,verified_at=datetime.now().astimezone().isoformat());return receipt
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--repo',type=Path,default=ROOT);p.add_argument('--candidate-dir',type=Path,default=Path.home()/'Desktop/trading_strength/output/representative_etf_close');p.add_argument('--worktree-root',type=Path,default=Path.home()/'.codex/worktrees/representative-etf-close-release');p.add_argument('--calendar-checker',type=Path,default=Path.home()/'Documents/New project/scripts/verify_krx_trading_calendar.ps1');p.add_argument('--verify-only',action='store_true');p.add_argument('--dry-run',action='store_true');p.add_argument('--timeout',type=int,default=600);args=p.parse_args();receipt_path=args.candidate_dir/'publication_latest.json';candidate=args.candidate_dir/'latest.json'
 with exclusive(args.candidate_dir/'publisher.lock'):
  if args.verify_only:
   receipt=json.loads(receipt_path.read_bytes());repo=Path(receipt['verification_repo']);receipt=verify(repo,receipt['commit'],receipt,args.timeout);atomic(receipt_path,encode(receipt));print(json.dumps(receipt));return 0
  raw=candidate.read_bytes();obj=json.loads(raw);catalog=read_catalog(args.repo/'representative-etf/catalog.json');validate_payload(obj,catalog)
  target,_,_,_,_=completed_dates(args.calendar_checker,datetime.now(KST));assert obj['as_of']==target.isoformat(),'Candidate is not the latest completed regular session'
  attempt=json.loads((args.candidate_dir/'last_attempt.json').read_bytes());assert attempt['status'] in ['READY','VERIFIED_SAME_SOURCE_NOOP','HOLIDAY_KEEP_LAST'] and attempt['as_of']==obj['as_of'] and attempt['payload_sha256']==digest(raw),'Latest source attempt is incomplete or failed; preserve the normal public snapshot'
  git(args.repo,'fetch','origin','main');old=published(args.repo,'origin/main')
  if old:
   validate_payload(old,catalog)
   assert old['as_of']<=obj['as_of'],'Candidate is older than the normal published close'
   if old['as_of']==obj['as_of'] and material(old)!=material(obj):raise ValueError('Same-date source correction needs review; last public close retained')
  if args.dry_run:print(json.dumps({'status':'DRY_RUN_VERIFIED','as_of':obj['as_of'],'count':9,'would_publish':not old or material(old)!=material(obj)}));return 0
  files=['representative-etf/latest.json','representative-etf/'+obj['as_of'].replace('-','')+'.json']
  if old and material(old)==material(obj):
   commit=git(args.repo,'log','-1','--format=%H','origin/main','--','representative-etf/latest.json').decode().strip();repo=args.repo;status='VERIFIED_SAME_SOURCE_NOOP'
  else:
   repo=args.worktree_root/'current';repo.parent.mkdir(parents=True,exist_ok=True)
   if repo.exists():
    assert Path(git(repo,'rev-parse','--show-toplevel').decode().strip()).resolve()==repo.resolve() and not git(repo,'status','--porcelain'),'Dedicated ETF worktree has changes; preserve them'
    git(repo,'fetch','origin','main');git(repo,'checkout','--detach','origin/main')
   else:git(args.repo,'worktree','add','--detach','--no-checkout',str(repo),'origin/main')
   # Reuse a small worktree instead of copying the entire dashboard archive daily.
   git(repo,'sparse-checkout','set','--no-cone',*['/'+x for x in [*files,'representative-etf/catalog.json','scripts/verify_representative_etf_public.cjs']])
   git(repo,'read-tree','-mu','HEAD')
   for path in files:atomic(repo/path,raw)
   git(repo,'add','--',*files);assert sorted(git(repo,'diff','--cached','--name-only').decode().splitlines())==sorted(files),'Out-of-scope staged paths blocked';git(repo,'diff','--cached','--check');git(repo,'commit','-m','Update representative ETF regular close '+obj['as_of'])
   for attempt in range(3):
    pushed=subprocess.run(['git','-C',str(repo),'push','origin','HEAD:main'],capture_output=True)
    if pushed.returncode==0:break
    git(repo,'fetch','origin','main');new=published(repo,'origin/main')
    assert not new or new['as_of']<obj['as_of'],'Concurrent ETF update detected; no overwrite'
    git(repo,'rebase','origin/main')
   else:raise RuntimeError('Remote publication failed; no force push')
   commit=git(repo,'rev-parse','HEAD').decode().strip();status='REMOTE_UPDATED'
  # Verify the immutable committed candidate rather than a file a new collector may update.
  verified_candidate=args.candidate_dir/('publication-'+commit+'.json');atomic(verified_candidate,git(repo,'show',commit+':representative-etf/latest.json'))
  receipt={'status':status,'disposition':status,'commit':commit,'as_of':obj['as_of'],'files':files,'candidate':str(verified_candidate),'verification_repo':str(repo),'checked_at':datetime.now().astimezone().isoformat()};atomic(receipt_path,encode(receipt))
  try:receipt=verify(repo,commit,receipt,args.timeout)
  except TimeoutError:
   receipt['status']='PUBLIC_VERIFICATION_PENDING';atomic(receipt_path,encode(receipt));print(json.dumps(receipt));return 3
  atomic(receipt_path,encode(receipt));print(json.dumps(receipt));return 0
if __name__=='__main__':raise SystemExit(main())
