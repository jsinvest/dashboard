(function(global){
 'use strict';
 const intervals={'1m':'1분','5m':'5분','30m':'30분','1d':'일봉','1w':'주봉'},state={payload:null,promise:null,error:null,modes:new Map()},ids=['091160','305720','491820','441800','091170','463050','441540','449450','445290','0207G0'];
 const validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'')&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
 function validate(p){
  if(p?.schema_version!==1||p.provider!=='Kiwoom REST'||p.session!=='KRX_REGULAR_CLOSE'||p.venue!=='KRX'||p.price_unit!=='KRW'||!validDate(p.as_of)||!validDate(p.previous_trade_date)||p.previous_trade_date>=p.as_of)throw Error('확정 자료 기준·원천 오류');
  if(!Array.isArray(p.items)||p.items.length!==ids.length||p.items.some((x,i)=>x.code!==ids[i])||new Set(p.items.map(x=>x.code)).size!==ids.length)throw Error('대표 ETF 종목 누락·중복');
  for(const item of p.items){const daily=item.charts?.['1d'];if(!daily||daily.length<2||daily.at(-1).time!==p.as_of||daily.at(-2).time!==p.previous_trade_date||daily.at(-1).close!==item.close||daily.at(-2).close!==item.previous_close||item.change!==item.close-item.previous_close||!Number.isFinite(item.percent)||Math.abs(item.percent-item.change/item.previous_close*100)>1e-9)throw Error(item.code+' 종가·직전일·등락률 검증 실패');
   for(const key of ['1d','1m','5m','30m']){const rows=item.charts[key];if(!Array.isArray(rows)||!rows.length||rows.at(-1).time.slice(0,10)!==p.as_of||rows.at(-1).close!==item.close)throw Error(item.code+' 차트 기준일 오류');let prior='';for(const r of rows){if(r.time<=prior||!['open','high','low','close','volume'].every(k=>Number.isFinite(r[k]))||!(0<r.low&&r.low<=Math.min(r.open,r.close)&&Math.max(r.open,r.close)<=r.high&&r.volume>=0))throw Error(item.code+' 차트 원천 오류');prior=r.time;}}
  }return p;
 }
 function banner(){const node=document.getElementById('representativeEtfStatus');if(!node)return;if(state.payload){const p=state.payload;node.textContent=`기준 ${p.as_of} 정규장 종가 · 직전 거래일 ${p.previous_trade_date} 대비 · 출처 키움증권 KRX · ${p.items.length}종목`;node.dataset.asOf=p.as_of;node.dataset.status='VERIFIED';}else{node.textContent=state.error?'확정 자료를 확인하지 못했습니다. 미확인 값을 표시하지 않습니다.':'장 마감 확정 자료를 불러오고 있어요.';node.dataset.status=state.error?'UNVERIFIED':'LOADING';}}
 function render(item){
  const id='etf'+item.code,mode=state.modes.get(id)||'1d',p=state.payload,rows=mode==='1w'?global.aggregateWeekly(item.charts['1d']):item.charts[mode],canvas=document.getElementById(id+'Canvas');
  if(canvas?.offsetWidth)global.drawYasunChart(id+'Canvas',rows,id+'Price',id+'Change',id+'Date',mode);
  const price=document.getElementById(id+'Price'),change=document.getElementById(id+'Change'),date=document.getElementById(id+'Date');
  if(price){price.textContent=item.close.toLocaleString('ko-KR');price.className='naver-price '+(item.change>0?'price-up':item.change<0?'price-down':'price-flat');}
  if(change){change.textContent=`${item.change>0?'▲':item.change<0?'▼':'━'} ${item.change>0?'+':''}${item.change.toLocaleString('ko-KR')}원 (${item.percent>0?'+':''}${item.percent.toFixed(2)}%)`;change.style.color=item.change>0?'var(--up)':item.change<0?'var(--down)':'var(--text-dim)';}
  if(date)date.textContent=`${p.as_of} 확정종가 · ${intervals[mode]}`;
  document.querySelectorAll(`.tf-row[data-chart="${id}"] .tf-btn`).forEach(button=>{const active=button.dataset.interval===mode;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});
  const tag=canvas?.closest('.chart-card')?.querySelector('.card-tag');if(tag){tag.textContent='키움 · '+item.code;tag.title='원천 종목명: '+item.source_name+' · KRX 정규장 · 미수정 주가';}
 }
 function redraw(){banner();if(state.payload)state.payload.items.forEach(render);}
 async function load(){
  if(state.payload){redraw();return state.payload;}if(state.promise)return state.promise;
  state.promise=(async()=>{try{const response=await fetch('representative-etf/latest.json',{cache:'no-cache',credentials:'omit'});if(!response.ok)throw Error('확정 자료 연결 오류');const p=validate(await response.json());state.payload=p;state.error=null;redraw();return p;}catch(e){state.error=e.message;banner();for(const code of ids){const price=document.getElementById('etf'+code+'Price'),date=document.getElementById('etf'+code+'Date');if(price)price.textContent='미확인';if(date)date.textContent='확정 자료 확인 필요';}return null;}})();return state.promise;
 }
 function select(id,interval){if(!ids.includes(id.replace(/^etf/,''))||!intervals[interval])return;state.modes.set(id,interval);if(state.payload)render(state.payload.items.find(x=>'etf'+x.code===id));else load();}
 const api={load,redraw,select,validate,getState:()=>({as_of:state.payload?.as_of,count:state.payload?.items.length||0,error:state.error,modes:Object.fromEntries(state.modes)})};if(typeof module==='object'&&module.exports)module.exports=api;else global.RepresentativeEtfClose=api;
})(typeof globalThis==='object'?globalThis:this);
