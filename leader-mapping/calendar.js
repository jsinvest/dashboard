(() => {
  'use strict';
  const $=s=>document.querySelector(s);
  const markets=[['KOSPI','코스피','ks'],['KOSDAQ','코스닥','kq']];
  const names=['일','월','화','수','목','금','토'];
  const fmt=d=>d.slice(0,4)+'.'+d.slice(4,6)+'.'+d.slice(6);
  const md=d=>Number(d.slice(4,6))+'/'+Number(d.slice(6));
  const quarter=d=>Math.ceil(Number(d.slice(4,6))/3);
  const add=(host,tag,text,cls)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    if(cls) node.className=cls;
    host.append(node);
    return node;
  };
  const anchor=$('#tossRanks .tr-search');
  if(!anchor) return;
  const calendar=document.createElement('section');
  calendar.id='lc';
  calendar.setAttribute('aria-label','시장별 주도 업종 달력');
  anchor.after(calendar);
  let days,missing,dates;
  try {
    ({days,missing}=JSON.parse($('#leaderCalendarData').textContent));
    dates=Object.keys(days).sort();
    for(const [m] of markets){
      const seen=new Set();
      for(const [sector,history] of Object.entries(leaderRankSource[m].history)){
        for(const [d,rank,leader] of history.d){
          if(rank>5) continue;
          const entry=days[d][m][rank-1];
          if(entry.sector!==sector || entry.stocks[0][0]!==leader || seen.has(d+rank)) throw Error('Rank mismatch');
          seen.add(d+rank);
        }
      }
      if(!dates.length || seen.size!==5*dates.length || dates.some(d=>days[d][m].length!==5)) throw Error('Incomplete map');
    }
    if(!$('.daily-leader-date').textContent.includes(fmt(dates.at(-1)).replaceAll('.','-'))) throw Error('Map date');
  } catch {
    calendar.textContent='달력과 누적 순위가 일치하지 않아 날짜별 맵을 표시할 수 없습니다.';
    return;
  }
  const latest=dates.at(-1);
  const months=[...new Set(dates.map(d=>d.slice(0,6)))];
  calendar.innerHTML='<header><div class="lc-controls"><button aria-label="이전 달">‹</button><h3 aria-live="polite"></h3><button aria-label="다음 달">›</button><button class="lc-latest">최근 거래일</button></div>'+
    '<div class="lc-basis"></div><button class="lc-more" aria-expanded="false" aria-controls="lcCounts">전체 업종 보기</button></header>'+
    '<div id="lcCounts"></div><div class="lc-grid"></div>'+
    '<footer>날짜를 선택하면 업종과 대표 종목을 볼 수 있습니다.<span></span></footer>';
  $('#trHeader h2').textContent='주도주 맵핑';
  calendar.insertAdjacentHTML('afterend','<h3 class="lc-sub">토스증권 업종 분류</h3>');
  // Keep the existing search results adjacent to the input during a search.
  const syncSearch=()=>{calendar.hidden=!!$('#trQuery').value.trim()};
  new MutationObserver(syncSearch).observe($('#trTree'),{childList:true});
  syncSearch();
  const grid=calendar.querySelector('.lc-grid');
  const [prev,next,last]=calendar.querySelectorAll('.lc-controls button');
  const more=$('#lc .lc-more');
  let currentMonth,selected,market='all';

  function counts(ym){
    const monthDays=dates.filter(d=>d.startsWith(ym));
    const q=quarter(ym);
    const inQuarter=d=>d.slice(0,4)===ym.slice(0,4) && quarter(d)===q;
    const qDays=dates.filter(inQuarter);
    const gaps=missing.filter(inQuarter);
    const range=ds=>md(ds[0])+'–'+md(ds.at(-1))+' · '+ds.length+'일';
    const basis=$('#lc .lc-basis');
    basis.replaceChildren();
    add(basis,'b','55개 업종 중 시장별 1위 등장일 수');
    add(basis,'span',Number(ym.slice(4))+'월 '+range(monthDays));
    add(basis,'span',q+'분기 '+range(qDays));
    if(gaps.length) add(basis,'small',gaps.map(md).join(', ')+' 자료 누락');
    const host=$('#lcCounts');
    host.replaceChildren();
    for(const [m,ko,css] of markets){
      // One date key per market. Rankings 2–5 never enter either count.
      const tally=new Map();
      for(const d of qDays){
        const sector=days[d][m][0].sector;
        if(!tally.has(sector)) tally.set(sector,{sector,month:0,quarter:0});
        const row=tally.get(sector);
        row.quarter++;
        if(d.startsWith(ym)) row.month++;
      }
      const list=[...tally.values()].sort((a,b)=>b.month-a.month || b.quarter-a.quarter || a.sector.localeCompare(b.sector,'ko'));
      const table=add(host,'table','',css);
      table.setAttribute('aria-label',ko+' 월간·분기 1위 등장일 수');
      const header=table.createTHead().insertRow();
      for(const title of [ko,Number(ym.slice(4))+'월',q+'분기']) add(header,'th',title).scope='col';
      const body=table.createTBody();
      for(const r of list){
        const tr=body.insertRow();
        add(tr,'th',r.sector).scope='row';
        add(tr,'td',r.month+'회');
        add(tr,'td',r.quarter+'회');
      }
    }
  }
  more.onclick=()=>{
    const expanded=$('#lcCounts').classList.toggle('expanded');
    more.setAttribute('aria-expanded',String(expanded));
    more.textContent=expanded?'상위 3개만 보기':'전체 업종 보기';
  };
  function month(ym){
    currentMonth=months.indexOf(ym);
    const y=+ym.slice(0,4),m=+ym.slice(4);
    $('#lc h3').textContent=y+'년 '+m+'월';
    prev.disabled=currentMonth===0;
    next.disabled=currentMonth===months.length-1;
    counts(ym);
    $('#lc footer span').textContent=fmt(dates[0])+' – '+fmt(latest)+' · '+dates.length+'거래일 · 종가 확정 미검증';
    grid.replaceChildren();
    for(const name of names) add(grid,'b',name);
    const offset=new Date(y,m-1,1).getDay(), length=new Date(y,m,0).getDate();
    for(let i=1-offset;i<=length+(7-(offset+length)%7)%7;i++){
      const day=ym+String(i).padStart(2,'0');
      const row=days[day];
      const cell=add(grid,row?'button':'div','');
      if(i<1 || i>length) continue;
      add(cell,'strong',i);
      if(!row){
        if(missing.includes(day)) add(cell,'small','자료 누락');
        continue;
      }
      cell.dataset.date=day;
      if(day===latest) cell.dataset.latest="";
      cell.setAttribute('aria-haspopup','dialog');
      cell.setAttribute('aria-expanded','false');
      cell.setAttribute('aria-controls','lcDetail');
      cell.setAttribute('aria-label',fmt(day)+' '+markets.map(([mk,ko])=>ko+' '+row[mk][0].sector).join(', '));
      for(const [mk,ko,css] of markets) add(cell,'span',row[mk][0].sector,css);
      cell.onclick=()=>show(day);
    }
  }
  prev.onclick=()=>month(months[currentMonth-1]);
  next.onclick=()=>month(months[currentMonth+1]);
  last.onclick=()=>show(latest);
  month(latest.slice(0,6));

  const dialog=document.createElement('dialog');
  dialog.id='lcDetail';
  dialog.setAttribute('aria-labelledby','lcTitle');
  dialog.innerHTML='<header><div><h2 id="lcTitle" aria-live="polite"></h2><p></p></div>'+
    '<div class="lc-controls"><button aria-label="이전 거래일">‹</button><button aria-label="다음 거래일">›</button><button aria-label="닫기" autofocus>×</button></div></header>'+
    '<div class="lc-scroll"><div class="daily-leader-subtoolbar"><span>당일 시장</span><div class="daily-leader-tabs" aria-label="선택일 시장"></div></div>'+
    '<div class="daily-ecosystem"><div class="daily-ecosystem-title"></div><div class="daily-ecosystem-board"></div><div class="daily-sector-detail"></div></div></div>';
  document.body.append(dialog);
  const [before,after,close]=dialog.querySelectorAll('header button');
  const scroller=$('#lcDetail .lc-scroll');
  const board=$('#lcDetail .daily-ecosystem-board');
  const detail=$('#lcDetail .daily-sector-detail');
  for(const [value,label] of [['all','통합'],...markets]){
    const tab=add($('#lcDetail .daily-leader-tabs'),'button',label,'lc-tab');
    tab.dataset.lcMarket=value;
    tab.onclick=()=>{market=value;renderMap()};
  }
  before.onclick=()=>show(dates[dates.indexOf(selected)-1]);
  after.onclick=()=>show(dates[dates.indexOf(selected)+1]);
  close.onclick=()=>dialog.close();
  dialog.onclick=e=>{if(e.target===dialog && e.clientX<dialog.getBoundingClientRect().left) dialog.close()};
  dialog.onclose=()=>{
    document.documentElement.classList.remove('lc-open');
    const cell=grid.querySelector('[aria-expanded="true"]');
    cell?.setAttribute('aria-expanded','false');
    cell?.focus({preventScroll:true});
    cell?.scrollIntoView({block:'nearest'});
  };
  window.addEventListener('hashchange',()=>{if(dialog.open) dialog.close()});
  function show(day){
    selected=day;
    if(!day.startsWith(months[currentMonth])) month(day.slice(0,6));
    const idx=dates.indexOf(day);
    before.disabled=idx===0;
    after.disabled=day===latest;
    const weekday=new Date(+day.slice(0,4),+day.slice(4,6)-1,+day.slice(6)).getDay();
    $('#lcTitle').textContent=fmt(day)+' ('+names[weekday]+')';
    const clock=days[day].clock;
    $('#lcDetail header p').textContent=(clock?clock+' 생성본':'생성 시각 미확인')+' · 종가 확정 미검증';
    grid.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded','false');
    const cell=grid.querySelector('[data-date="'+day+'"]');
    cell.setAttribute('aria-expanded','true');
    renderMap();
    if(!dialog.open){
      document.documentElement.classList.add('lc-open');
      dialog.showModal();
    }
    if(matchMedia('(min-width:1250px)').matches) cell.scrollIntoView({block:'nearest'});
  }

  function showStocks(m,i){
    const entry=days[selected][m][i];
    detail.replaceChildren();
    for(const node of board.querySelectorAll('[data-lc-rank]')){
      const on=node.dataset.lcRank===m+i;
      node.classList.toggle('selected',on);
      node.setAttribute('aria-pressed',String(on));
    }
    const heading=add(detail,'div','','daily-sector-detail-head');
    add(heading,'b',entry.sector+' · '+m+' '+(i+1)+'위');
    add(heading,'span','표본 '+entry.sample+'종목'+(entry.sample<=2?' · 소표본':'')+' · 주도점수 순');
    const list=add(detail,'div','','daily-sector-detail-grid');
    const prefix=m==='KOSPI'?'ks':'kq';
    const today=selected===latest?leaderCalendarLatest[prefix+(i||'Center')]:null;
    const exact=today?.name===entry.sector && today.stocks.length===entry.stocks.length &&
      today.stocks.every((s,j)=>s.market===m && s.name===entry.stocks[j][0]);
    entry.stocks.forEach(([name,score],j)=>{
      const item=add(list,'div','','daily-detail-stock');
      const head=add(item,'div','','daily-detail-stock-head');
      add(head,'b',(j+1)+'순위 · '+name);
      add(head,'span','주도점수 '+score);
      if(exact){
        const s=today.stocks[j];
        add(item,'small',s.state+' · '+s.metric);
        add(item,'small',s.v2,'daily-v2-check');
      }
    });
    if(exact){
      window.LeaderSectorNews?.render(detail,{tradeDate:selected,market:m,sector:entry.sector,targets:entry.stocks.map(s=>s[0])});
    }else{
      add(detail,'p','당시 원본의 주도점수 상위 최대 5종목입니다. 과거 V2와 뉴스는 표시하지 않습니다.');
    }
    detail.scrollIntoView({block:'nearest'});
  }

  function renderMap(){
    board.replaceChildren();
    detail.replaceChildren();
    for(const tab of dialog.querySelectorAll('[data-lc-market]')){
      tab.setAttribute('aria-pressed',String(tab.dataset.lcMarket===market));
    }
    $('#lcDetail .daily-ecosystem-title').textContent='업종을 눌러 종목'+(selected===latest?'과 관련 뉴스':'')+' 보기 · 점선은 시장 내 강도 비교';
    for(const [m,ko,css] of markets){
      if(market!=='all' && m!==market) continue;
      const entries=days[selected][m];
      const card=add(board,'section','','eco-market-card');
      card.dataset.lcCard=m;
      const title=add(card,'div','','eco-market-label '+css);
      add(title,'b',ko);
      add(title,'span',entries[0].sector+' · '+entries[0].stocks[0][0]);
      // Reuse only the map's geometry. No current-day handlers or selectors on past dates.
      const svg=$('#leaderDailyPane [data-eco-market="'+m+'"] svg').cloneNode(true);
      for(const line of svg.querySelectorAll('[data-eco-link]')) line.removeAttribute('data-eco-link');
      for(const n of svg.querySelectorAll('.active,.selected,.eco-dim')) n.classList.remove('active','selected','eco-dim');
      svg.setAttribute('role','group');
      card.append(svg);
      const buttons=add(card,'div','','lc-stocks');
      svg.querySelectorAll('.eco-node').forEach((node,i)=>{
        const {sector,label,sample,stocks}=entries[i];
        const name=stocks[0][0];
        node.removeAttribute('data-eco-sector');
        node.removeAttribute('data-node-market');
        node.querySelector('.eco-kicker').textContent=sample===1?'단일 종목 집중':i?'비교 '+(i+1)+'위 · '+sample+'종목':'시장별 상대강도 후보';
        const sectorText=node.querySelector('.eco-name');
        sectorText.textContent=label;
        const text=node.querySelector('.eco-score');
        text.textContent=name;
        text.removeAttribute('textLength');
        const button=add(buttons,'button',(i+1)+'위  '+sector+' · '+name);
        for(const target of [node,button]){
          target.dataset.lcRank=m+i;
          target.setAttribute('aria-label',ko+' '+button.textContent);
          target.setAttribute('aria-pressed','false');
          target.onclick=()=>showStocks(m,i);
        }
        node.onkeydown=e=>{
          if(e.key==='Enter'||e.key===' '){e.preventDefault();showStocks(m,i)}
        };
      });
    }
    scroller.scrollTop=0;
    requestAnimationFrame(()=>{
      for(const text of board.querySelectorAll('.eco-name,.eco-score,.eco-kicker')){
        const max=text.closest('.leader-center')?138:98;
        if(text.getComputedTextLength()>max){
          text.setAttribute('lengthAdjust','spacingAndGlyphs');
          text.setAttribute('textLength',max);
        }
      }
    });
  }
})();
