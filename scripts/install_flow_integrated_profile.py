"""Install only the conditional integrated-view presentation into the live bridge.

The bridge reads these static files per request; no collector/server restart.
"""
from pathlib import Path
from datetime import datetime,timezone
import argparse,hashlib,json

ROOT=Path(__file__).resolve().parents[1]
def sha(raw):return hashlib.sha256(raw).hexdigest()
def install(bridge,report,apply=False):
    report.parent.mkdir(parents=True,exist_ok=True);changes=[]
    for name,source in [('viewer-public.js','compact-profile.js'),('viewer.css','compact-profile.css')]:
        target=bridge/'static'/name;before=target.read_bytes();marker=b'\n/* JSINVEST INTEGRATED PROFILE BEGIN */\n';end=b'\n/* JSINVEST INTEGRATED PROFILE END */\n'
        if marker in before:
            base,block=before.split(marker,1)
            if not block.endswith(end):raise ValueError('Unexpected profile suffix')
        else:base=before
        payload=(ROOT/'live-monitors'/source).read_bytes();after=base+marker+payload+end
        if apply and after!=before:
            backup=report.parent/'operational-before'/name;backup.parent.mkdir(parents=True,exist_ok=True)
            if not backup.exists():backup.write_bytes(before)
            target.write_bytes(after)
        changes.append({'file':name,'source':source,'changed':after!=before,'base_sha256':sha(base),'before_sha256':sha(before),'after_sha256':sha(after),'installed':apply})
    result={'status':'APPLIED' if apply else 'DRY_RUN','checked_at':datetime.now(timezone.utc).isoformat(),'scope':'conditional UI only; no authentication, API, collector, notification or restart changes','files':changes}
    report.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps(result))
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--bridge-root',type=Path,default=Path.home()/'Desktop/restapi/live_dashboard_bridge');parser.add_argument('--report',type=Path,required=True);parser.add_argument('--apply',action='store_true');args=parser.parse_args();install(args.bridge_root,args.report,args.apply)
