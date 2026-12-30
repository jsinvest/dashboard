/* Dated ETF holdings comparison. No trade or capital-flow inference. */
(() => {
  'use strict';
  const root = document.getElementById('etfWeightsPanel');
  if (!root) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const n = (x, digits=2) => Number(x).toLocaleString('ko-KR',{minimumFractionDigits:digits,maximumFractionDigits:digits});
  const signed = (x,digits=2) => `${x>0?'+':''}${n(x,digits)}`;
  const labels = {NEW:'신규 편입',EXIT:'편출',UP:'비중 확대',DOWN:'비중 축소',SAME:'비중 동일'};
  const assetLabels={STOCK:'주식',ETF:'ETF',CASH:'현금',DERIVATIVE:'파생상품',OTHER:'기타'};
  const q=x=>Number(x).toLocaleString('ko-KR',{maximumFractionDigits:6});
  function validWeights(p){
    const futures=p.holdings.filter(r=>/^KR4A[0-9A-Z]{8}$/.test(r.isin));
    const fw=futures.reduce((s,r)=>s+r.weight,0), base=p.total_weight-fw, v=p.weight_validation;
    if(v&&(![v.total_weight,v.futures_weight,v.excluding_futures_weight].every(Number.isFinite)||Math.abs(v.total_weight-p.total_weight)>.001||Math.abs(v.futures_weight-fw)>.001||Math.abs(v.excluding_futures_weight-base)>.001))return false;
    if(Math.abs(p.total_weight-100)<=.1)return !v||v.method==='PUBLISHED_TOTAL_100';
    const denominator=p.holdings.filter(r=>!/^KR4A[0-9A-Z]{8}$/.test(r.isin)).reduce((s,r)=>s+r.value_krw,0);
    return !!v&&v.method==='SIGNED_VALUE_EXCLUDING_FUTURES_DENOMINATOR'&&futures.length>0&&Math.abs(base-100)<=.1&&Number.isFinite(denominator)&&denominator>0&&Number.isFinite(v.denominator_value_krw)&&Math.abs(v.denominator_value_krw-denominator)<.01&&Number.isFinite(v.max_residual_pp)&&v.max_residual_pp<=.00001&&p.holdings.every(r=>Math.abs(r.weight-r.value_krw/denominator*100)<=.00001);
  }
  let report, filtered=[], portfolioRows=[], activeView='increase';
  const unavailable=f=>f?.status==='COMPARISON_UNAVAILABLE';
  const representative=f=>f?.scope_group==='REPRESENTATIVE';
  const fundCaption=f=>representative(f)?`대표 · ${f.representative_sector} · ${f.name}`:`${f.rank}. ${f.name}`;
  const fundAum=f=>Number.isFinite(f.aum_eok)?`${n(f.aum_eok,0)}억`:'미확인';
  const fundNav=f=>f.nav_reference_date??'미확인';
  const fundOption=f=>`<option value="${esc(f.code)}">${esc(fundCaption(f))}${unavailable(f)?' · 전주 비교 불가':''}</option>`;
  const fundOptions=d=>d.scope?`<optgroup label="기존 액티브 순자산 상위20">${d.funds.slice(0,20).map(fundOption).join('')}</optgroup><optgroup label="추가 대표 ETF ${d.scope.added_count}개">${d.funds.slice(20).map(fundOption).join('')}</optgroup>`:d.funds.map(fundOption).join('');
  function validScope(d){
    const s=d.scope;
    if(!s)return d.funds.length===20;
    if(s.version!==1||s.priority!=='ACTIVE_FIRST_BY_CODE'||s.active_count!==20||![31,32].includes(s.representative_count)||!Array.isArray(s.active_codes)||!Array.isArray(s.representative_codes)||s.active_codes.length!==20||s.representative_codes.length!==s.representative_count||new Set(s.active_codes).size!==20||new Set(s.representative_codes).size!==s.representative_count||!Array.isArray(s.added_codes)||!Array.isArray(s.overlap_codes)||!/^\w{64}$/.test(s.list_sha256))return false;
    const a=new Set(s.active_codes),added=s.representative_codes.filter(c=>!a.has(c)),overlap=s.representative_codes.filter(c=>a.has(c));
    const eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
    return eq(added,s.added_codes)&&eq(overlap,s.overlap_codes)&&s.added_count===added.length&&s.overlap_count===overlap.length&&s.expected_count===20+added.length&&d.funds.length===s.expected_count&&eq(d.funds.map(f=>f.code),[...s.active_codes,...added])&&d.funds.slice(0,20).every((f,i)=>!representative(f)&&f.rank===i+1)&&d.funds.slice(20).every((f,i)=>representative(f)&&f.rank===21+i&&f.representative_sector&&['theme','reference'].includes(f.role));
  }
  const link = u => /^https:\/\/www\.funetf\.co\.kr\/product\/etf\/view\/KR[A-Z0-9]+$/.test(u) ? u : 'https://www.funetf.co.kr/';
  function renderRows(){
    const fund=root.querySelector('#ewFund').value, kind=root.querySelector('#ewKind').value;
    const threshold=Number(root.querySelector('#ewThreshold').value), qty=root.querySelector('#ewQuantity').value;
    const query=root.querySelector('#ewSearch').value.trim().toLowerCase();
    const selected=report.funds.find(f=>f.code===fund);
    root.querySelector('#ewDownload').disabled=unavailable(selected);
    if(unavailable(selected)){
      filtered=[];
      root.querySelector('#ewResultCount').textContent='전주 비교 불가 · 현재 포트폴리오에서 확보된 구성내역을 확인하세요.';
      root.querySelector('#ewRows').innerHTML='<tr><td colspan="8" class="ew-empty">시작일 자료가 없어 변동 없음·신규 편입으로 판정하지 않았어요.</td></tr>';
      return;
    }
    const allowed=activeView==='decrease'?['EXIT','DOWN']:['NEW','UP'];
    filtered=report.events.filter(e => allowed.includes(e.event) && (!fund||e.etf_code===fund) && (!kind||e.event===kind) && (['NEW','EXIT'].includes(e.event)||Math.abs(e.delta_pp)>=threshold) && (!qty||(qty==='changed'?e.quantity_delta!==0:e.quantity_delta===0)) && (!query||`${e.stock_name} ${e.stock_code} ${e.etf_name}`.toLowerCase().includes(query)));
    root.querySelector('#ewResultCount').textContent=`${filtered.length.toLocaleString()}건 · ETF–종목 쌍 기준 · 신규/편출에는 최소변화 필터를 적용하지 않아요.`;
    root.querySelector('#ewRows').innerHTML=filtered.map(e=>`<tr><td>${esc(e.stock_name)}<span class="ew-code">${esc(e.stock_code)}</span></td><td>${esc(e.etf_name)}<span class="ew-code">${esc(e.etf_code)}</span></td><td><span class="ew-tag">${labels[e.event]}</span></td><td>${n(e.old_weight)}%</td><td>${n(e.new_weight)}%</td><td class="${e.delta_pp>0?'ew-up':'ew-down'}">${signed(e.delta_pp)}%p</td><td>${n(e.old_quantity_per_cu,0)} → ${n(e.new_quantity_per_cu,0)}</td><td>${signed(e.quantity_delta,0)}</td></tr>`).join('') || '<tr><td colspan="8" class="ew-empty">조건에 맞는 변화가 없어요.</td></tr>';
  }
  const quarterButton='<button type="button" data-ew-tab="leaders" aria-controls="ewLeaders" aria-pressed="false">누적 주도주</button>';
  let quarterData;
  async function loadLeaders(){
    const panel=root.querySelector('#ewLeaders');
    if(panel.dataset.state==='ready'||panel.dataset.state==='loading')return;
    panel.dataset.state='loading';
    panel.textContent='분기별 주도섹터를 불러오는 중입니다.';
    try{
      const response=await fetch('etf-weights/quarters.json?t='+Date.now(),{cache:'no-store'});
      if(!response.ok)throw Error(response.status);
      quarterData=await response.json();
      if(quarterData.version!==1||quarterData.as_of!==quarterData.quarters[0].as_of)throw Error('기준일 오류');
      for(const q of quarterData.quarters){
        if(!q.days||q.rows.some(x=>!(x.price>=x.ma20&&x.ma20>0&&x.count===x.events.length&&x.count<=q.days)))throw Error('순위 검증 실패');
      }
      panel.innerHTML=`<div class="eq-head"><h3>분기 누적 주도섹터</h3><label>분기 선택 <select id="eqQuarter">${quarterData.quarters.map(q=>`<option value="${esc(q.id)}">${esc(q.id.replace('-Q','년 '))}분기</option>`).join('')}</select></label></div><div id="eqResults" aria-live="polite"></div>`;
      panel.querySelector('select').onchange=showQuarter;
      showQuarter();
      panel.dataset.state='ready';
      await enrich(panel);
    }catch(e){panel.dataset.state='error';panel.textContent='분기 자료를 표시할 수 없습니다. '+e.message;}
  }
  let extra,mode='quarter',pane='sector';
  const $=s=>root.querySelector(s);
  const opts=xs=>xs.map(([v,l])=>`<option value="${esc(v)}">${esc(l)}</option>`).join('');
  const section=(key,title)=>`<button type="button" data-pane="${key}" aria-pressed="${key===pane}">${title}</button>`;
  async function enrich(panel){
    try{
      const a=quarterData.periodData;
      if(a.version!==1||a.csv!==quarterData.csv_sha256||a.as_of!==quarterData.as_of||
          quarterData.quarters.some(q=>JSON.stringify(q.source_hashes)!==JSON.stringify(a.quarterHashes[q.id]))||
          !a.sessions||!a.union||!a.months.length||a.months.some(q=>!q.days||!a.periods[q.id]||q.rows.some(x=>x.count!==x.events.length||x.price<x.ma20)))throw Error('stale');
      extra=a;
      const selector=$('#eqQuarter').parentElement;
      selector.before(Object.assign(document.createElement('div'),{className:'ep-tools',innerHTML:
        '<button type="button" data-period="quarter" aria-pressed="true">분기</button><button type="button" data-period="month" aria-pressed="false">월간</button>'}));
      selector.id='epQ';
      selector.insertAdjacentHTML('afterend',`<label hidden id="epM">월 선택 <select id="eqMonth">${opts(a.months.map(q=>[q.id,q.id.replace('-','년 ')+'월']))}</select></label>`);
      $('#eqMonth').onchange=showQuarter;
      $('#eqResults').insertAdjacentHTML('beforebegin',`<div class="ep-tools ep-tabs">${section('sector','주도섹터')}${section('stock','반복 등장 종목')}${section('industry','토스 업종별 변화')}</div>`);
      panel.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{
        mode=b.dataset.period;
        panel.querySelectorAll('[data-period]').forEach(x=>x.setAttribute('aria-pressed',x===b));
        $('#epQ').hidden=mode!=='quarter';$('#epM').hidden=mode==='quarter';
        showQuarter();
      });
      panel.querySelectorAll('[data-pane]').forEach(b=>b.onclick=()=>switchPane(b.dataset.pane));
      showQuarter();
      panel.dataset.periods='ready';
    }catch(e){
      extra=null;panel.dataset.periods='unavailable';
      panel.insertAdjacentHTML('afterbegin','<p class="ew-note">월간·종목 자료가 없거나 분기 원본과 달라 기존 분기만 표시합니다.</p>');
    }
  }
  function switchPane(key,sector=''){
    pane=key;
    root.querySelectorAll('[data-pane]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.pane===key));
    showQuarter(sector);
  }
  const diff=v=>v==null?'미확인':`<strong class="${v>0?'ew-up':v<0?'ew-down':''}">${signed(v)}%p</strong>`;
  const wt=x=>x==null?'미확인':n(x)+'%';
  function showQuarter(sector=''){
    const monthly=mode==='month';
    const q=monthly?extra.months.find(v=>v.id===$('#eqMonth').value):quarterData.quarters.find(v=>v.id===$('#eqQuarter').value);
    const panel=$('#eqResults');
    $('#ewLeaders h3').textContent=(monthly?'월간':'분기')+' 누적 주도섹터';
    if(extra&&pane==='stock')return showStocks(panel,q,typeof sector==='string'?sector:'');
    if(extra&&pane==='industry')return showIndustries(panel,q);
    const expanded=new Set([...panel.querySelectorAll('.eq-item[open]')].map(el=>el.dataset.sector));
    renderSectors(q,monthly);
    if(!extra)return;
    const p=extra.periods[q.id];
    panel.insertAdjacentHTML('afterbegin',`<p class="ep-meta">${esc(p.start)} ~ ${esc(p.end)} · ${q.id===(monthly?extra.months[0]:quarterData.quarters[0]).id?'진행 중':q.missing.length?'일부 거래일 누락':'집계 종료'} · TOP10 중 구성 확인 ${p.covered}/${p.allHits}건</p>`);
    const dayBox=document.createElement('div');
    panel.querySelector('.eq-list').before(dayBox);
    historyBox(dayBox,q);
    panel.querySelectorAll('.eq-history').forEach((el,i)=>{
      const name=q.rows[i].sector;
      const btn=document.createElement('button');btn.type='button';btn.className='ep-link';btn.textContent=name+' 구성종목과 비중 보기 →';
      btn.onclick=()=>{switchPane('stock',name);$('#ewLeaders').scrollIntoView({block:'start'})};
      const card=el.closest('.eq-item');
      card.dataset.sector=name;
      const slot=document.createElement('section');
      slot.className='ep-inside';
      slot.innerHTML=`<div class="ep-inside-head"><b>${esc(name)} 구성종목</b></div>
        <small class="ep-inside-hint">종합 순위는 등장일 → 증가 ETF 수 → 평균 증감 순입니다.</small>
        <div class="ep-compare ep-scroll" role="region" tabindex="0" aria-label="${esc(name)} 보유 종목 순위">${stockHeader}<div class="ep-inline-list"></div></div>
        <small>순위 분모는 이 기간 해당 섹터의 선정 ETF에서 확인한 고유 종목 수입니다. 증가 / 비교와 평균에는 양끝 비중을 확인한 ETF만 포함합니다.</small>`;
      slot.querySelector('.ep-inside-head').append(btn);
      el.before(slot);
      function populate(){
        if(!card.open||slot.dataset.ready)return;
        const hits=extra.selected.filter(([d,s])=>s===name&&d>=p.start&&d<=p.end);
        const model=periodModel(q,name);
        slot.querySelector('b').textContent=(monthly?Number(q.id.slice(-2))+'월 ':q.id.slice(-2)+' ')+name+' 구성종목 · '+(model.ok?'전체 '+model.rows.length+'개':'미확인');
        const history=document.createElement('div');el.append(history);
        historyBox(history,q,name);
        slot.querySelector('.ep-inside-hint').textContent='구성 확인 '+model.ok+'/'+hits.length+' ETF×일 · '+slot.querySelector('.ep-inside-hint').textContent;
        drawHoldings(slot.querySelector('.ep-inline-list'),model,model.rows);
        slot.dataset.ready='true';
      }
      card.addEventListener('toggle',populate);
      if(expanded.has(name)){card.open=true;populate()}
    });
  }
  function historyBox(host,q,sector=''){
    const groups=extra.union[q.id];
    const dates=Object.keys(extra.sessions).filter(d=>q.id.includes('Q')?
        d.slice(0,4)+'-Q'+Math.ceil(Number(d.slice(5,7))/3)===q.id:d.startsWith(q.id)).sort().reverse();
    const daily=new Map();
    for(const row of extra.selected){
      if(!daily.has(row[0]))daily.set(row[0],new Map());
      daily.get(row[0]).set(row[1],row);
    }
    const status=(day,s)=>{
      const rec=extra.sessions[day];
      if(!rec||rec.status==='missing')return '미확인';
      if(rec.status==='holiday')return '휴장 · '+rec.name;
      if(!rec.universe.includes(s))return '표본 밖';
      if(daily.get(day)?.has(s))return '선정';
      return rec.outside.includes(s)?'조건 충족 · 10위 밖':'TOP10 제외';
    };
    function change(day,s){
      const prior=extra.sessions[day]?.previous;
      const now=daily.get(day)?.get(s),prev=daily.get(prior)?.get(s);
      if(!prior||extra.sessions[prior]?.status!=='ok'||!extra.sessions[prior].universe.includes(s))return '전일 미확인';
      if(!now)return prev?'이탈 · 전일 '+prev[3]+'위':'';
      if(!prev)return '신규 진입';
      const shift=prev[3]-now[3];
      return (shift>0?'▲ '+shift:shift<0?'▼ '+(-shift):'유지')+' · 전일 '+prev[3]+'위';
    }
    const item=(day,s,byDay)=>{
      const row=daily.get(day)?.get(s),flag=status(day,s);
      const badge=row?row[3]+'위 · '+row[4]:flag;
      const label=byDay?s:day.slice(5);
      const delta=flag==='미확인'||flag.startsWith('휴장')||flag==='표본 밖'?'':change(day,s);
      return `<div class="ep-day-item" data-date="${day}" data-name="${esc(s)}"><b>${esc(label)}</b>
        <div><strong>${esc(badge)}</strong>　${esc(delta)}${row?`<small>${esc(row[5])} · ${esc(row[2])}</small>`:''}</div></div>`;
    };
    const group=groups.find(x=>x.name===sector);
    const box=document.createElement('details');box.className='ep-history';
    box.innerHTML=`<summary>일별 TOP10 · 섹터 순위 이력${group?'　최근 '+group.latest[0].slice(5)+' '+group.latest[3]+'위':''}</summary>
      <div class="ep-history-inner">
      <div class="ep-tools"><label>조회일 <select class="ep-day">${opts(dates.map(d=>[d,d+(extra.sessions[d].status==='holiday'?' 휴장':extra.sessions[d].status==='missing'?' 미확인':'')]))}</select></label>
      <label>섹터 이력 <select class="ep-track">${opts([['','일별 전체'],...groups.map(x=>[x.name,x.name])])}</select></label></div>
      <p class="ep-day-title"></p><div class="ep-ranking" tabindex="0"></div>
      <small>일별 순위와 등급은 선정 당시 기록입니다. 전 거래일에 없던 섹터의 재진입도 신규로 표시합니다. 휴장은 건너뛰고 전 거래일 미확인 시 순위 변화를 계산하지 않습니다. 10위 밖은 조건을 통과하고 TOP10에서 빠진 원본이 있을 때만 표시합니다.</small></div>`;
    host.append(box);
    const day=box.querySelector('.ep-day'),track=box.querySelector('.ep-track');
    day.value=q.as_of;track.value=group?sector:'';
    function render(){
      const date=day.value,s=track.value,rec=extra.sessions[date],selected=daily.get(date);
      const header=box.querySelector('.ep-day-title'),list=box.querySelector('.ep-ranking');
      if(s){
        const x=groups.find(v=>v.name===s);
        header.textContent=s+' · 전체 누적 '+x.unionRank+'위 · '+x.count+'일 · 최근 선정 '+x.latest[0]+' '+x.latest[3]+'위';
        list.innerHTML=dates.map(d=>item(d,s,false)).join('');
      }else{
        const label=rec.status==='holiday'?'휴장 · '+rec.name:rec.status==='missing'?'원본 미확인':'선정 '+(selected?.size||0)+'개';
        header.textContent=date+' · '+label;
        list.innerHTML=[...(selected?.keys()||[])].map(name=>item(date,name,true)).join('');
        if(rec.status==='ok'){
          const exits=[...(daily.get(rec.previous)?.keys()||[])].filter(name=>!selected?.has(name)&&rec.universe.includes(name));
          const more=[...new Set([...rec.outside,...exits])];
          if(more.length)list.innerHTML+='<small>조건 충족 후 10위 밖 또는 전일 대비 이탈</small>'+more.map(name=>item(date,name,true)).join('');
        }
      }
      list.scrollTop=0;
    }
    day.onchange=()=>{track.value='';render()};
    track.onchange=render;
    box.ontoggle=()=>{if(box.open)render()};
  }
  const stockHeader=`<div class="ep-columns"><span>종목 종합 순위 · 보유 종목</span><span>등장일</span><span>ETF 수</span><span>증가 / 비교</span><span>평균 증감</span></div>`;
  // Competition ranking is derived from the full cohort before applying any display filters.
  function metricRanks(rows,value){
    const freq=new Map();
    for(const x of rows){const v=value(x);freq.set(v,(freq.get(v)||0)+1)}
    const ranks=new Map();let higher=0;
    for(const v of [...freq.keys()].sort((a,b)=>b-a)){
      ranks.set(v,{rank:higher+1,tied:freq.get(v)});
      higher+=freq.get(v);
    }
    return ranks;
  }
  const metricText=(m,total)=>(m.tied>1?'공동 ':'')+m.rank+'위/'+total;
  const metricEvidence=(label,m)=>label+' · 더 큰 값 '+(m.rank-1)+'종목 · 같은 값 '+m.tied+'종목(본인 포함)';
  function rankStocks(p,hits){
    const byCode=new Map(),observed=new Map();let ok=0;
    for(const [day,sec,c,i,g] of hits){
      if(!observed.has(c))observed.set(c,new Set([p.start,p.end]));
      observed.get(c).add(day);
      const weights=extra.weights[day+'/'+c];if(!weights)continue;ok++;
      for(const code of Object.keys(weights)){
        if(!byCode.has(code))byCode.set(code,{code,days:new Set(),funds:new Set(),hits:[],a:0,first:0});
        const x=byCode.get(code);x.days.add(day);x.funds.add(c);x.hits.push([day,c,g,i]);x.a+=+(g==='A급');x.first+=+(i===1);
      }
    }
    const rows=[...byCode.values()];
    for(const x of rows){
      x.positive=x.negative=x.valid=0;let sum=0;
      for(const c of x.funds){
        const a=extra.weights[p.start+'/'+c],b=extra.weights[p.end+'/'+c];if(!a||!b||p.start===p.end)continue;
        const delta=(b[x.code]??0)-(a[x.code]??0);
        sum+=delta;
        x.valid++;x.positive+=+(delta>=.0000005);x.negative+=+(delta<=-.0000005);
      }
      x.mean=x.valid?sum/x.valid:null;
    }
    const avg=x=>x.mean??-Infinity;
    rows.sort((x,y)=>y.days.size-x.days.size||y.positive-x.positive||avg(y)-avg(x)||y.hits.length-x.hits.length||y.a-x.a||y.first-x.first||x.code.localeCompare(y.code));
    const days=metricRanks(rows,x=>x.days.size),funds=metricRanks(rows,x=>x.funds.size);
    rows.forEach((x,i)=>{
      x.rank=i+1;
      x.dayRank=days.get(x.days.size);
      x.fundRank=funds.get(x.funds.size);
    });
    return {p,rows,ok,byCode,observed};
  }
  const periodCache=new WeakMap();
  function periodModel(q,scope){
    if(!periodCache.has(q)){
      const p=extra.periods[q.id],all=extra.selected.filter(([d])=>p.start<=d&&d<=p.end);
      const visible=new Map(q.rows.map(x=>[x.sector,x.rank]));
      const groups=extra.union[q.id],models=new Map(),members=new Map();
      const full=rankStocks(p,all);
      models.set('',full);
      for(const group of groups){
        const sector=group.name,card=visible.get(sector);
        const sub=rankStocks(p,all.filter(x=>x[1]===sector));
        models.set(sector,sub);
        for(const stock of sub.rows){
          if(!members.has(stock.code))members.set(stock.code,[]);
          members.get(stock.code).push({sector,card,union:group.unionRank,stock,size:sub.rows.length});
        }
      }
      for(const list of members.values())list.sort((a,b)=>(a.card??Infinity)-(b.card??Infinity)||a.union-b.union);
      const context={members,full: {byCode:full.byCode,rows:full.rows},shown:visible.size,unionSize:groups.length,period:q.id};
      for(const [name,model] of models)model.context={...context,name};
      periodCache.set(q,models);
    }
    return periodCache.get(q).get(scope);
  }
  function membership(ctx,code){
    const stock=ctx.full.byCode.get(code),items=ctx.members.get(code)||[];
    const period=ctx.period.replace(/^(\d+)-(\d+)$/,(_,y,m)=>y+'년 '+Number(m)+'월').replace('-Q','년 Q');
    return `<span class="ep-members">
      <span class="ep-m-head">${esc(period)} · ETF 주도섹터 <span class="ep-global">전체 종목 ${stock.rank}위/${ctx.full.rows.length}</span></span>
      <span class="ep-m-grid">${items.map(({sector,card,union,stock:x,size})=>`<span data-member="${esc(sector)}" class="ep-m-item${card?'':' ep-hidden-sector'}">
        <strong>${esc(sector)} ${card?card+'위/'+ctx.shown:'숨김'}</strong>
        <span>섹터 내 종목 ${x.rank}위/${size}</span>
        <span class="ep-m-note">${card?'관측 '+x.days.size+'일':'전체 '+union+'위/'+ctx.unionSize}</span>
      </span>`).join('')}</span>
      <span class="ep-m-legend">주도섹터는 20일선 이상 ${ctx.shown}개 기준 · 숨김은 전체 ${ctx.unionSize}개 기준</span>
    </span>`;
  }
  function drawHoldings(container,{p,ok,byCode,observed,rows,context},show,searching=false){
    const total=rows.length;
    container.innerHTML=show.map(x=>`<details class="ep-row" data-stock="${x.code}"><summary>
      <span class="ep-id"><span class="ep-overall">종합 <span class="ep-number">${x.rank}</span>위 / ${total}</span><span><b>${esc(extra.stocks[x.code][0])}</b><small>${x.code} · 토스 업종 ${esc(extra.stocks[x.code][1].join(' · '))}</small></span></span>
      <span class="ep-days"><span class="ep-value">${x.days.size}일</span><small>${metricText(x.dayRank,total)}</small></span>
      <span class="ep-funds"><span class="ep-value">${x.funds.size}개</span><small>${metricText(x.fundRank,total)}</small></span>
      <span class="ep-ratio${x.valid&&x.positive===x.valid?' ep-all-up':''}">${x.valid?x.positive+'/'+x.valid:'—'}</span>
      <span class="ep-change">${diff(x.mean)}</span>
      ${searching?membership(context,x.code):''}
      </summary><div class="ep-body"></div></details>`).join('')||`<p>${ok?'검색 결과가 없습니다.':'당시 국내 주식 구성표를 확인할 수 없습니다.'}</p>`;
    container.querySelectorAll('[data-stock]').forEach(el=>el.ontoggle=()=>{
      const body=el.lastElementChild,x=byCode.get(el.dataset.stock);
      if(!el.open||body.childElementCount)return;
      body.innerHTML=(searching?'':membership(context,x.code))+`<p class="ep-evidence">${context.name?esc(context.name)+' 내 종목':'전체 종목'} · ${esc(extra.stocks[x.code][0])} · ${x.code} · 토스 업종 ${esc(extra.stocks[x.code][1].join(' · '))}<br>${metricEvidence("등장일",x.dayRank)}<br>${metricEvidence("ETF 수",x.fundRank)}<br>ETF×일 ${x.hits.length}회 · A급 ${x.a} · B급 ${x.hits.length-x.a} · 1위 ${x.first}회 · 비교 가능 ${x.valid}/${x.funds.size}개</p><section class="ep-source"><b>선정일 대표 ETF 보유 내역 · 기간 전체</b>${context.members.get(x.code).map(({sector,stock})=>`<small><b>${esc(sector)}</b> · ${stock.hits.map(([d,c])=>esc(d.slice(5)+' '+extra.funds[c]+' ('+c+')')).join(' / ')}</small>`).join('')}</section>`+[...x.funds].sort().map(c=>{
        const seq=[...observed.get(c)].sort().map(d=>{const w=extra.weights[d+'/'+c];return w?w[x.code]??0:null});
        const a=seq[0],b=seq.at(-1);let add=0,exit=0,up=0,down=0,valid=0;
        for(let i=1;i<seq.length;i++){
          const prev=seq[i-1],now=seq[i];if(now==null||prev==null)continue;valid++;
          if(!prev&&now)add++;else if(prev&&!now)exit++;else if(Math.abs(now-prev)>=.0000005)now>prev?up++:down++;
        }
        const days=x.hits.filter(h=>h[1]===c).map(h=>h[0].slice(5)+' '+h[2][0]).sort();
        return `<div data-fund="${esc(c)}"><b>${esc(extra.funds[c])}</b> · ${esc(c)}<br>${p.start.slice(5)} ${wt(a)} → ${p.end.slice(5)} ${wt(b)} · ${diff(a==null||b==null||seq.length<2?null:b-a)}
        <small>신규 ${add} · 편출 ${exit} · 확대 ${up} · 축소 ${down} · 비교 ${valid}/${seq.length-1}구간</small><small>포함 ${days.length}회 · ${esc(days.join(' / '))}</small></div>`;
      }).join('');
    });
  }
  function showStocks(panel,q,sector){
    const p=extra.periods[q.id],all=extra.selected.filter(x=>x[0]>=p.start&&x[0]<=p.end);
    const groups=extra.union[q.id];
    panel.innerHTML=`<div class="ep-tools ep-main"><label>섹터 <select id="epSector" aria-label="일별 TOP10 진입 섹터의 주도섹터 순위">${opts([['','TOP10 진입 전체 ('+groups.length+'개)'],...groups.slice().sort((a,b)=>(a.rank||Infinity)-(b.rank||Infinity)||a.unionRank-b.unionRank).map(x=>[x.name,(x.rank?'주도 누적 '+x.rank+'위':'숨김 · 전체 '+x.unionRank+'위')+' · '+x.name+' ('+x.count+'일)'])])}</select></label>
      <div class="ep-limit" role="group" aria-label="목록 크기">
        <button type="button" data-limit="3" aria-pressed="false">TOP3</button>
        <button type="button" data-limit="5" aria-pressed="false">TOP5</button>
        <button type="button" data-limit="all" aria-pressed="true">전체</button>
      </div><span hidden id="epCount" aria-live="polite"></span></div>
      <div class="ep-tools ep-filters">
      <input id="epSearch" type="search" aria-label="종목명 또는 종목코드" placeholder="종목명 또는 코드">
      <label>토스 대분류 <select id="epClass"></select></label>
      <select id="epRise" aria-label="ETF별 기간 비중 변화"><option value="">비중 변화 전체</option><option value="some">증가한 ETF 있음</option><option value="every">모든 관련 ETF에서 증가</option><option value="down">모든 관련 ETF에서 감소</option></select></div>
      <div id="epUnion"></div>
      <p class="ep-meta" id="epCoverage"></p>
      <p class="ep-explain ep-order">종합 순위는 등장일 → 증가 ETF 수 → 평균 증감 순이며, 필터 적용 전 전체 종목이 기준입니다.</p>
      <div id="epCompare" class="ep-compare">
        ${stockHeader}
        <div id="epList"></div>
      </div>
      <p class="ep-explain">비교 가능 ETF의 비중 차이를 단순평균했습니다. 개별 종목의 매매 신호가 아닙니다.</p>
      <p class="ep-explain">TOP10 선정 섹터의 대표 ETF가 보유한 종목입니다. A·B 등급과 일별 TOP10 순위는 섹터 기준입니다.</p>
      <details class="eq-info"><summary>선정 기준과 관측일 보기</summary>
      <p>섹터 전체 누적 순위에는 기간 중 한 번이라도 일별 TOP10에 든 섹터가 모두 포함됩니다. 카드 순위는 기간 말 대표 ETF가 20일선 이상인 섹터만 비교합니다. 대표 RS와 평균 등락률 양수, 응집도 강·중이 공통 조건입니다. A는 20일선 이상이고 거래대금이 20일 평균 이상, B는 A 외에 10일선 회복·돌파와 거래대금 20억 원 이상입니다.</p>
      <p>순위 분모는 선택한 기간·섹터의 TOP10 대표 ETF가 선정일에 직접 보유한 것으로 확인된 고유 종목 수입니다. 등장일과 ETF 수는 각각 더 큰 값을 가진 종목 수에 1을 더해 순위를 매깁니다. 동률이면 공동 순위로 표시합니다.</p>
      <p>같은 날 여러 ETF가 보유해도 등장일은 하루입니다. 등장일이 같으면 증가 ETF 수, 그다음 평균 증감이 큰 순서입니다. 이후에는 ETF×일, A급 횟수, 1위 횟수, 종목코드 순으로 정렬합니다. 검색과 분류 필터는 기존 순번을 유지합니다.</p>
      <p>ETF 수는 선정일에 이 종목을 보유한 서로 다른 ETF 수입니다. 증가 / 비교는 비중이 증가한 ETF 수와 양끝 구성표를 모두 확인한 ETF 수입니다. 평균 증감은 비교 가능한 각 ETF의 기간 끝 비중에서 시작 비중을 뺀 값의 단순평균입니다. 신규·편출을 포함하며 비중 차이는 소수점 6자리 %p로 판정합니다. 비교할 ETF가 없으면 미확인으로 처리합니다.</p>
      <p>세부 횟수는 기간 양끝 유효일과 해당 ETF 선정일을 날짜순으로 비교합니다. 보유 시작·종료는 신규·편출, 계속 보유한 종목의 변화는 확대·축소로 셉니다. 누락된 관측 구간은 건너뛰어 계산하지 않습니다. 확인된 구성표 내 미보유만 0%로 봅니다.</p>
      <p>FunETF에 날짜를 지정했으며 응답에 기준일이 별도로 없습니다. 해외형과 구성 미확인 구간은 제외했습니다. 토스 업종 필터는 ${esc(extra.mapDate)} 고정 분류입니다. 비중 변화는 실제 매매를 뜻하지 않습니다.</p><div id="epDates"></div></details>
      `;
    $('#epSector').value=sector;
    function rank(){
      const hits=all.filter(x=>!$('#epSector').value||x[1]===$('#epSector').value);
      const selectedGroup=groups.find(x=>x.name===$('#epSector').value);
      const union=$('#epUnion');
      union.innerHTML=`<small>기간 중 일별 TOP10에 든 ${groups.length}개 섹터 · 누적 순위는 선정일 수 → A급 일수 → 1위 횟수 순</small>`;
      if(selectedGroup){
        const z=selectedGroup;
        union.insertAdjacentHTML('beforeend',`<b>${esc(z.name)} · 주도섹터 ${z.rank?z.rank+'위/'+q.rows.length:'숨김'} · 전체 누적 ${z.unionRank}위/${groups.length} · 최근 선정 ${z.latest[0].slice(5)} 일별 ${z.latest[3]}위</b>`);
      }
      historyBox(union,q,selectedGroup?.name);
      const model=periodModel(q,$('#epSector').value);
      const {ok,rows}=model;
      $('#epCompare .ep-columns span').textContent=(selectedGroup?selectedGroup.name+' 내':'전체')+' 종목 종합 순위 · 보유 종목';
      $('#epDates').innerHTML=hits.slice().sort().map(([d,s,c,i,g,nm])=>`<small>${esc(d)} · ${esc(s)} ${i}위 ${esc(g)} · ${esc(nm)} ${esc(c)} ${extra.weights[d+'/'+c]?'':' · 구성 제외'}</small>`).join('');
      const classes=[...new Set(rows.flatMap(x=>extra.stocks[x.code][1]))].sort();
      $('#epClass').innerHTML=opts([['','전체'],...classes.map(s=>[s,s])]);
      function list(){
        const query=$('#epSearch').value.toLowerCase().trim(),cls=$('#epClass').value;
        const direction=$('#epRise').value;
        const matches=rows.filter(x=>(!direction||(direction==="some"?x.positive>0:direction==="every"?x.positive===x.funds.size:x.negative===x.funds.size))&&(!cls||extra.stocks[x.code][1].includes(cls))&&(extra.stocks[x.code][0]+' '+x.code).toLowerCase().includes(query));
        const limit=panel.querySelector('[data-limit][aria-pressed=true]').dataset.limit;
        const show=limit==='all'?matches:matches.slice(0,Number(limit));
        $('#epCount').textContent=(show.length===rows.length?'전체 '+rows.length+'종목':show.length+'종목 표시 · 순위 기준 전체 '+rows.length+'종목');
        $('#epCompare').classList.toggle('ep-compact',show.length<=5);
        $('#epCoverage').textContent=`${p.start} ~ ${p.end} · 구성 확인 ${ok}/${hits.length} ETF×일 · ${$('#epCount').textContent}`;
        drawHoldings($('#epList'),model,show,!!query);
      }
      panel.querySelectorAll('[data-limit]').forEach(btn=>btn.onclick=()=>{
        panel.querySelectorAll('[data-limit]').forEach(x=>x.setAttribute('aria-pressed',String(x===btn)));
        list();
      });
      $('#epSearch').oninput=list;$('#epClass').onchange=list;$('#epRise').onchange=list;list();
    }
    $('#epSector').onchange=()=>{
      $('#epSearch').value='';$('#epRise').value='';
      panel.querySelectorAll('[data-limit]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.limit==='all')));
      rank();
    };rank();
  }
  function showIndustries(panel,q){
    const w=extra.weekly[q.id];
    if(!w){panel.innerHTML='<p class="ew-note">이 기간에는 주간 ETF 구성 비교 자료가 없습니다. 첫 관측일은 2026-10-23입니다.</p>';return}
    panel.innerHTML=`<div class="ep-tools"><select id="epMap" aria-label="토스 분류 시점"><option value="fixed">${esc(extra.mapDate)} 고정 분류 · 과거 비교용</option>${w.same?'<option value="same">비교 종료일 당시 분류</option>':''}</select>
      <select id="epDepth" aria-label="분류 단계">${opts(['대분류','중분류','소분류'].map((s,i)=>[i,s]))}</select>
      <select id="epSort" aria-label="정렬">${opts([[1,'신규 많은 순'],[3,'편출 많은 순'],[5,'순편입 순'],[6,'확대 많은 순'],[7,'축소 많은 순'],[12,'순비중 증가 순'],[-12,'순비중 감소 순']])}</select></div>
      <div id="epTotal"></div><details class="eq-info"><summary>비교 범위 · 중복과 결측 확인</summary>
      <p>일별 주도섹터와 별도로, 종료일별 검증된 주간 ETF의 양일 구성표만 집계합니다. 기존 기간은 액티브 순자산 상위20 기준이고, 2026-12-30 이후 새 주간 구간은 대표 ETF 중 비중복 추가 ETF를 포함합니다. 기존 월간·분기 역사와 일별 TOP10 선정 범위는 변경하지 않습니다. 상위 20위 진입·이탈 자체는 편입·편출에서 제외합니다. 2026년 11월 13일과 20일 종료 구간은 각각 19개입니다. 실제 집계한 기간과 ETF 수는 아래에서 확인할 수 있습니다.</p>
      <p>신규와 편출은 ETF별 보유 시작·종료, 확대·축소는 계속 보유한 주식의 모든 비중 변동입니다. 순비중은 신규·편출을 포함한 변화의 단순합입니다. 시장 비중이나 실매매액이 아니며 가격과 자산 규모의 영향이 있습니다. 토스 복수 소속은 각 업종에 한 번씩, 전체에는 한 번만 셉니다. 당시 분류는 종료일의 검증된 분류표가 있는 구간만 집계합니다.</p><div id="epIntervals"></div></details><div id="epBins"></div>`;
    function render(){
      const z=w[$('#epMap').value],stats=z.total,sort=Number($('#epSort').value),lev=Number($('#epDepth').value);
      $('#epTotal').innerHTML=`<p class="ep-meta">부분 집계 · ${esc(z.intervals[0][0])} ~ ${esc(z.intervals.at(-1)[1])} · ${z.intervals.reduce((n,a)=>n+a[2],0)} ETF×주</p>
        <div class="eq-stats"><span>신규 <b>${stats[1]}건</b> / ${stats[2]}종목</span><span>편출 <b>${stats[3]}건</b> / ${stats[4]}종목</span><span>확대 ${stats[6]} · 축소 ${stats[7]}</span></div>
        <p>직접 편입 ${z.unique}종목 중 대분류 복수 소속 ${z.multiCodes}개 · 미매핑 ${z.unmapped}개</p>`;
      $('#epIntervals').innerHTML=z.intervals.map(([s,d,k])=>`<small>${esc(s)} → ${esc(d)} · ${k}개 ETF</small>`).join('');
      const rows=z.bins[lev].slice().sort((x,y)=>Math.sign(sort)*(y[Math.abs(sort)]-x[Math.abs(sort)])||x[0].localeCompare(y[0],'ko'));
      $('#epBins').innerHTML=rows.map(x=>`<details class="ep-row"><summary><div><b>${esc(x[0])}</b><small>신규 ${x[1]} · 편출 ${x[3]} · 순편입 ${signed(x[5],0)}건</small></div>
        <div>${diff(x[12])}<small>확대 ${x[6]} · 축소 ${x[7]}</small></div></summary>
        <div class="ep-body"><div>신규 ${x[1]}건 / ${x[2]}종목 · ${diff(x[10])}<small>${esc(x[15]||'—')}</small></div>
        <div>편출 ${x[3]}건 / ${x[4]}종목 · ${diff(x[11])}<small>${esc(x[16]||'—')}</small></div>
        <div>확대 ${x[6]}건 · ${diff(x[8])} · 축소 ${x[7]}건 · ${diff(x[9])}<small>0.10%p 이상 확대 ${x[13]} · 축소 ${x[14]} / 확대 중 1CU 수량 증가 ${x[20]}건</small>
        <small>확대 상위 ${esc(x[17]||'—')} · 축소 상위 ${esc(x[19]||'—')}</small></div>
        <div>2주 이상 해당 업종 편입 ETF<small>${esc(x[18]||'없음')} · 횟수는 신규 종목 건수</small></div></div></details>`).join('');
    }
    for(const s of ['#epSort','#epMap','#epDepth'])$(s).onchange=render;
    render();
  }
  function renderSectors(q,monthly){
    root.querySelector('#eqResults').innerHTML=`
      <p class="ew-muted">자료 기준일 ${esc(q.as_of)} · 국내 섹터 ETF ${n(q.snapshot_etfs,0)}개 · 조회 시점 가격 기준</p>
      <div class="eq-stats"><span>집계 <b>${q.days}일</b></span><span>표시 <b>${q.rows.length}개</b></span><span>20일선 아래 <b>${q.below}개 숨김</b></span>${q.unknown?`<span>가격 미확인 ${q.unknown}개 숨김</span>`:''}</div>
      <p>조건충족 TOP10에 자주 든 섹터부터 표시합니다. 동률은 A급 일수, 1위 횟수 순으로 비교합니다.</p>
      <details class="eq-info"><summary>집계 기준 · 누락 ${q.missing.length}일 · 선정 0개 ${q.zero}일</summary>
      <p>${monthly?"월마다":"분기마다"} 새로 집계하며 A급(주도)과 B급(반등)을 모두 셉니다. 기준일 대표 ETF가 20일선 이상인 섹터만 표시합니다. 대표 ETF가 달라져도 섹터의 과거 진입 기록은 유지합니다. 진입률은 진입일 수를 자료가 있는 거래일 수로 나눈 값입니다. 종가 확정 여부는 검증하지 않았습니다.</p>
      <p>자료가 없는 거래일은 제외했습니다. ${q.missing.map(esc).join(' · ')||'누락 없음'}</p></details>
      <div class="eq-list">${q.rows.map(x=>`<details class="eq-item"><summary>
      <span class="eq-rank">${x.rank}</span><span class="eq-name"><b>${esc(x.sector)}</b><small>${esc(x.etf)} · ${esc(x.code)}</small></span>
      <span class="eq-count">TOP10 <b>${x.count}일</b> · ${n(100*x.count/q.days,1)}%<small>A급 ${x.a}일 · B급 ${x.count-x.a}일 · 1위 ${x.first}회</small></span>
      <span class="eq-ma">20일선 대비 ${signed(100*(x.price/x.ma20-1))}%<small>최근 진입 ${esc(x.events.at(-1)[0].slice(5))}</small></span></summary>
      <div class="eq-history"><p>기준일 가격 ${n(x.price,0)}원 · 20일선 ${n(x.ma20)}원</p>
      ${x.events.slice().reverse().map(([dt,r,g])=>`<span>${esc(dt.slice(5))} · ${r}위 ${esc(g)}</span>`).join('')}</div></details>`).join('')||'<p>표시 조건에 맞는 섹터가 없습니다.</p>'}</div>`;
  }
  function selectView(view){
    activeView=view;
    root.querySelectorAll('[data-ew-tab]').forEach(b=>{const on=b.dataset.ewTab===view;b.setAttribute('aria-pressed',String(on));b.classList.toggle('active',on);});
    const leaders=view==='leaders';
    root.classList.toggle('ew-leaders',leaders);
    root.querySelector('#ewLeaders').hidden=!leaders;
    if(leaders)loadLeaders();
    if(!report)return;
    root.querySelector('#ewChanges').hidden=leaders||view==='portfolio';
    root.querySelector('#ewPortfolio').hidden=view!=='portfolio';
    root.querySelector('#ewOverlap').hidden=view!=='increase';
    if(leaders)return;
    if(view==='portfolio'){renderPortfolio();return;}
    const down=view==='decrease', kinds=down?['EXIT','DOWN']:['NEW','UP'];
    root.querySelector('#ewKind').innerHTML=`<option value="">${down?'감소 전체':'증가 전체'}</option>`+kinds.map(k=>`<option value="${k}">${labels[k]}</option>`).join('');
    root.querySelector('#ewChangeTitle').textContent=down?'감소 · 편출 및 비중 축소':'증가 · 신규 편입 및 비중 확대';
    const count=report.events.filter(e=>e.event===kinds[1]&&Math.abs(e.delta_pp)>=.1).length;
    root.querySelector('#ewSummary').innerHTML=[[report.counts[kinds[0]]||0,labels[kinds[0]]],[count,`0.10%p 이상 ${down?'축소':'확대'}`]].map(([v,t])=>`<div class="ew-card"><span>${t}</span><strong>${n(v,0)}</strong></div>`).join('');
    renderRows();
  }
  function renderPortfolio(){
    const fund=report.funds.find(f=>f.code===root.querySelector('#ewPortfolioFund').value);
    const p=fund?.portfolio, body=root.querySelector('#ewPortfolioRows');
    if(!p){root.querySelector('#ewPortfolioMeta').textContent='이 ETF의 전체 구성자료가 없어요.';body.innerHTML='';portfolioRows=[];return;}
    const query=root.querySelector('#ewPortfolioSearch').value.trim().toLowerCase();
    const kind=root.querySelector('#ewAssetType').value;
    portfolioRows=p.holdings.filter(r=>(!kind||r.asset_type===kind)&&(!query||`${r.name} ${r.code}`.toLowerCase().includes(query)));
    root.querySelector('#ewPortfolioName').textContent=fund.name;
    root.querySelector('#ewPortfolioMeta').textContent=`최근 수집 구성내역: ${p.date} 날짜 지정 조회 · ${p.date_status==='OFFICIAL_CROSS_CHECKED'?'TIME 운용사 원문 대조 완료':'API 응답에 기준일 미표기'} · 순자산 NAV 참고일 ${fundNav(fund)}${representative(fund)?' · 대표 ETF 목록 추가':''} · 실시간 보유내역이 아니에요.${unavailable(fund)?' · 전주 비교 불가: 현재 구성내역만 제공해요.':''}`;
    root.querySelector('#ewPortfolioStats').innerHTML=[[p.total_count,'전체 구성항목'],[`${n(p.total_weight)}%`,'제공 비중 합계'],[fundAum(fund),'선정 시 순자산']].map(([v,t])=>`<div class="ew-card"><span>${t}</span><strong>${esc(v)}</strong></div>`).join('');
    const w=p.weight_validation;
    root.querySelector('#ewWeightNote').textContent=w?.method==='SIGNED_VALUE_EXCLUDING_FUTURES_DENOMINATOR'?`선물 제외 비중 ${n(w.excluding_futures_weight)}% + 선물 표시 비중 ${n(w.futures_weight)}% = 전체 ${n(p.total_weight)}%. 선물 노출이 별도 합산된 원본값이에요. 각 행의 비중과 평가금액을 대조했으며, 100%로 재조정하지 않았어요.`:'';
    root.querySelector('#ewPortfolioCount').textContent=`${portfolioRows.length} / ${p.total_count}개 표시 · 비중 높은 순 · 현금·파생상품·다른 ETF도 포함`;
    body.innerHTML=portfolioRows.map((r,i)=>`<tr><td>${i+1}</td><td>${esc(r.name)}<span class="ew-code">${esc(r.code)}</span></td><td>${assetLabels[r.asset_type]}</td><td title="${r.weight}%">${n(r.weight)}%<span class="ew-weight-track"><span style="width:${Math.min(100,Math.max(0,r.weight))}%"></span></span></td><td>${q(r.quantity_per_cu)}</td><td>${n(r.value_krw,0)}</td></tr>`).join('')||'<tr><td colspan="6" class="ew-empty">조건에 맞는 구성항목이 없어요.</td></tr>';
  }
  function download(){
    const cell=v=>'"'+String(v).replace(/^[=+@-]/,'\t$&').replaceAll('"','""')+'"';
    const fund=report.funds.find(f=>f.code===root.querySelector('#ewPortfolioFund').value);
    const rows=activeView==='portfolio'?[['조회기준일','ETF코드','ETF','종목코드','종목','구분','비중%','1CU공개수량','1CU평가금액원'],...portfolioRows.map(r=>[fund.portfolio.date,fund.code,fund.name,r.code,r.name,assetLabels[r.asset_type],r.weight,r.quantity_per_cu,r.value_krw])]:[['이전일','현재일','ETF코드','ETF','종목코드','종목','변화','이전비중%','현재비중%','증감%p','이전1CU수량','현재1CU수량','수량증감'],...filtered.map(e=>[report.start_date,report.end_date,e.etf_code,e.etf_name,e.stock_code,e.stock_name,labels[e.event],e.old_weight,e.new_weight,e.delta_pp,e.old_quantity_per_cu,e.new_quantity_per_cu,e.quantity_delta])];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=activeView==='portfolio'?`ETF포트폴리오_${fund.code}_${fund.portfolio.date}.csv`:`ETF비중_${activeView==='decrease'?'감소':'증가'}_${report.start_date}_${report.end_date}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function draw(d){
    const ex=d.publication_exception;
    const approved=d.status==='APPROVED_PARTIAL_COMPARISON'&&d.start_date==='2026-11-06'&&d.end_date==='2026-11-13'&&d.raw_source_status==='PARTIAL_FAILURE'&&ex?.approved_by_user===true&&ex.approval_date==='2026-11-19'&&ex.comparison_funds===19&&ex.current_portfolios===20&&ex.missing_start_is_zero===false&&ex.unavailable_fund_codes?.length===1&&ex.unavailable_fund_codes[0]==='0262B0';
    if(d.schema_version!==1||!Array.isArray(d.funds)||!validScope(d)||!Array.isArray(d.events)||!Array.isArray(d.errors)||(!approved&&(d.status!=='COMPARED'||d.errors.length))) throw Error('ETF 비교 검증 또는 승인된 예외 범위가 일치하지 않아요.');
    if(approved&&(d.funds.filter(f=>f.status==='COMPARED').length!==19||d.errors.length!==1||d.funds.filter(unavailable).length!==1||!d.funds.some(f=>f.code==='0262B0'&&unavailable(f)&&f.old_rows===null)||d.events.some(e=>e.etf_code==='0262B0')||ex.compared_fund_codes?.length!==19||new Set(ex.compared_fund_codes).size!==19||d.funds.some(f=>f.status==='COMPARED'&&!ex.compared_fund_codes.includes(f.code))))throw Error('부분 비교의 분모·제외 종목 검증 실패');
    const ids=new Set(d.funds.map(f=>f.code));
    if(ids.size!==d.funds.length||d.events.some(e=>!ids.has(e.etf_code)||!labels[e.event]||![e.old_weight,e.new_weight,e.delta_pp,e.old_quantity_per_cu,e.new_quantity_per_cu,e.quantity_delta].every(Number.isFinite))) throw Error('구성자료 형식 오류');
    for(const fund of d.funds){
      const p=fund.portfolio;
      if(!p||p.date!==d.end_date||!Array.isArray(p.holdings)||p.holdings.length!==p.total_count||p.total_count!==fund.new_rows||new Set(p.holdings.map(r=>r.isin)).size!==p.total_count||p.holdings.some(r=>!assetLabels[r.asset_type]||![r.weight,r.quantity_per_cu,r.value_krw].every(Number.isFinite))||!Number.isFinite(p.total_weight)||Math.abs(p.holdings.reduce((sum,r)=>sum+r.weight,0)-p.total_weight)>.001||!validWeights(p))throw Error('현재 포트폴리오 완결성 검증 실패');
    }
    if(!approved&&d.funds.some(f=>f.status!=='COMPARED'))throw Error('ETF별 비교 상태 불일치');
    report=d;
    const age=(Date.now()-Date.parse(d.end_date+'T00:00:00+09:00'))/86400000;
    const grouped=new Map();
    for(const e of d.events){
      if(!(['NEW','UP'].includes(e.event)&&(e.event==='NEW'||e.delta_pp>=.1)))continue;
      if(!grouped.has(e.stock_code))grouped.set(e.stock_code,{name:e.stock_name,code:e.stock_code,items:[]});
      grouped.get(e.stock_code).items.push(e);
    }
    const overlap=[...grouped.values()].filter(s=>s.items.length>=2).sort((a,b)=>b.items.length-a.items.length||a.code.localeCompare(b.code));
    root.innerHTML=`<h2>ETF비중</h2><p class="ew-muted">${d.scope?`액티브 ETF 상위20 우선 + 대표 ${d.scope.added_count}개 추가 · 총 ${d.funds.length}개 (중복 ${d.scope.overlap_count}개 제외)`:'국내 주식 액티브 ETF 순자산 상위 20개'} · ${esc(d.start_date)} → ${esc(d.end_date)}${d.partial_week?' · 이번주 진행 중':''}</p>
      <div class="ew-subnav" role="group" aria-label="ETF비중 하위 메뉴"><button type="button" data-ew-tab="increase" aria-pressed="true" aria-controls="ewChanges">증가</button><button type="button" data-ew-tab="decrease" aria-pressed="false" aria-controls="ewChanges">감소</button><button type="button" data-ew-tab="portfolio" aria-pressed="false" aria-controls="ewPortfolio">현재 포트폴리오</button>${quarterButton}</div><section id="ewLeaders" hidden></section>
      ${approved?'<p class="ew-note">19/20개 비교 · 20개 현재 포트폴리오. 신규상장 0262B0는 11/6 시작자료가 없어 전주 비교 불가예요. 원천 부분실패와 사용자 승인 예외를 유지하며, 누락을 0이나 신규편입으로 처리하지 않았어요.</p>':''}
      ${age>10?'<p class="ew-note">업데이트 확인 필요: 10일 이상 지난 자료예요.</p>':''}
      <section id="ewChanges" aria-labelledby="ewChangeTitle"><h3 id="ewChangeTitle"></h3><div class="ew-cards ew-change-cards" id="ewSummary"></div>
      <p class="ew-muted">${approved?'비교 가능한 19개 요약 · 1개 전주 비교 불가':`전체 ${d.funds.length}개 요약`} · 건수는 ETF–종목 쌍 기준 · 비중 변화에는 주가 등락도 포함돼요.</p>
      <div class="ew-box"><div class="ew-controls">
      <label>ETF<select id="ewFund"><option value="">전체 ${d.funds.length}개</option>${fundOptions(d)}</select></label>
      <label>변화 유형<select id="ewKind"></select></label>
      <label>최소 비중변화<select id="ewThreshold"><option value="0.1">0.10%p</option><option value="0.5">0.50%p</option><option value="1">1.00%p</option><option value="0">미세변화 포함</option></select></label>
      <label>공개수량<select id="ewQuantity"><option value="">전체</option><option value="changed">수량도 변함</option><option value="same">수량 동일</option></select></label>
      <label class="ew-search">종목명 · 코드 검색<input id="ewSearch" type="search" placeholder="예: 삼성전자, 005930"></label></div>
      <p id="ewResultCount" class="ew-muted" aria-live="polite"></p><p class="ew-muted">작은 화면에서는 표를 좌우로 밀어 비중과 수량을 볼 수 있어요.</p>
      <div class="ew-scroll" tabindex="0" role="region" aria-label="ETF 구성종목 변화 표"><table><thead><tr><th>종목</th><th>ETF</th><th>구분</th><th>이전 비중</th><th>현재 비중</th><th>변화</th><th>공개수량 / 1CU</th><th>수량 증감</th></tr></thead><tbody id="ewRows"></tbody></table></div>
      <div class="ew-actions"><button id="ewDownload" type="button">현재 결과 CSV 저장</button></div><p class="ew-muted">수량은 1CU 공개값이에요. CU 크기 변경·기업행사를 확인하지 않아 실제 매매량으로 사용할 수 없어요.</p></div>
      </section>
      <section id="ewPortfolio" hidden aria-label="현재 포트폴리오"><div class="ew-box"><h3>현재 포트폴리오</h3><p class="ew-muted">ETF 하나를 선택해 전체 구성내역을 확인하세요. 최근 수집자료 기준으로 표시해요.</p><div class="ew-controls"><label>ETF 선택<select id="ewPortfolioFund">${fundOptions(d)}</select></label><label>자산 구분<select id="ewAssetType"><option value="">전체 구성항목</option>${Object.entries(assetLabels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label class="ew-search">종목명 · 코드 검색<input id="ewPortfolioSearch" type="search" placeholder="예: 삼성전자, 005930"></label></div><h3 id="ewPortfolioName"></h3><p id="ewPortfolioMeta" class="ew-muted"></p><div id="ewPortfolioStats" class="ew-cards ew-portfolio-cards"></div><p id="ewWeightNote" class="ew-muted"></p><p id="ewPortfolioCount" class="ew-muted" aria-live="polite"></p><p class="ew-muted">작은 화면에서는 표를 좌우로 밀어 보세요.</p><div class="ew-scroll" tabindex="0" role="region" aria-label="ETF 전체 포트폴리오 표"><table><thead><tr><th>순서</th><th>구성항목</th><th>구분</th><th>비중</th><th>공개수량 / 1CU</th><th>평가금액 / 1CU (원)</th></tr></thead><tbody id="ewPortfolioRows"></tbody></table></div><div class="ew-actions"><button type="button" id="ewPortfolioDownload">이 포트폴리오 CSV 저장</button></div><p class="ew-muted">비중·평가금액은 제공처 원값이에요. 수량 단위는 자산별로 다르며 펀드 전체 보유수량이 아니에요. 순자산은 기존 액티브 ETF 선정 시점의 표시값이에요. 대표 ETF의 순자산 미확인값은 0으로 표시하지 않아요.</p></div></section>
      <details class="ew-box" id="ewOverlap"><summary>여러 ETF에서 함께 편입·확대한 종목 (${overlap.length}개)</summary><p class="ew-muted">신규 또는 0.10%p 이상 확대 ETF 수예요. 가격 상승만으로도 여러 ETF의 비중이 함께 늘 수 있어요.</p><div class="ew-scroll"><table><thead><tr><th>종목</th><th>편입·확대 ETF</th><th>ETF 수</th></tr></thead><tbody>${overlap.map(s=>`<tr><td>${esc(s.name)}<span class="ew-code">${s.code}</span></td><td>${s.items.map(e=>`${esc(e.etf_name)} (${signed(e.delta_pp)}%p)`).join('<br>')}</td><td>${s.items.length}</td></tr>`).join('')}</tbody></table></div></details>
      <details class="ew-box"><summary>추적 대상 ${d.funds.length}개 · 순자산 및 검증 상태</summary><p class="ew-muted">선정 조회일 ${d.ranking_observed_date} · 순자산 단위 억원 · NAV 참고일은 순자산 자체의 별도 기준일과 구분해요.</p><div class="ew-scroll"><table><thead><tr><th>구분 · ETF</th><th>순자산 / NAV 참고일</th><th>신규 / 편출</th><th>원문 추가 대조</th></tr></thead><tbody>${d.funds.map(f=>`<tr><td>${representative(f)?'대표 · '+esc(f.representative_sector):f.rank+'.'} <a href="${link(f.source_url)}" target="_blank" rel="noopener">${esc(f.name)}</a><span class="ew-code">${f.code}</span></td><td>${fundAum(f)}<br>${esc(fundNav(f))}</td><td>${unavailable(f)?'전주 비교 불가':`${f.counts.NEW||0} / ${f.counts.EXIT||0}`}</td><td>${f.official_checked?'TIME 운용사 양일 일치':'날짜 지정 API · 원문 미대조'}</td></tr>`).join('')}</tbody></table></div></details>
      <details class="ew-box"><summary>출처와 비교 기준</summary><p>${esc(d.source)}</p><ul>${d.limitations.map(s=>`<li>${esc(s)}</li>`).join('')}</ul><p class="ew-muted">수집 ${esc(d.generated_at)} · 자동 주문이나 매수 추천이 아니에요.</p></details>`;
    for(const id of ['ewFund','ewKind','ewThreshold','ewQuantity'])root.querySelector('#'+id).addEventListener('change',renderRows);
    root.querySelector('#ewSearch').addEventListener('input',renderRows);
    root.querySelector('#ewDownload').addEventListener('click',download);
    root.querySelectorAll('[data-ew-tab]').forEach(b=>b.addEventListener('click',()=>{selectView(b.dataset.ewTab);history.replaceState(null,'',`#etf-weights/${b.dataset.ewTab}`);}));
    for(const id of ['ewPortfolioFund','ewAssetType'])root.querySelector('#'+id).addEventListener('change',renderPortfolio);
    root.querySelector('#ewPortfolioSearch').addEventListener('input',renderPortfolio);
    root.querySelector('#ewPortfolioDownload').addEventListener('click',download);
    selectView(location.hash.match(/^#etf-weights\/(increase|decrease|portfolio|leaders)$/)?.[1]||'increase');root.dataset.state='ready';
  }
  async function load(){
    try{
      const embedded=document.getElementById('etfWeightsData');
      if(embedded)draw(JSON.parse(embedded.textContent));
      else {const response=await fetch('etf-weights/latest.json?t='+Date.now(),{cache:'no-store'});if(!response.ok)throw Error(`자료 요청 실패 (${response.status})`);draw(await response.json());}
    }catch(e){root.dataset.state='error';root.innerHTML=`<h2>ETF비중</h2><p class="ew-note">비교자료를 표시할 수 없어요: ${esc(e.message)}. 자료 누락을 무변동으로 처리하지 않아요.</p><div class="ew-subnav"><button data-ew-tab="increase">구성비중</button>${quarterButton}</div><section id="ewLeaders" hidden></section>`;
      report=null;
      root.querySelectorAll('[data-ew-tab]').forEach(b=>b.onclick=()=>{location.hash='etf-weights/'+b.dataset.ewTab;selectView(b.dataset.ewTab);});
      selectView(location.hash.endsWith('/leaders')?'leaders':'increase');}
  }
  const activate=()=>{const match=location.hash.match(/^#etf-weights(?:\/(increase|decrease|portfolio|leaders))?$/);if(match){if(typeof window.showDashboardTab==='function')window.showDashboardTab('etf-weights');if(root.querySelector('#ewLeaders'))selectView(match[1]||'increase');}};
  window.addEventListener('hashchange',activate);activate();load();
})();
