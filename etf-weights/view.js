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
    }catch(e){panel.dataset.state='error';panel.textContent='분기 자료를 표시할 수 없습니다. '+e.message;}
  }
  function showQuarter(){
    const q=quarterData.quarters.find(v=>v.id===root.querySelector('#eqQuarter').value);
    root.querySelector('#eqResults').innerHTML=`
      <p class="ew-muted">자료 기준일 ${esc(q.as_of)} · 국내 섹터 ETF ${n(q.snapshot_etfs,0)}개 · 조회 시점 가격 기준</p>
      <div class="eq-stats"><span>집계 <b>${q.days}일</b></span><span>표시 <b>${q.rows.length}개</b></span><span>20일선 아래 <b>${q.below}개 숨김</b></span>${q.unknown?`<span>가격 미확인 ${q.unknown}개 숨김</span>`:''}</div>
      <p>조건충족 TOP10에 자주 든 섹터부터 표시합니다. 동률은 A급 일수, 1위 횟수 순으로 비교합니다.</p>
      <details class="eq-info"><summary>집계 기준 · 누락 ${q.missing.length}일 · 선정 0개 ${q.zero}일</summary>
      <p>분기마다 새로 집계하며 A급(주도)과 B급(반등)을 모두 셉니다. 기준일 대표 ETF가 20일선 이상인 섹터만 표시합니다. 대표 ETF가 달라져도 섹터의 과거 진입 기록은 유지합니다. 진입률은 진입일 수를 자료가 있는 거래일 수로 나눈 값입니다. 종가 확정 여부는 검증하지 않았습니다.</p>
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
    root.querySelector('#ewPortfolioMeta').textContent=`최근 수집 구성내역: ${p.date} 날짜 지정 조회 · ${p.date_status==='OFFICIAL_CROSS_CHECKED'?'TIME 운용사 원문 대조 완료':'API 응답에 기준일 미표기'} · 순자산 NAV 참고일 ${fund.nav_reference_date} · 실시간 보유내역이 아니에요.${unavailable(fund)?' · 전주 비교 불가: 현재 구성내역만 제공해요.':''}`;
    root.querySelector('#ewPortfolioStats').innerHTML=[[p.total_count,'전체 구성항목'],[`${n(p.total_weight)}%`,'제공 비중 합계'],[`${n(fund.aum_eok,0)}억`,'선정 시 순자산']].map(([v,t])=>`<div class="ew-card"><span>${t}</span><strong>${esc(v)}</strong></div>`).join('');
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
    if(d.schema_version!==1||!Array.isArray(d.funds)||d.funds.length!==20||!Array.isArray(d.events)||!Array.isArray(d.errors)||(!approved&&(d.status!=='COMPARED'||d.errors.length))) throw Error('ETF 비교 검증 또는 승인된 예외 범위가 일치하지 않아요.');
    if(approved&&(d.funds.filter(f=>f.status==='COMPARED').length!==19||d.errors.length!==1||d.funds.filter(unavailable).length!==1||!d.funds.some(f=>f.code==='0262B0'&&unavailable(f)&&f.old_rows===null)||d.events.some(e=>e.etf_code==='0262B0')||ex.compared_fund_codes?.length!==19||new Set(ex.compared_fund_codes).size!==19||d.funds.some(f=>f.status==='COMPARED'&&!ex.compared_fund_codes.includes(f.code))))throw Error('부분 비교의 분모·제외 종목 검증 실패');
    const ids=new Set(d.funds.map(f=>f.code));
    if(ids.size!==20||d.events.some(e=>!ids.has(e.etf_code)||!labels[e.event]||![e.old_weight,e.new_weight,e.delta_pp,e.old_quantity_per_cu,e.new_quantity_per_cu,e.quantity_delta].every(Number.isFinite))) throw Error('구성자료 형식 오류');
    for(const fund of d.funds){
      const p=fund.portfolio;
      if(!p||p.date!==d.end_date||!Array.isArray(p.holdings)||p.holdings.length!==p.total_count||p.total_count!==fund.new_rows||new Set(p.holdings.map(r=>r.isin)).size!==p.total_count||p.holdings.some(r=>!assetLabels[r.asset_type]||![r.weight,r.quantity_per_cu,r.value_krw].every(Number.isFinite))||!Number.isFinite(p.total_weight)||Math.abs(p.holdings.reduce((sum,r)=>sum+r.weight,0)-p.total_weight)>.001||!validWeights(p))throw Error('현재 포트폴리오 완결성 검증 실패');
    }
    report=d;
    const age=(Date.now()-Date.parse(d.end_date+'T00:00:00+09:00'))/86400000;
    const grouped=new Map();
    for(const e of d.events){
      if(!(['NEW','UP'].includes(e.event)&&(e.event==='NEW'||e.delta_pp>=.1)))continue;
      if(!grouped.has(e.stock_code))grouped.set(e.stock_code,{name:e.stock_name,code:e.stock_code,items:[]});
      grouped.get(e.stock_code).items.push(e);
    }
    const overlap=[...grouped.values()].filter(s=>s.items.length>=2).sort((a,b)=>b.items.length-a.items.length||a.code.localeCompare(b.code));
    root.innerHTML=`<h2>ETF비중</h2><p class="ew-muted">국내 주식 액티브 ETF 순자산 상위 20개 · ${esc(d.start_date)} → ${esc(d.end_date)}${d.partial_week?' · 이번주 진행 중':''}</p>
      <div class="ew-subnav" role="group" aria-label="ETF비중 하위 메뉴"><button type="button" data-ew-tab="increase" aria-pressed="true" aria-controls="ewChanges">증가</button><button type="button" data-ew-tab="decrease" aria-pressed="false" aria-controls="ewChanges">감소</button><button type="button" data-ew-tab="portfolio" aria-pressed="false" aria-controls="ewPortfolio">현재 포트폴리오</button>${quarterButton}</div><section id="ewLeaders" hidden></section>
      ${approved?'<p class="ew-note">19/20개 비교 · 20개 현재 포트폴리오. 신규상장 0262B0는 11/6 시작자료가 없어 전주 비교 불가예요. 원천 부분실패와 사용자 승인 예외를 유지하며, 누락을 0이나 신규편입으로 처리하지 않았어요.</p>':''}
      ${age>10?'<p class="ew-note">업데이트 확인 필요: 10일 이상 지난 자료예요.</p>':''}
      <section id="ewChanges" aria-labelledby="ewChangeTitle"><h3 id="ewChangeTitle"></h3><div class="ew-cards ew-change-cards" id="ewSummary"></div>
      <p class="ew-muted">${approved?'비교 가능한 19개 요약 · 1개 전주 비교 불가':'전체 20개 요약'} · 건수는 ETF–종목 쌍 기준 · 비중 변화에는 주가 등락도 포함돼요.</p>
      <div class="ew-box"><div class="ew-controls">
      <label>ETF<select id="ewFund"><option value="">전체 20개</option>${d.funds.map(f=>`<option value="${esc(f.code)}">${f.rank}. ${esc(f.name)}${unavailable(f)?' · 전주 비교 불가':''}</option>`).join('')}</select></label>
      <label>변화 유형<select id="ewKind"></select></label>
      <label>최소 비중변화<select id="ewThreshold"><option value="0.1">0.10%p</option><option value="0.5">0.50%p</option><option value="1">1.00%p</option><option value="0">미세변화 포함</option></select></label>
      <label>공개수량<select id="ewQuantity"><option value="">전체</option><option value="changed">수량도 변함</option><option value="same">수량 동일</option></select></label>
      <label class="ew-search">종목명 · 코드 검색<input id="ewSearch" type="search" placeholder="예: 삼성전자, 005930"></label></div>
      <p id="ewResultCount" class="ew-muted" aria-live="polite"></p><p class="ew-muted">작은 화면에서는 표를 좌우로 밀어 비중과 수량을 볼 수 있어요.</p>
      <div class="ew-scroll" tabindex="0" role="region" aria-label="ETF 구성종목 변화 표"><table><thead><tr><th>종목</th><th>ETF</th><th>구분</th><th>이전 비중</th><th>현재 비중</th><th>변화</th><th>공개수량 / 1CU</th><th>수량 증감</th></tr></thead><tbody id="ewRows"></tbody></table></div>
      <div class="ew-actions"><button id="ewDownload" type="button">현재 결과 CSV 저장</button></div><p class="ew-muted">수량은 1CU 공개값이에요. CU 크기 변경·기업행사를 확인하지 않아 실제 매매량으로 사용할 수 없어요.</p></div>
      </section>
      <section id="ewPortfolio" hidden aria-label="현재 포트폴리오"><div class="ew-box"><h3>현재 포트폴리오</h3><p class="ew-muted">ETF 하나를 선택해 전체 구성내역을 확인하세요. 최근 수집자료 기준으로 표시해요.</p><div class="ew-controls"><label>ETF 선택<select id="ewPortfolioFund">${d.funds.map(f=>`<option value="${esc(f.code)}">${f.rank}. ${esc(f.name)}${unavailable(f)?' · 전주 비교 불가':''}</option>`).join('')}</select></label><label>자산 구분<select id="ewAssetType"><option value="">전체 구성항목</option>${Object.entries(assetLabels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label class="ew-search">종목명 · 코드 검색<input id="ewPortfolioSearch" type="search" placeholder="예: 삼성전자, 005930"></label></div><h3 id="ewPortfolioName"></h3><p id="ewPortfolioMeta" class="ew-muted"></p><div id="ewPortfolioStats" class="ew-cards ew-portfolio-cards"></div><p id="ewWeightNote" class="ew-muted"></p><p id="ewPortfolioCount" class="ew-muted" aria-live="polite"></p><p class="ew-muted">작은 화면에서는 표를 좌우로 밀어 보세요.</p><div class="ew-scroll" tabindex="0" role="region" aria-label="ETF 전체 포트폴리오 표"><table><thead><tr><th>순서</th><th>구성항목</th><th>구분</th><th>비중</th><th>공개수량 / 1CU</th><th>평가금액 / 1CU (원)</th></tr></thead><tbody id="ewPortfolioRows"></tbody></table></div><div class="ew-actions"><button type="button" id="ewPortfolioDownload">이 포트폴리오 CSV 저장</button></div><p class="ew-muted">비중·평가금액은 제공처 원값이에요. 수량 단위는 자산별로 다르며 펀드 전체 보유수량이 아니에요. 순자산은 ETF 선정 시점의 표시값이에요.</p></div></section>
      <details class="ew-box" id="ewOverlap"><summary>여러 ETF에서 함께 편입·확대한 종목 (${overlap.length}개)</summary><p class="ew-muted">신규 또는 0.10%p 이상 확대 ETF 수예요. 가격 상승만으로도 여러 ETF의 비중이 함께 늘 수 있어요.</p><div class="ew-scroll"><table><thead><tr><th>종목</th><th>편입·확대 ETF</th><th>ETF 수</th></tr></thead><tbody>${overlap.map(s=>`<tr><td>${esc(s.name)}<span class="ew-code">${s.code}</span></td><td>${s.items.map(e=>`${esc(e.etf_name)} (${signed(e.delta_pp)}%p)`).join('<br>')}</td><td>${s.items.length}</td></tr>`).join('')}</tbody></table></div></details>
      <details class="ew-box"><summary>추적 대상 20개 · 순자산 및 검증 상태</summary><p class="ew-muted">선정 조회일 ${d.ranking_observed_date} · 순자산 단위 억원 · NAV 참고일은 순자산 자체의 별도 기준일과 구분해요.</p><div class="ew-scroll"><table><thead><tr><th>순위 · ETF</th><th>순자산 / NAV 참고일</th><th>신규 / 편출</th><th>원문 추가 대조</th></tr></thead><tbody>${d.funds.map(f=>`<tr><td>${f.rank}. <a href="${link(f.source_url)}" target="_blank" rel="noopener">${esc(f.name)}</a><span class="ew-code">${f.code}</span></td><td>${n(f.aum_eok,0)}억원<br>${esc(f.nav_reference_date)}</td><td>${unavailable(f)?'전주 비교 불가':`${f.counts.NEW||0} / ${f.counts.EXIT||0}`}</td><td>${f.official_checked?'TIME 운용사 양일 일치':'날짜 지정 API · 원문 미대조'}</td></tr>`).join('')}</tbody></table></div></details>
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
