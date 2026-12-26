'use strict';
const initPeriod = (base,comp,cashData)=>{
const FlowRange=(()=>{
 const $=id=>document.getElementById(id),iso=d=>d.toISOString().slice(0,10);
 const completed=base.periods.filter(p=>p.through===p.expiry).slice(-40),futuresMin=completed[0].through,max=cashData.as_of,cashMin=cashData.rows[0].date;
 const initial=document.documentElement.dataset.cashInitial==='y5'?'y5':'y1';
 let mode='cash',selection={start:subtractMonths(max,initial==='y5'?60:12),end:max,preset:initial},last=null,redraw=()=>{};
 const presets=[['m1','1개월',1],['m3','3개월',3],['m6','6개월',6],['y1','1년',12],['ytd','올해',0],['y3','3년',36],['y5','5년',60],['all','전체',null]];
 const start=$('range-start'),end=$('range-end'),min=()=>mode==='cash'?cashMin:futuresMin;
 function subtractMonths(date,n){const [y,m,d]=date.split('-').map(Number),t=new Date(Date.UTC(y,m-1-n,1)),last=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate();t.setUTCDate(Math.min(d,last));return iso(t);}
 function sync(){start.min=end.min=min();start.max=end.max=max;start.value=selection.start;end.value=selection.end;for(const b of document.querySelectorAll('[data-range]'))b.setAttribute('aria-pressed',String(b.dataset.range===selection.preset));}
 function select(key){const item=presets.find(p=>p[0]===key);let a=key==='all'?min():key==='ytd'?max.slice(0,4)+'-01-01':subtractMonths(max,item[2]);selection={start:a<min()?min():a,end:max,preset:key};$('range-feedback').textContent='';sync();redraw();}
 for(const [key,label] of presets){const b=document.createElement('button');b.type='button';b.dataset.range=key;b.textContent=label;b.onclick=()=>select(key);document.querySelector('.range-presets').append(b);}
 function valid(d){return /^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T00:00:00Z'))&&iso(new Date(d+'T00:00:00Z'))===d;}
 $('range-form').onsubmit=e=>{e.preventDefault();const a=start.value,b=end.value;let message='';if(!valid(a)||!valid(b))message='시작일과 종료일을 모두 선택해 주세요.';else if(a>b)message='시작일은 종료일보다 늦을 수 없습니다.';else if(a<min()||b>max)message=`자료 조회 범위는 ${min()} ~ ${max}입니다.`;if(message){$('range-feedback').textContent=message;return;}selection={start:a,end:b,preset:'custom'};$('range-feedback').textContent='';sync();redraw();};
 $('range-reset').onclick=()=>select('all');
 const filter=rows=>rows.filter(p=>p.date>=selection.start&&p.date<=selection.end);
 function syncMode(cash){const next=cash?'cash':'futures';if(mode!==next){mode=next;if(selection.preset==='all')selection={start:min(),end:max,preset:'all'};else if(selection.start<min())selection={...selection,start:min()};sync();}
  $('range-source').textContent=cash?'현물은 선택 시작일 직전 0을 기준으로 매 거래일 순매수를 누적합니다.':'선물은 월물별 원래 누적값을 조회합니다. 시작일에 0으로 바꾸거나 다른 만기 누적을 합산하지 않습니다.';
  $('range-explanation').textContent=cash?'현물은 일별 순매수를 누적하며 선물 만기와 무관합니다. 1년은 직전 12개월, 올해는 1월 1일부터 자료 기준일까지입니다. 양 끝 날짜를 포함합니다.':'선물 과거 자료는 월물 종료 관측값이며 현재 주기는 일·주별 자료입니다. 선은 월물별 누적값 비교용이며 만기마다 누적을 새로 계산합니다. 결측·검증 제외 값은 연결하지 않습니다.';
  $('range-boundaries-title').textContent=cash?'거래일·원천 확인':'조회된 관측일 · 누적 주기 경계';
 }
 function captureCash(result,s){
  last={mode:'cash',selection:{...selection},state:{...s},...result};
  $('range-summary').replaceChildren();const p=document.createElement('p');p.textContent=`선택 ${selection.start} ~ ${selection.end} · 양 끝 포함`;$('range-summary').append(p);
  const q=document.createElement('p');q.textContent=result.sessions?`실제 거래일 ${result.actualStart} ~ ${result.actualEnd} · ${result.validSessions}/${result.sessions}일 확인 · ${CashView.ownerLabel(s.owner,s.cashScope)}`:'선택 기간에 거래일이 없습니다. 주말·공식 휴장일은 순매수 0원으로 만들지 않습니다.';$('range-summary').append(q);
  const d=document.createElement('p');d.id='range-delta';d.dataset.available=String(result.complete);d.textContent='선택 시작일 직전 0 기준 누적 순매수: '+CashView.won(result.total);$('range-summary').append(d);
  $('range-boundaries').replaceChildren();const note=document.createElement('p');note.textContent=`원천 ${cashData.market} · 원 단위 · 공식 거래일 달력 ${cashData.calendar.status} · ${result.missing.length}일 누락`;$('range-boundaries').append(note);
 }
 function capture(a,monthly,detail,s){
  last={mode:'futures',selection:{...selection},monthly,detail,state:{...s},active:a.active};
  const all=Array.from(new Map([...monthly,...detail].map(p=>[p.month+'|'+p.date,p])).values()).sort((a,b)=>a.date.localeCompare(b.date)),months=[...new Set(all.map(p=>p.month))],u=s.unit;
  const format=n=>u==='q'?n.toLocaleString('ko-KR')+'계약':(n/1e6).toLocaleString('ko-KR',{maximumFractionDigits:5})+'조 원';
  $('range-summary').replaceChildren();const p=document.createElement('p');p.textContent=`선택 ${selection.start} ~ ${selection.end} · 양 끝 포함`;$('range-summary').append(p);
  const q=document.createElement('p');q.textContent=all.length?`실제 관측 ${all[0].date} ~ ${all.at(-1).date} · 종료·현재 월물 ${monthly.length}개 / 현재 ${s.freq==='day'?'일':'주'}별 ${detail.length}개 · 누적 주기 ${months.length}개`:'해당 기간에 선물 관측 자료가 없습니다.';$('range-summary').append(q);
  const delta=document.createElement('p');delta.id='range-delta';const values=all.filter(p=>Number.isFinite(p[u]));if(months.length===1&&values.length>=2){delta.textContent=`같은 누적 주기 · 첫 관측값 → 마지막 관측값 차이: ${format(values.at(-1)[u]-values[0][u])} (${values[0].date} → ${values.at(-1).date})`;delta.dataset.available='true';}else{delta.textContent=months.length>1?'선물 누적 주기가 달라 구간 차이를 합산하지 않습니다.':'구간 차이: 확정 관측값이 2개 미만입니다.';delta.dataset.available='false';}$('range-summary').append(delta);
  const body=$('range-boundaries');body.replaceChildren();const note=document.createElement('p');note.textContent='선물은 직전 분기 만기 다음 거래일부터 누적합니다. 선은 월물별 누적값을 비교하며 만기마다 새로 계산합니다.';body.append(note);
  const list=document.createElement('ul');for(const month of months){const period=base.periods.find(p=>p.month===month),li=document.createElement('li');li.textContent=month+' 주기 · 시작 '+(period?.start||'자료 없음')+' / 만기 '+(period?.expiry||'자료 없음');li.dataset.month=month;if(period)li.dataset.resetDate=period.start;list.append(li);}body.append(list);
 }
 sync();return {filter,capture,captureCash,syncMode,getState:()=>last,get selection(){return {...selection};},set redraw(fn){redraw=fn;},subtractMonths};
})();

const OwnershipView=(()=>{
 const data=cashData.ownership,rows=data.rows,byDate=new Map(rows.map(r=>[r.date,r]));
 const enabled=s=>s.owner==='foreign'&&s.ownership!=='off';
 const at=date=>byDate.get(date)||null;
 const pct=n=>Number.isFinite(n)?n.toFixed(2)+'%':'미확인';
 const amount=value=>value==null?'미확인':(Number(value)/1e12).toLocaleString('ko-KR',{minimumFractionDigits:3,maximumFractionDigits:3})+'조 원';
 const decorate=(points,s)=>enabled(s)?points.map(p=>({...p,ownership:at(p.date),ownershipEnabled:true})):points;
 function stats(daily){
  const valid=daily.map(p=>({date:p.date,...at(p.date)})).filter(r=>Number.isFinite(r.pct));
  const missing=daily.filter(p=>!Number.isFinite(at(p.date)?.pct)).map(p=>p.date);
  return {first:valid[0]||null,last:valid.at(-1)||null,change:valid.length?valid.at(-1).pct-valid[0].pct:null,count:valid.length,expected:daily.length,missing,complete:daily.length>0&&!missing.length};
 }
 function pointText(p){
  if(!p)return '선택 기간에 거래일이 없습니다.';
  const row=p.ownership??at(p.date);
  return p.date+' · '+CashView.ownerLabel(p.owner,p.scope)+' 누적 '+CashView.won(p.cumWon)+' | 외국인 보유시총 비중 '+pct(row?.pct)+(row?' · 보유 시총 '+amount(row.foreign_market_cap_won)+' / 코스피 전체 '+amount(row.market_cap_won):' · 해당 거래일 원천 미확인');
 }
 function section(result,s,width,points){
  if(!enabled(s))return {html:'',plot:null};
  const info=stats(result.daily),W=Math.max(280,Math.round(width)),H=W<540?180:166,L=40,R=W-(s.overlay?54:15),T=24,B=H-28;
  const metric=(title,value,note)=>`<div><small>${title}</small><strong>${value}</strong><span>${note}</span></div>`;
  const summary=metric('기간 첫 유효일',pct(info.first?.pct),info.first?.date||'해당 거래일 없음')+metric('기간 마지막 유효일',pct(info.last?.pct),info.last?.date||'해당 거래일 없음')+metric('기간 비중 변화',Number.isFinite(info.change)?signed(info.change,2)+'%p':'미확인',`${info.count}/${info.expected}거래일 · 비중은 0으로 리셋하지 않음`);
  const values=points.map(p=>p.ownership?.pct).filter(Number.isFinite);
  let html='',plot=null;
  if(values.length){
   const scale=scaleBounds(values,4,false),x=i=>points.length===1?(L+R)/2:L+(R-L)*i/(points.length-1),y=v=>B-(v-scale.lo)*(B-T)/(scale.hi-scale.lo);
   const tx=(x,y,value,attrs={})=>svgTag('text',{x,y,'font-size':W<540?10:11,fill:'#71518a',...attrs},esc(value));
   let g=tx(L,13,'보유 시가총액 비중 (%)'),path='',started=false;
   for(let v=scale.lo;v<=scale.hi+scale.step/100;v+=scale.step){g+=svgTag('line',{x1:L,y1:y(v),x2:R,y2:y(v),stroke:'#e6e0ed','stroke-width':.8})+tx(L-5,y(v)+4,v.toFixed(Math.abs(scale.step)<1?2:1),{'text-anchor':'end'});}
   points.forEach((p,i)=>{const value=p.ownership?.pct;if(!Number.isFinite(value)){started=false;return;}path+=(started?' L':' M')+x(i).toFixed(2)+' '+y(value).toFixed(2);started=true;});
   g+=svgTag('path',{d:path,fill:'none',stroke:'#8156a6','stroke-width':2.4,'stroke-linejoin':'round','stroke-linecap':'round',class:'ownership-series'});
   points.forEach((p,i)=>{const r=p.ownership;if(Number.isFinite(r?.pct))g+=svgTag('circle',{cx:x(i),cy:y(r.pct),r:i===points.length-1?3.4:1.5,fill:'#8156a6','data-date':p.date,'data-ownership-pct':r.pct});});
   const n=Math.min(points.length,Math.max(2,Math.min(8,Math.floor((R-L)/70))));
   Array.from({length:n},(_,i)=>n===1?0:Math.round(i*(points.length-1)/(n-1))).forEach(i=>g+=tx(x(i),H-7,points[i].date,{'text-anchor':i===0?'start':i===points.length-1?'end':'middle',fill:'#506875'}));
   g+=svgTag('line',{id:'ownership-cursor',x1:R,y1:T,x2:R,y2:B,stroke:'#8156a6','stroke-dasharray':'2 3',opacity:0});
   html=svgTag('svg',{id:'ownership',class:'plot ownership-plot',viewBox:`0 0 ${W} ${H}`,role:'img',tabindex:0,'aria-label':`코스피 외국인 보유 시가총액 비중 · ${result.selection.start} ~ ${result.selection.end} · 퍼센트`},g);
   plot={list:points,left:L,right:R,W};
  }else html='<p class="empty-note">선택 기간에 확인 가능한 보유비중 자료가 없습니다.</p>';
  const warning=info.missing.length?`<p class="ownership-warning" role="alert">보유비중 ${info.missing.length}거래일 미확인: ${info.missing.join(', ')}. 비중 선은 누락에서 끊고, 채우거나 보간하지 않습니다. 첫·마지막 수치는 유효일 기준입니다.</p>`:'';
  return {html:`<section id="ownership-section" class="ownership-panel"><div class="bar"><h2>외국인 보유 시가총액 비중 · 같은 거래일 축</h2><span class="ownership-badge">금액 기준 · KRX 잠정치</span></div><div class="metrics ownership-metrics">${summary}</div><p class="ownership-note">보라색은 보유 시가총액의 비중(%)입니다. 위 청록색 누적 순매수(조 원)와 별도 축으로 비교합니다. 주·월 보기는 각 구간 마지막 거래일의 비중이며 평균·합계가 아닙니다.</p>${warning}${html}<output id="ownership-out">${esc(pointText(points.at(-1)))}</output><p class="ownership-note">비중 = 외국인 보유 시가총액 ÷ 코스피 전체 시가총액 × 100. ‘기타외국인 포함’ 순매수 토글과 무관하게 KRX의 같은 보유비중 시계열을 표시합니다. 두 차트에 마우스·터치·방향키로 같은 날짜를 확인할 수 있습니다.</p></section>`,plot,stats:info};
 }
 function source(s){
  if(s.owner!=='foreign')return '<p class="ownership-note">기관 수급 선택 중입니다. 외국인 보유비중 비교는 외국인 보기에서 확인하세요.</p>';
  const last=rows.at(-1);
  return `<p>보유비중 원천: KRX 외국인보유량 추이(MDCSTAT03601), 코스피(STK) · 시가총액의 MKTCAP_RTO 사용. 보유 시가총액 FORN_HD_MKTCAP / 전체 MKTCAP은 원 단위이며 주식수 비율 LIST_SHRS_RTO와 구분합니다. ${rows[0].date} ~ ${last.date}, ${rows.length.toLocaleString()}거래일.</p><p>${esc(data.timing)}. 가격 평가액·상장주식수 변화가 반영되는 보유 통계이며 누적 순매수와 같은 값이 아닙니다. 외국인/기타외국인 순매수 범위를 바꾸어도 이 비중은 재계산하지 않습니다.</p><p>보유 원천 최신 ${last.date} ${pct(last.pct)}. 이 문단은 원천 기준일이며 위 차트 요약은 선택한 기간 기준입니다.</p><p><a href="https://data.krx.co.kr/contents/MDC/MDI/outerLoader/index.cmd?screenId=MDCSTAT036" target="_blank" rel="noopener">KRX 외국인보유량 추이·시가총액 비중</a></p>`;
 }
 function bind(plots,s){
  if(s.unit!=='c'||!enabled(s)||!plots[1])return;
  const main=plots[0],own=plots[1];let focus=main.list.length-1;
  function pick(j,active){
   focus=Math.max(0,Math.min(main.list.length-1,j));
   for(const [id,p] of [['history',main],['ownership',own]]){
    const cursor=document.getElementById(id+'-cursor');if(!cursor)continue;
    const x=p.list.length===1?(p.left+p.right)/2:p.left+(p.right-p.left)*focus/(p.list.length-1);cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);cursor.setAttribute('opacity',active?'1':'0');
   }
   const point=main.list[focus];document.getElementById('history-out').textContent=CashView.pointText(point,s.overlay);document.getElementById('ownership-out').textContent=pointText(point);
  }
  for(const [id,p] of [['history',main],['ownership',own]]){
   const el=document.getElementById(id);if(!el)continue;
   el.onpointermove=el.onpointerdown=e=>{const box=el.getBoundingClientRect(),pos=(e.clientX-box.left)*p.W/box.width;pick(Math.round((pos-p.left)/(p.right-p.left)*(p.list.length-1)),true);};
   el.onpointerleave=e=>{if(e.pointerType!=='touch')pick(main.list.length-1,false);};
   el.onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();pick(e.key==='Home'?0:e.key==='End'?main.list.length-1:focus+(e.key==='ArrowRight'?1:-1),true);}};
  }
 }
 return {enabled,at,decorate,stats,pointText,section,source,bind,pct};
})();
window.OwnershipView=OwnershipView;
const CashView=(()=>{
 const rows=cashData.rows,byDate=new Map(rows.map(r=>[r.date,r])),first=rows[0].date,last=rows.at(-1).date;
 const expected=cashData.calendar.expected_sessions;
 const keyFor=(owner,scope)=>owner==='institution'?'institution':scope==='total'?'foreign':'foreign_registered';
 const ownerLabel=(owner,scope)=>owner==='institution'?'기관합계':scope==='total'?'외국인합계(기타외국인 포함)':'외국인(기타외국인 제외)';
 const won=n=>Number.isSafeInteger(n)?money(n/1e6):'자료 확인 불가';
 const trillion=n=>Number.isSafeInteger(n)?signed(n/1e12,3)+'조 원':'자료 확인 불가';
 function calculate(selection,owner='foreign',scope='registered',frequency='day'){
  const key=keyFor(owner,scope),dates=expected.filter(d=>d>=selection.start&&d<=selection.end);
  const outside=selection.start<first||selection.end>last,missing=[];let cumulative=0,knownTotal=0,valid=!outside;
  const daily=dates.map(date=>{
   const raw=byDate.get(date),flow=raw?.[key],ok=Number.isSafeInteger(flow);if(!ok){missing.push(date);valid=false;}
   if(ok){knownTotal+=flow;if(valid)cumulative+=flow;}
   if(!Number.isSafeInteger(knownTotal)||!Number.isSafeInteger(cumulative))throw Error('현물 누적 정수 범위 초과');
   const cumWon=valid?cumulative:null;
   return {date,month:'cash',cash:true,owner,scope,flowWon:ok?flow:null,periodFlowWon:ok?flow:null,cumWon,c:valid?cumWon/1e6:null,idx:Number.isFinite(cashData.index[date])?cashData.index[date]:null};
  });
  let points=daily;
  if(frequency!=='day'){
   const buckets=new Map();for(const p of daily){const key=frequency==='week'?weekKey(p.date):p.date.slice(0,7);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(p);}
   points=[...buckets.values()].map(group=>({...group.at(-1),periodStart:group[0].date,periodFlowWon:group.every(p=>Number.isSafeInteger(p.flowWon))?group.reduce((n,p)=>n+p.flowWon,0):null}));
  }
  const complete=!outside&&!missing.length,status=!dates.length?'EMPTY':complete?'COMPLETE':'INCOMPLETE';
  return {selection:{...selection},owner,scope,frequency,key,status,complete:status==='COMPLETE',outside,missing,daily,points,knownTotal,total:status==='COMPLETE'?cumulative:null,actualStart:daily[0]?.date??null,actualEnd:daily.at(-1)?.date??null,sessions:daily.length,validSessions:daily.filter(p=>Number.isSafeInteger(p.flowWon)).length};
 }
 function pointText(p,overlay){
  if(!p)return '선택 기간에 거래일 자료가 없습니다.';
  let text=p.date+' · '+ownerLabel(p.owner,p.scope)+' | 조회 시작 전 0 기준 누적 '+won(p.cumWon)+' | '+(p.periodStart?'표시 구간 순매수 ':'당일 순매수 ')+won(p.periodFlowWon);
  if(overlay)text+=' | 코스피200 종가 '+(Number.isFinite(p.idx)?price(p.idx)+' pt':'미확인');if(p.ownershipEnabled)text+=' | 외국인 보유시총 비중 '+OwnershipView.pct(p.ownership?.pct);return text;
 }
 function bandStats(result){
  if(!result.complete)return {available:false,reason:result.status==='EMPTY'?'선택 기간에 거래일이 없습니다.':'누락·범위 부족으로 밴드를 계산할 수 없습니다.'};
  const values=result.daily.map(p=>p.cumWon);
  if(values.length<2)return {available:false,reason:'2거래일 이상 있어야 밴드를 표시합니다.',count:values.length};
  const sorted=values.slice().sort((a,b)=>a-b),min=sorted[0],max=sorted.at(-1),last=values.at(-1);
  const quantile=p=>{const rank=(sorted.length-1)*p,lo=Math.floor(rank),hi=Math.ceil(rank);return sorted[lo]+(sorted[hi]-sorted[lo])*(rank-lo);};
  if(min===max)return {available:false,reason:'모든 누적값이 같아 밴드 폭이 없습니다.',count:values.length,min,max,last};
  const p5=quantile(.05),median=quantile(.5),p95=quantile(.95),position=(last-min)/(max-min)*100;
  return {available:true,count:values.length,min,max,last,p5,median,p95,position,relative:last<p5?'중앙 90% 밴드 하단보다 낮음':last>p95?'중앙 90% 밴드 상단보다 높음':'중앙 90% 밴드 안',firstDate:result.actualStart,lastDate:result.actualEnd};
 }
 function bandSvg(band,{L,R,y,layer}){
  if(!band?.available||band.mode==='off')return '';
  const yy=value=>y(value/1e12),width=R-L;
  if(layer==='background'){
   let html=svgTag('rect',{x:L,y:yy(band.max),width,height:yy(band.min)-yy(band.max),fill:band.mode==='full'?'#e8f0f4':'#f1f5f6',stroke:'#91a9b3','stroke-width':1,'stroke-dasharray':'3 4',class:'cash-band-full','data-min-won':band.min,'data-max-won':band.max});
   if(band.mode==='central')html+=svgTag('rect',{x:L,y:yy(band.p95),width,height:yy(band.p5)-yy(band.p95),fill:'#dceee6','fill-opacity':.8,class:'cash-band-central','data-p5-won':band.p5,'data-p95-won':band.p95});
   return html;
  }
  const line=(value,attrs)=>svgTag('line',{x1:L,y1:yy(value),x2:R,y2:yy(value),...attrs});
  const text=(value,label,attrs={})=>svgTag('text',{x:R-5,y:yy(value)-5,'font-size':10,'text-anchor':'end',fill:'#376958',...attrs},esc(label));
  let html='';
  if(band.mode==='central')for(const [value,label] of [[band.p5,'5%'],[band.p95,'95%']])html+=line(value,{stroke:'#619681','stroke-width':1.2,'stroke-dasharray':'5 4',class:'cash-band-percentile'})+text(value,label);
  html+=line(band.median,{stroke:'#4e7886','stroke-width':1,'stroke-dasharray':'2 4',class:'cash-band-median'})+text(band.median,'중앙값',{x:L+5,'text-anchor':'start'});
  html+=line(band.last,{stroke:'#126b7a','stroke-width':.8,'stroke-dasharray':'2 5',class:'cash-band-current'});
  return html;
 }
 function bandPanel(stats,mode){
  if(!stats.available)return `<div id="cash-band-info" class="cash-band-info" role="status">${esc(stats.reason)}</div>`;
  const percent=value=>(value-stats.min)/(stats.max-stats.min)*100;
  const exact=value=>Number.isFinite(value)?signed(value/1e12,3)+'조 원':'확인 불가';
  const title=mode==='off'?'밴드 숨김':mode==='full'?'전체 범위 박스':'중앙 90% 밴드 + 전체 범위 박스';
  return `<div id="cash-band-info" class="cash-band-info" data-count="${stats.count}" data-position="${stats.position}"><div class="cash-band-caption"><strong>${title}</strong><span>선택 기간의 일별 누적값 ${stats.count.toLocaleString()}개 · ${stats.firstDate} ~ ${stats.lastDate}</span></div><div class="cash-band-values"><span>최저 <strong>${exact(stats.min)}</strong></span><span>최고 <strong>${exact(stats.max)}</strong></span><span>중앙값 <strong>${exact(stats.median)}</strong></span><span>현재 위치 <strong>${stats.position.toFixed(1)}%</strong></span></div><div class="cash-position" role="meter" aria-label="선택 기간 최저에서 최고 사이 현재 위치" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${stats.position}" aria-valuetext="${stats.position.toFixed(1)}% · ${stats.relative}"><span class="cash-position-central" style="left:${percent(stats.p5)}%;width:${percent(stats.p95)-percent(stats.p5)}%"></span><span class="cash-position-median" style="left:${percent(stats.median)}%"></span><span class="cash-position-current" style="left:${stats.position}%"></span></div><p>중앙 90%: ${exact(stats.p5)} ~ ${exact(stats.p95)} · 현재 ${stats.relative}</p><p class="cash-band-limit">선택 기간 누적값의 분포입니다. 평균선이나 매수·매도 여력을 뜻하지 않으며, 기간·주체·외국인 범위가 바뀌면 다시 계산합니다.</p></div>`;
 }
 function draw(s,width){
  const result=calculate(FlowRange.selection,s.owner,s.cashScope,s.cashFreq);FlowRange.captureCash(result,s);
  const selected=result.selection,name=ownerLabel(s.owner,s.cashScope),frequency={day:'일별',week:'주별',month:'월별'}[s.cashFreq];
  const pressed=(g,k,text)=>`<button type="button" data-group="${g}" data-value="${k}" aria-pressed="${s[g]===k}">${text}</button>`;
  const controls=(label,html)=>`<div class="controls" role="group" aria-label="${label}">${html}</div>`;
  const investors=controls('투자자',pressed('owner','foreign','외국인')+pressed('owner','institution','기관'));
  const units=controls('표시 지표',pressed('unit','v','선물 금액')+pressed('unit','q','계약 수')+pressed('unit','c','현물 금액'));
  const frequencies=controls('현물 표시 간격',pressed('cashFreq','day','일별')+pressed('cashFreq','week','주별')+pressed('cashFreq','month','월별'));
  const scope=s.owner==='foreign'?controls('외국인 범위',pressed('cashScope','registered','외국인')+pressed('cashScope','total','기타외국인 포함')):'';
  const metric=(label,value,note,id='')=>`<div${id?` id="${id}"`:''}><small>${label}</small><strong>${value}</strong><span>${note}</span></div>`;
  const lastPoint=result.daily.at(-1),periodNote=result.sessions?`${result.actualStart} ~ ${result.actualEnd} · ${result.validSessions}/${result.sessions}거래일`:'해당 기간 거래일 없음';
  const summary=`<header><div class="bar"><h1>코스피 ${s.owner==='foreign'?'외국인':'기관'} 현물 누적 순매수</h1>${investors}</div><p class="subtitle">${selected.start} ~ ${selected.end} · ${esc(name)} · KRX 유가증권시장 주식</p><div class="metrics">${metric('선택 기간 순매수 합계',won(result.total),'선택 시작일 직전 0 기준','cash-total')}${metric('구간 마지막 거래일 순매수',lastPoint?won(lastPoint.flowWon):'해당 거래일 없음',lastPoint?.date??'—','cash-last-flow')}${metric('실제 반영 거래일',result.sessions?`${result.validSessions} / ${result.sessions}일`:'0일',periodNote,'cash-session-count')}</div></header>`;
  const end=selected.end,oneYear=calculate({start:FlowRange.subtractMonths(end,12),end},s.owner,s.cashScope),year=calculate({start:end.slice(0,4)+'-01-01',end},s.owner,s.cashScope);
  const comparison=`<section class="cash-comparison"><h2>종료일 ${end} 기준 기간 비교</h2><div class="metrics">${metric('최근 1년',won(oneYear.total),oneYear.selection.start+' ~ '+end,'cash-one-year')}${metric('올해',won(year.total),year.selection.start+' ~ '+end,'cash-this-year')}${metric('집계 범위',esc(name),'기관은 기관합계 · 금액은 원 자료에서 계산')}</div></section>`;
  const warn=result.status==='INCOMPLETE'?`<p class="cash-warning" role="alert">선택 기간 자료가 불완전합니다. ${result.outside?'원천 기간 밖이 포함됩니다. ':''}${result.missing.length?'확인되지 않은 거래일 '+result.missing.join(', '):''} 누적선과 합계는 확인 불가로 표시합니다.</p>`:result.status==='EMPTY'?'<p class="empty-note" role="status">선택한 기간에는 거래일이 없습니다. 검증된 주말·휴장일이며 순매수 0원으로 표시하지 않습니다.</p>':'';
  const stats=bandStats(result),bandMode=s.cashBand||'central';
  const points=OwnershipView.decorate(result.points,s),ownership=OwnershipView.section(result,s,width,points);
  const ownershipControls=s.owner==='foreign'?controls('외국인 보유 시가총액 비중',pressed('ownership','on','보유비중 표시')+pressed('ownership','off','비중 숨김')):'';
  const bandControls=controls('현물 밴드',pressed('cashBand','central','중앙 90%')+pressed('cashBand','full','최저~최고')+pressed('cashBand','off','밴드 숨김'));
  const plot=chart(points,'c',s.overlay,width,'history',false,'cash',null,{...stats,mode:bandMode});
  plot.html=plot.html.replace(/aria-label="[^"]*"/,`aria-label="${esc(frequency+' '+name+' 현물 누적 순매수 · '+selected.start+' ~ '+selected.end+(s.overlay?' · 코스피200 종가 겹쳐보기':''))}"`);
  const legends='<span class="legend flow">코스피 현물 누적 순매수 · 왼쪽(조 원)</span>'+(s.overlay?'<span class="legend index">코스피200 종가 · 오른쪽(pt)</span>':'');
  const chartHtml=`<section id="cash-chart-section"><div class="bar"><h2>${frequency} 누적 순매수 · 선택 기간</h2>${units}</div><div class="cash-tools">${scope}${frequencies}<label class="overlay"><input type="checkbox" data-overlay ${s.overlay?'checked':''}> 코스피200 종가 겹쳐보기</label>${bandControls}${ownershipControls}</div><p class="note">첫 거래일부터 일별 순매수를 한 번씩 더합니다. 주별·월별은 같은 누적선의 마지막 거래일 값만 표시합니다.</p><div class="legends">${legends}</div>${warn}${plot.html}<output id="history-out" data-cumulative-won="${result.total??''}">${esc(pointText(plot.list.at(-1),s.overlay))}</output>${bandPanel(stats,bandMode)}<p class="cash-basis">금액 단위: 원 → 차트 조 원. 현물은 보유 잔고가 아닌 기간 순매수 누계입니다. 수급은 코스피 전체 주식, 지수는 코스피200 현물입니다.</p></section>`;
  const table=`<section><details><summary>${frequency} 수치와 원천 확인 (${result.points.length.toLocaleString()}행)</summary><p>선택 ${selected.start} ~ ${selected.end} · 양 끝 포함 · ${esc(name)} · 누락 시 이후 누적을 임의로 이어 붙이지 않습니다.</p><div class="scroll"><table id="cash-table"><thead><tr><th>실제 거래일</th><th>${s.cashFreq==='day'?'당일':s.cashFreq==='week'?'주간':'월간'} 순매수 (원)</th><th>조회 시작 전 0 기준 누적 (원)</th><th>코스피200 종가 (pt)</th>${OwnershipView.enabled(s)?'<th>외국인 보유시총 비중 (%)</th>':''}</tr></thead><tbody>${result.points.map(p=>`<tr data-date="${p.date}"><td>${p.date}</td><td>${Number.isSafeInteger(p.periodFlowWon)?p.periodFlowWon.toLocaleString('ko-KR'):'확인 불가'}</td><td>${Number.isSafeInteger(p.cumWon)?p.cumWon.toLocaleString('ko-KR'):'확인 불가'}</td><td>${Number.isFinite(p.idx)?price(p.idx):'미확인'}</td>${OwnershipView.enabled(s)?`<td>${OwnershipView.pct(OwnershipView.at(p.date)?.pct)}</td>`:''}</tr>`).join('')}</tbody></table></div></details></section>`;
  const endYear=end.slice(0,4),ytd=calculate({start:endYear+'-01-01',end},'foreign','registered'),totalYtd=calculate({start:endYear+'-01-01',end},'foreign','total');
  const source=`<section class="cash-source"><h2>원천과 계산 기준</h2><p>한국거래소 투자자별 거래실적 일별추이 · 유가증권시장(STK) · 거래대금 순매수 · ETF·ETN·ELW 제외 · 원 단위. 자료 ${first} ~ ${last}, ${rows.length.toLocaleString()}거래일. 공식 거래일 달력 대조: ${cashData.calendar.status==='PASS'?'누락 0일':'누락 확인 필요'}.</p><p>외국인 기본값은 기타외국인을 제외한 외국인입니다. ‘기타외국인 포함’은 외국인+기타외국인 합계입니다. 기관은 금융투자·보험·투신·사모·은행·기타금융·연기금의 합계입니다.</p><p>${endYear}년 합계 구분: 외국인 ${trillion(ytd.total)} / 기타외국인 포함 ${trillion(totalYtd.total)}. </p><p>일별 매수대금−매도대금을 선택 시작일부터 누적합니다. 선물 만기·분기 리셋과 월물별 밴드는 현물 계산에 사용하지 않습니다. 주말·공식 휴장일은 제외하고, 거래일 자료 누락은 0으로 채우거나 보간하지 않습니다.</p><p>코스피200 종가도 한국거래소 일별 지수이며 같은 거래일에만 정렬합니다. 실시간 시세와 수급 유입 확률을 뜻하지 않습니다.</p><p><a href="https://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020301" target="_blank" rel="noopener">KRX 투자자별 거래실적</a> · <a href="https://open.krx.co.kr/contents/MKD/01/0110/01100305/MKD01100305.jsp" target="_blank" rel="noopener">KRX 거래일 달력</a></p>${OwnershipView.source(s)}</section>`;
  return {html:summary+comparison+`<div id="cash-ownership-comparison">${chartHtml}${ownership.html}</div>`+table+source,charts:ownership.plot?[plot,ownership.plot]:[plot]};
 }
 return {calculate,draw,pointText,bandStats,bandSvg,ownerLabel,won,first,last,latestFlow(owner,scope='registered'){return byDate.get(last)?.[keyFor(owner,scope)]??null;}};
})();
window.CashView=CashView;
function drawPeriod(base,comp,s,width){
 if(s.unit==='c')return CashView.draw(s,width);
 const a=series(base,comp,s.owner,s.unit),p=a.now;if(!p)throw Error('누적 자료 없음');
 const u=s.unit, useDays=s.freq==='day', lastDate=p.date;
 const freq=useDays?'일별':'주별',n=s.owner==='foreign'?'외국인':'기관';
 const live=a.shot&&u==='v'?{month:a.active,date:a.shot.observedAt.slice(0,10),v:a.shot.netEok*100,live:true,moneyStatus:'장중 '+a.shot.observedAt.slice(11,16),idx:null}:null;
 let monthly=a.months.slice();if(live)monthly.push(live);
 let detail=useDays?a.days.slice():groupWeeks([
  ...a.weeks.filter(w=>!a.days.some(d=>weekKey(d.date)===weekKey(w.date))),
  ...FlowRange.filter(a.days)
 ].sort((x,y)=>x.date.localeCompare(y.date)));if(live)detail.push(live);
 monthly=FlowRange.filter(monthly);detail=FlowRange.filter(detail);
 FlowRange.capture(a,monthly,detail,s);
 const band=bandFor(a.history,u,s.band);
 const chart1=chart(monthly,u,s.overlay,width,'history',true,s.freq,band);
 const chart2=chart(detail,u,s.overlay,width,'current',false,s.freq,band);
 const valid=a.history.map(p=>p[u]).filter(Number.isFinite).map(v=>u==='q'?v:v/1e6);
 const inBand=band?valid.filter(v=>v>=band[0]&&v<=band[1]).length:0;
 const bounds=u==='q'?'±5만 계약':u==='v'||s.band==='fixed'?'±5조 원':band?signed(band[0],2)+' ~ '+signed(band[1],2)+'조 원 (5~95백분위)':'자료 부족';
 const bandNote=(u==='c'?'코스피 '+n+' 현물 · ':'')+'음영 '+bounds+(band?' · 만기 종료 '+valid.length+'개 중 '+inBand+'개가 밴드 안에서 마감':'');
 const refNote=u==='q'&&s.owner==='institution'?' · 빈 원은 추가 검증이 필요한 20개 월물로, 밴드 통계에서 제외':'';
 const pressed=(g,k,caption)=>'<button type="button" data-group="'+g+'" data-value="'+k+'" aria-pressed="'+String(s[g]===k)+'">'+caption+'</button>';
 const controller=(owner,opts)=>'<div class="controls" role="group" aria-label="'+esc(owner)+'">'+opts+'</div>';
 const labelsLine='<span class="legend flow">누적 순매수 · 왼쪽</span>'+(s.overlay?'<span class="legend index">코스피200 종가 · 오른쪽</span>':'');
 const overlay='<label class="overlay"><input type="checkbox" data-overlay '+(s.overlay?'checked':'')+'> 코스피200 종가 겹쳐보기</label>';
 const ucontrols=pressed('unit','v','선물 금액')+pressed('unit','q','계약 수')+pressed('unit','c','현물 금액');

 const metric=(t,c,d)=>'<div><small>'+t+'</small><strong>'+c+'</strong><span>'+d+'</span></div>';
 const most=a.shot?a.shot.netEok*100:p.v;
 const hdr='<header><div class="bar"><h1>코스피200 '+n+' 누적 수급</h1>'+controller('투자자',pressed('owner','foreign','외국인')+pressed('owner','institution','기관'))+'</div><p class="subtitle">'+monthName(a.active)+' · '+a.start+' ~ '+lastDate+' 마감</p><div class="metrics">'+metric('선물 누적 순매수',money(most),a.shot?a.shot.observedAt.slice(0,16).replace('T',' ')+' 장중':p.moneyStatus)+metric('선물 누적 계약 수',val(p.q,'q'),lastDate+' '+(p.confirmed?'KRX 확정':'마감자료 잠정'))+metric('최근 거래일 코스피 현물 순매수',CashView.won(CashView.latestFlow(s.owner)),cashData.as_of+' · '+(s.owner==='foreign'?'기타외국인 제외':'기관합계'))+'</div></header>';
 const mkSection=(title,controls,note,ch,id)=>'<section><div class="bar"><h2>'+title+'</h2>'+controls+'</div><p class="note">'+note+'</p><div class="legends">'+labelsLine+'</div>'+ch.html+'<output id="'+id+'-out">'+esc(chartDetails(ch.list.at(-1),u,s.overlay))+'</output></section>';
 const hist=mkSection('월물별 누적 순매수 · 선택 기간',controller('표시 지표',ucontrols),bandNote+refNote,chart1,'history');
 const previousWeek=a.weeks.filter(w=>weekKey(w.date)<weekKey(p.date)).at(-1);
 const weekChange=previousWeek&&Number.isFinite(p[u])&&Number.isFinite(previousWeek[u])?' · 직전 주 마감('+previousWeek.date+') 대비 '+val(p[u]-previousWeek[u],u):'';
 const detailSection=mkSection(monthName(a.active)+' · '+freq+' 누적',controller('시간 단위',pressed('freq','week','주별')+pressed('freq','day','일별')),(useDays?'매 거래일 마감 기준 · 직전 만기 다음 거래일부터 누적':'선택 기간 안의 각 주 마지막 관측일 · 주 중간까지 선택하면 그날의 원래 누적값')+' · 최신 주 대비 요약은 전체 원자료 기준'+weekChange,chart2,'current');
 const link='<a href="kospi200-foreign-futures-20261124.xlsx" download>외국인 선물 10년 원자료 엑셀</a>';
 const notes='<section><details><summary>선물 월물별 수치와 집계 기준</summary><p>선물은 직전 분기 만기 다음 거래일부터 코스피200 일반선물 전 결제월의 순매수를 누적합니다. 과거 만기 종료값과 진행 중인 현재 주기를 구분하며 서로 합산하지 않습니다. 현물 보기에서는 별도의 KRX 일별 자료를 조회 기간 시작 전 0 기준으로 누적합니다.</p><p>'+(s.owner==='institution'?'과거 기관 계약 수 20개 월물은 추가 검증이 필요한 참고 값이며 밴드와 실선에서 제외합니다.':'금액·계약 수는 기존 KRX 확정 앵커를 유지합니다. 2017년 3월 27일 거래승수는 50만 원에서 25만 원으로 변경됐습니다.')+'</p><div class="scroll"><table><thead><tr><th>월물</th><th>상태</th><th>기준일</th><th>선물 (조 원)</th><th>선물 (계약)</th><th>코스피200 (pt)</th></tr></thead><tbody>'+monthly.slice().reverse().map(z=>'<tr><td>'+monthName(z.month)+'</td><td>'+(z.done?'만기 종료':'진행 주기')+'</td><td>'+z.date+'</td><td>'+signed(z.v/1e6,3)+'</td><td>'+(!Number.isFinite(z.q)?signed(z.qr)+' (참고)':signed(z.q))+'</td><td>'+(Number.isFinite(z.idx)?price(z.idx):'—')+'</td></tr>').join('')+'</tbody></table></div><p>'+link+'</p></details></section>';
 const officialLine=s.owner==='foreign'&&a.official?'<small>최근 KRX 확정 · '+a.official.through+' · '+money(a.official.netMillion)+' · '+val(a.official.contracts,'q')+'</small>':'';
 return {html:hdr+'<p class="latest-note">상단 수치는 원자료 최신 마감 요약입니다. 아래 차트와 표에만 선택한 조회 기간을 적용합니다.</p><div class="settings">'+overlay+officialLine+'</div>'+hist+detailSection+notes,charts:[chart1,chart2]};
}
return {range:FlowRange,periods:base.periods,draw:(state,width)=>drawPeriod(base,comp,state,width)};
};
