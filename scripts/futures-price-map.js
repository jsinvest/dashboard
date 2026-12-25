/* Same-contract, dated OHLC only. No synthetic bars or continuous-contract joins. */
(function(root){
  const monthNames=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const ensure=(ok,message)=>{if(!ok)throw Error(message);};
  function parseDaily(csv,data,source,file){
    ensure(source.as_of===data.as_of&&source.contract===data.futures_contract&&source.code===data.contract_code,'원천 날짜·월물 불일치');
    ensure(data.data_validation?.ready_for_editorial_review&&source.checks?.ready_for_editorial_review,'원천 검증 미완료');
    ensure(data.session_references?.regular?.is_final===true,'정규장 종가 미확정');
    const month=Number(data.futures_contract.slice(-2)),day=data.as_of.replaceAll('-','');
    ensure(file===`futures_${monthNames[month-1]}_daily_${day}.csv`||file===`futures_${data.futures_contract.slice(1)}_daily_${day}.csv`,'일봉 파일 월물·날짜 불일치');
    const lines=csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/),headers=lines.shift().split(',');
    ensure(['timestamp','open','high','low','close'].every(k=>headers.includes(k)),'일봉 열 누락');
    const seen=new Set();let prior='';
    const bars=lines.map(line=>{
      const cols=line.split(','),get=k=>cols[headers.indexOf(k)],date=get('timestamp');
      ensure(/^\d{4}-\d{2}-\d{2}$/.test(date)&&date<=data.as_of&&date>prior&&!seen.has(date),'일봉 날짜·순서·중복 오류');
      seen.add(date);prior=date;
      const b={date,...Object.fromEntries(['open','high','low','close'].map(k=>[k,Number(get(k))]))};
      ensure(['open','high','low','close'].every(k=>get(k)?.trim()&&Number.isFinite(b[k])&&b[k]>0&&Math.abs(b[k]*20-Math.round(b[k]*20))<1e-6),'일봉 가격 결측·단위 오류');
      ensure(b.low<=Math.min(b.open,b.close)&&Math.max(b.open,b.close)<=b.high,'일봉 OHLC 모순');return b;
    });
    ensure(bars.length>=2,'일봉 표본 부족');
    const last=bars.at(-1),regular=data.session_references.regular;
    ensure(last.date===data.as_of&&['open','high','low','close'].every(k=>last[k]===Number(regular[k]))&&last.close===Number(data.current_price),'종가·일봉 기준 불일치');
    return {status:'READY',bars,contract:data.futures_contract,code:data.contract_code,as_of:data.as_of,file,source:'키움 일봉 · 공개 검토 원자료',time:`${data.as_of} KST`,total:bars.length};
  }
  function extendHistory(doc,data,source,series){
    ensure(doc.schema==='futures-price-history-v1'&&doc.source_validated===true&&/^[a-f0-9]{64}$/.test(doc.source_sha256),'차트 원천 검증 누락');
    ensure(doc.as_of===data.as_of&&doc.contract===data.futures_contract&&doc.code===data.contract_code,'차트 날짜·월물 불일치');
    ensure(Array.isArray(doc.bars)&&doc.bars.length>=2&&doc.bars.length<=60,'차트 봉 수 오류');
    ensure(doc.bars.every(b=>Number.isInteger(b.volume)&&b.volume>0),'무거래 봉 사용 금지');
    const csv='timestamp,open,high,low,close\n'+doc.bars.map(b=>[b.date,b.open,b.high,b.low,b.close].join(',')).join('\n');
    const result=parseDaily(csv,data,source,series.file),byDate=new Map(result.bars.map(b=>[b.date,b]));
    ensure(series.bars.slice(-60).every(b=>byDate.has(b.date)&&['open','high','low','close'].every(k=>byDate.get(b.date)[k]===b[k])),'기존 검증 일봉과 충돌');
    return {...result,historyFile:`futures_price_history_${data.futures_contract}_${data.as_of.replaceAll('-','')}.json`,source:doc.source,sourceSha:doc.source_sha256};
  }
  async function load(data){
    try{
      const day=data.as_of.replaceAll('-',''),month=Number(data.futures_contract.slice(-2));
      const files=(data.downloads||[]).map(x=>x.file);
      const file=files.find(f=>f===`futures_${monthNames[month-1]}_daily_${day}.csv`||f===`futures_${data.futures_contract.slice(1)}_daily_${day}.csv`);
      const sourceFile=files.find(f=>f===`futures_source_summary_${day}.json`);
      ensure(file&&sourceFile,'같은 판의 일봉·원천 요약 미확보');
      const read=async name=>{const r=await fetch('supply-zone/'+name+'?v='+encodeURIComponent(data.generated_at),{cache:'no-store',signal:AbortSignal.timeout(12000)});ensure(r.ok,'일봉 원천 조회 실패');return r;};
      const [prices,source]=await Promise.all([read(file),read(sourceFile)]);
      const sourceData=await source.json(),series=parseDaily(await prices.text(),data,sourceData,file);
      const historyFile=`futures_price_history_${data.futures_contract}_${day}.json`;
      const response=await fetch('supply-zone/'+historyFile+'?v='+encodeURIComponent(data.generated_at),{cache:'no-store',signal:AbortSignal.timeout(12000)});
      if(response.status===404)return {...series,historyNote:'60일 전용 원천 미확보 · 같은 판의 검증 일봉만 표시'};
      ensure(response.ok,'60일 원천 조회 실패');
      return extendHistory(await response.json(),data,sourceData,series);
    }catch(e){return {status:'UNAVAILABLE',reason:e.message};}
  }
  function geometry(bars,zones,reference,width,height){
    const mobile=width<600,left=mobile?42:62,right=mobile?width-130:width-250,top=24,bottom=height-34;
    const values=[reference,...bars.flatMap(b=>[b.low,b.high]),...zones.flatMap(z=>[z.bounds.low,z.bounds.high])];
    const lo=Math.min(...values),hi=Math.max(...values),pad=Math.max((hi-lo)*.09,1),low=lo-pad,high=hi+pad;
    return {left,right,top,bottom,low,high,y:p=>top+(high-p)/(high-low)*(bottom-top),x:i=>left+(i+.5)*(right-left)/bars.length};
  }
  function labels(items,y,min,max,gap){
    const a=items.map(z=>({...z,target:y((z.bounds.low+z.bounds.high)/2)})).sort((a,b)=>a.target-b.target);
    a.forEach((z,i)=>z.labelY=Math.max(z.target,i?a[i-1].labelY+gap:min));
    if(a.length&&a.at(-1).labelY>max){a.at(-1).labelY=max;for(let i=a.length-2;i>=0;i--)a[i].labelY=Math.min(a[i].labelY,a[i+1].labelY-gap);}
    return a;
  }
  function render(series,current,supports,resistances,reference){
    const esc=root.escapeHtml;
    if(series.status!=='READY')return `<section class="futures-price-overlay"><b>현재가 기준 지지·저항 가격지도</b><p>실제 선물 차트 표시 보류: ${esc(series.reason)}. 아래 기존 가격대 근거를 확인해 주세요.</p></section>`;
    const zones=[...supports.filter(z=>z.bounds).slice(0,3).map((z,i)=>({...z,key:'S'+(i+1),title:'지지 '+(i+1)})),...resistances.filter(z=>z.bounds).slice(0,3).map((z,i)=>({...z,key:'R'+(i+1),title:'저항 '+(i+1)}))];
    if(current?.bounds)zones.push({...current,key:'P',title:'현재 구간'});
    const cls=z=>z.side==='current'?'pivot':root.supplyMapStrengthClass(z.level)==='activity'?'activity':z.side;
    const number=p=>Number(p).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:3,useGrouping:false}),range=z=>z.bounds.low===z.bounds.high?number(z.bounds.low):`${number(z.bounds.low)}~${number(z.bounds.high)}`;
    let shown=series.bars;
    const svg=(width,height)=>{
      const mobile=width<600,g=geometry(shown,zones,reference,width,height),{left,right,top,bottom,x,y}=g;
      const ticks=Array.from({length:7},(_,i)=>{const p=g.high-(g.high-g.low)*i/6,cy=y(p);return `<line class="fp-grid" x1="${left}" x2="${right}" y1="${cy}" y2="${cy}"/><text class="fp-axis" x="${left-6}" y="${cy+4}" text-anchor="end">${p.toFixed(1)}</text>`;}).join('');
      const bands=zones.map(z=>`<g class="fp-zone ${cls(z)} ${root.supplyMapStrengthClass(z.level)}" data-low="${z.bounds.low}" data-high="${z.bounds.high}" data-y-low="${y(z.bounds.low)}" data-y-high="${y(z.bounds.high)}"><rect x="${left}" y="${y(z.bounds.high)}" width="${right-left}" height="${Math.max(.8,y(z.bounds.low)-y(z.bounds.high))}"/><line x1="${left}" x2="${right}" y1="${y(z.bounds.low)}" y2="${y(z.bounds.low)}"/><line x1="${left}" x2="${right}" y1="${y(z.bounds.high)}" y2="${y(z.bounds.high)}"/></g>`).join('');
      const bw=Math.max(2,(right-left)/shown.length*.58);
      const candles=shown.map((b,i)=>`<g class="fp-candle ${b.close>=b.open?'up':'down'}" data-date="${b.date}" data-close="${b.close}" data-y-close="${y(b.close)}"><title>${b.date} 시 ${number(b.open)} 고 ${number(b.high)} 저 ${number(b.low)} 종 ${number(b.close)}</title><line x1="${x(i)}" x2="${x(i)}" y1="${y(b.high)}" y2="${y(b.low)}"/><rect x="${x(i)-bw/2}" width="${bw}" y="${y(Math.max(b.open,b.close))}" height="${Math.max(1,Math.abs(y(b.open)-y(b.close)))}"/></g>`).join('');
      const all=[...zones,{side:'current',key:'C',title:'현재 기준가',bounds:{low:reference,high:reference},level:{}}];
      const callouts=labels(all,y,top+19,bottom-19,mobile?43:51).map(z=>`<g class="fp-label ${z.key==='C'?'current':cls(z)}"><path d="M ${right} ${z.target} L ${right+7} ${z.labelY} H ${right+12}"/><rect x="${right+12}" y="${z.labelY-18}" width="${width-right-16}" height="36" rx="5"/><text x="${right+18}" y="${z.labelY-4}">${esc(z.title)}${cls(z)==='activity'?' · 활동대':''}</text><text class="fp-range" x="${right+18}" y="${z.labelY+11}">${range(z)}</text></g>`).join('');
      const indexes=[0,Math.floor((shown.length-1)/2),shown.length-1];
      const dates=indexes.map(i=>`<text class="fp-axis" x="${x(i)}" y="${bottom+19}" text-anchor="middle">${shown[i].date.slice(5)}</text>`).join('');
      return `<svg class="fp-svg ${mobile?'fp-mobile':'fp-desktop'}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(series.contract)} 최근 ${shown.length}거래일 일봉과 지지 저항" data-reference="${reference}" data-y-reference="${y(reference)}" data-domain-low="${g.low}" data-domain-high="${g.high}" data-plot-top="${top}" data-plot-bottom="${bottom}">${ticks}${bands}${candles}<line class="fp-current" x1="${left}" x2="${right}" y1="${y(reference)}" y2="${y(reference)}"/><circle class="fp-last" cx="${x(shown.length-1)}" cy="${y(reference)}" r="3"/>${callouts}${dates}</svg>`;
    };
    const windowPanel=n=>{
      shown=series.bars.slice(-n);
      return `<div class="fp-window-panel" data-fp-panel="${n}" ${n===60?'':'hidden'}><p class="fp-meta">${esc(series.contract)} / ${esc(series.code)} · ${esc(series.time)} 정규장 종가 · 실시간 아님<br>${shown[0].date}~${series.as_of} · 요청 ${n}거래일 / 실제 ${shown.length}봉${shown.length<n?' · '+(n-shown.length)+'봉 부족':''} · ${esc(series.source)}</p><div class="fp-legend"><span class="support">━ 지지</span><span class="resistance">━ 저항</span><span class="activity">┄ 활동대</span><span class="current">┄ 현재 ${number(reference)}</span><span>양봉 빨강 · 음봉 파랑</span></div>${svg(1080,510)}${svg(390,450)}</div>`;
    };
    return `<section class="futures-price-overlay" aria-label="실제 선물 차트 위 지지 저항" data-contract="${esc(series.contract)}" data-as-of="${esc(series.as_of)}"><div class="fp-heading"><b>현재가 기준 지지·저항 가격지도</b><span>실제 선물 일봉</span></div><div class="fp-windows" role="group" aria-label="차트 표시 기간"><button type="button" data-fp-window="30" aria-pressed="false">30거래일</button><button type="button" data-fp-window="60" aria-pressed="true">60거래일</button></div>${windowPanel(30)}${windowPanel(60)}<p class="fp-note">기존 구간·강도 유지 · 가까운 지지/저항 각 3개 · 현재 구간을 과거 가격 위에 겹친 것으로 당시 신호가 아닙니다.${series.historyNote?' '+esc(series.historyNote):''} 월물 전환 전 원월물 거래는 거래량이 적을 수 있습니다.</p><details class="fp-levels"><summary>표시 가격대와 근거</summary>${zones.map(z=>`<p><b class="${cls(z)}">${esc(z.title)} ${range(z)}</b><br>${esc(z.level.reason||'')}<br>${esc(z.level.invalidation||'')}</p>`).join('')}<a href="supply-zone/${esc(series.historyFile||series.file)}" download>같은 월물 일봉 원자료</a></details></section>`;
  }
  root.FuturesPriceMap={parseDaily,extendHistory,load,geometry,labels,render};
  if(root.document)root.document.addEventListener('click',event=>{
    const button=event.target.closest('[data-fp-window]');if(!button)return;
    const card=button.closest('.futures-price-overlay'),selected=button.dataset.fpWindow;
    card.querySelectorAll('[data-fp-window]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    card.querySelectorAll('[data-fp-panel]').forEach(p=>p.hidden=p.dataset.fpPanel!==selected);
  });
  if(typeof module!=='undefined')module.exports=root.FuturesPriceMap;
})(typeof window!=='undefined'?window:globalThis);
