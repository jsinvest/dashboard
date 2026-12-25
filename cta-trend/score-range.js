(()=>{
 'use strict';let band=13;
 const scoreWeekKey=iso=>Math.floor((Date.parse(iso+'T00:00:00Z')-Date.UTC(1970,0,5))/604800000);
 const el=id=>document.getElementById(id),f=(n,p=1)=>Number(n).toLocaleString('ko-KR',{minimumFractionDigits:p,maximumFractionDigits:p}),signed=n=>(n>0?'+':'')+f(n);
 function windowRows(rows,n,anchor){const end=scoreWeekKey(anchor);return rows.filter(r=>scoreWeekKey(r[0])<=end&&scoreWeekKey(r[0])>end-n);}
 function scoreStats(rows,n,anchor){
  const selected=windowRows(rows,n,anchor);if(!selected.length)return {status:'empty',count:0,required:n,normalized:null,percent:null};
  const low=Math.min(...selected.map(r=>r[5])),high=Math.max(...selected.map(r=>r[5])),raw=selected.at(-1)[5],span=high-low;
  const status=selected.length<n?'insufficient':span===0?'constant':'ok';
  const normalized=status==='ok'?(raw-low)/span*200-100:null;
  const percent=normalized===null?null:(normalized+100)/2;
  return {status,required:n,count:selected.length,start:selected[0][0],end:selected.at(-1)[0],low,high,mid:(low+high)/2,raw,normalized,percent};
 }
 if(typeof module==='object'&&module.exports){module.exports={scoreStats,windowRows};return;}
 function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
 function renderCard(n,m){
  const card=el('sb-card-'+n);card.classList.toggle('is-active',band===n);card.replaceChildren();
  card.append(node('h3','',`${n===13?'3개월':'6개월'} · ${n}주 환산`));
  const values=node('div','sb-values');values.append(node('b','sb-score',m.normalized===null?'표시 불가':signed(m.normalized)+'점'),node('span','sb-percent',m.percent===null?'':f(m.percent)+'%'));card.append(values);
  card.append(node('p','sb-explain',m.status==='ok'?'원점수의 해당 기간 내 상대 위치':m.status==='constant'?'구간 최저·최고 원점수가 같아 계산하지 않습니다.':`완료 주봉 ${m.count}/${n}개 · 자료 부족`));
  const track=node('div','sb-track');
  if(m.percent!==null){const fill=node('i','sb-fill'),pin=node('i','sb-pin');fill.style.width=m.percent+'%';pin.style.left=m.percent+'%';track.append(fill,pin);track.setAttribute('role','meter');track.setAttribute('aria-valuemin','-100');track.setAttribute('aria-valuemax','100');track.setAttribute('aria-valuenow',String(m.normalized));track.setAttribute('aria-valuetext',signed(m.normalized)+'점, 범위 내 위치 '+f(m.percent)+'%');}
  card.append(track);const axis=node('div','sb-axis');axis.append(node('span','','−100'),node('span','','0'),node('span','','+100'));card.append(axis);
  const bounds=node('div','sb-bounds');for(const [label,value] of [['최저 원점수',m.low],['중앙 원점수',m.mid],['최고 원점수',m.high]]){const p=node('p','');p.append(node('small','',label),node('strong','',Number.isFinite(value)?signed(value):'—'));bounds.append(p);}card.append(bounds);
  card.append(node('p','sb-dates',m.end?`${m.start} ~ ${m.end} · ${m.count}개 마감 주봉`:'조회 가능한 자료 없음'));
 }
 function renderScores(rows){
  const anchor=visible.at(-1)?.[0];if(!anchor)return;
  const last=rows.at(-1),raw=visible.at(-1)[5],historical=anchor!==last[0];
  el('sb-basis').textContent=`${names[market]} · 기준 ${anchor} 마감 · 원점수 ${signed(raw)}점`;
  el('sb-latest').textContent=`전체 자료 최신 ${last[0]} · 원점수 ${signed(last[5])}점 · ${rows.length}주`;
  el('sb-past').hidden=!historical;el('sb-past').textContent=`과거 조회 중: 두 기간 모두 ${anchor}를 끝점으로 계산합니다. 이후 자료는 포함하지 않습니다.`;
  for(const n of [13,26])renderCard(n,scoreStats(rows,n,anchor));
  for(const button of document.querySelectorAll('button[data-score-box]'))button.setAttribute('aria-pressed',String(Number(button.dataset.scoreBox)===band));
  drawOverlay(rows,anchor);
 }
 function drawOverlay(rows,anchor){
  const svg=el('chart');svg.querySelectorAll('[data-score-overlay]').forEach(n=>n.remove());
  if(!band){el('sb-caption').textContent='원점수 선 · 박스 표시 끔 · 현물 주봉은 원래대로 표시합니다.';return;}
  const m=scoreStats(rows,band,anchor);
  if(m.status!=='ok'){el('sb-caption').textContent=`${band===13?'3개월':'6개월'} 박스 표시 불가 · ${m.status==='constant'?'최저=최고 원점수':`완료 주봉 ${m.count}/${band}개`}`;return;}
  const partial=m.start<visible[0][0];
  el('sb-caption').textContent=`CTA ${band===13?'3개월':'6개월'} 원점수 박스 · ${m.start} ~ ${m.end} · 최저 ${signed(m.low)} / 중앙 ${signed(m.mid)} / 최고 ${signed(m.high)}${partial?' · 차트에는 기간 일부만 표시 중':''}`;
  const make=(tag,a,text)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(a))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;};
  const x1=Math.max(geometry.left,geometry.x([m.start])-geometry.space/2),x2=Math.min(geometry.right,geometry.x([m.end])+geometry.space/2),y=geometry.sy,color=band===13?'#3e6c9f':'#7662a5';
  const bg=make('g',{'data-score-overlay':'background','pointer-events':'none'});bg.append(make('rect',{x:x1,y:y(m.high),width:Math.max(0,x2-x1),height:Math.max(0,y(m.low)-y(m.high)),fill:color,'fill-opacity':'.055'}));svg.insertBefore(bg,svg.firstChild);
  const fg=make('g',{'data-score-overlay':'levels','pointer-events':'none'});
  for(const [value,dash,width] of [[m.low,'',1],[m.high,'',1],[m.mid,'3 5',1],[m.raw,'8 5',1.6]])fg.append(make('line',{x1,x2,y1:y(value),y2:y(value),stroke:color,'stroke-width':width,'stroke-dasharray':dash,'stroke-opacity':value===m.raw?'.9':'.6'}));
  fg.append(make('text',{x:x2-6,y:Math.max(42,Math.min(136,y(m.raw)-6)),'text-anchor':'end',class:'sb-overlay-text','paint-order':'stroke',stroke:'white','stroke-width':4,fill:color},`기준 원점수 ${signed(m.raw)} · ${band===13?'3개월':'6개월'} 환산 ${signed(m.normalized)}`));svg.insertBefore(fg,svg.querySelector('#cursor'));
 }
 const baseDraw=draw;
 window.CtaScoreBox={scoreStats,windowRows,getState:()=>({market,band,anchor:visible.at(-1)?.[0],three:scoreStats(data[market].weeks,13,visible.at(-1)?.[0]),six:scoreStats(data[market].weeks,26,visible.at(-1)?.[0])}),axisExtent:(rows,current)=>{if(!band||!current.length)return [];const m=scoreStats(rows,band,current.at(-1)[0]);return m.status==='ok'?[m.low,m.high]:[];}};
 draw=function(rows){baseDraw(rows);renderScores(rows);};
 for(const button of document.querySelectorAll('button[data-score-box]'))button.onclick=()=>{
  const anchor=visible.at(-1)[0];band=Number(button.dataset.scoreBox);
  const m=band?scoreStats(data[market].weeks,band,anchor):null;
  if(m?.status==='ok'&&m.start<visible[0][0]){customRanges[market]=null;range=band;offset=weekKey(data[market].weeks.at(-1)[0])-weekKey(anchor);render();setDateInputs();}else render();
 };
 render();
})();
