(() => {
  'use strict';
  const root = document.getElementById('leaderRanks');
  if (!root) return;
  const get = id => root.querySelector('#lr' + id);
  const input = get('Query'), browse = get('Browse'), list = get('List');
  const market = get('Market'), limit = get('Limit'), body = get('Body');

  // Search shortcuts only. Never fold several sector ranks into a new rank.
  const groups = {
    '전력·에너지': ['전력기기·전선·전력망','전력·유틸리티','원전','신재생','가스·LNG·도시가스','수소·연료전지','정유·석유제품·LPG','2차전지','ESS·에너지저장'],
    '소비·생활': ['유통','식음료','화장품·패션·생활소비재','생활·레저용품','여행·레저','교육','렌탈·구독서비스'],
    '제조·산업재': ['기계·산업장비','로봇·자동화','자동차·일반부품','전장·자율주행부품','조선·해양','방산','항공우주·위성','반도체','전자부품·디스플레이','정밀·첨단소재'],
    'IT·통신·미디어': ['소프트웨어·IT서비스','인터넷·플랫폼','통신장비·광네트워크','통신서비스','콘텐츠·미디어·엔터','게임'],
    '금융·지주': ['은행·금융지주','증권·벤처금융','보험','결제·핀테크·신용정보','지주·종합상사','리츠·부동산'],
    '건설·운송': ['건설','건자재·시멘트','플랜트·인프라','물류','항공','해운'],
    '소재·화학': ['철강','강관','비철금속','범용화학','플라스틱·고무소재','포장·제지','농업·비료·사료'],
    '건강·환경·서비스': ['제약·바이오','의료기기·진단','환경·폐기물','시험·인증·리서치']
  };
  const shortcuts = {
    소비: groups['소비·생활'], 소비재: groups['소비·생활'], 제조: groups['제조·산업재'],
    제조업: groups['제조·산업재'], 금융: groups['금융·지주'], 에너지: groups['전력·에너지'],
    IT: groups['IT·통신·미디어'], 배터리: ['2차전지','ESS·에너지저장'], 헬스케어: ['제약·바이오','의료기기·진단']
  };
  const key = s => s.normalize('NFC').toUpperCase().replace(/[\s·/,&.-]/g,'');
  const format = s => s.slice(0,4)+'.'+s.slice(4,6)+'.'+s.slice(6);
  const names = {KOSPI:'코스피', KOSDAQ:'코스닥'};
  const records = [], sectors = new Set(), dates = new Set();
  const ranks = new Set(), entries = new Set();
  try {
    for (const m of Object.keys(names)) {
      for (const [sector, history] of Object.entries(leaderRankSource[m].history)) {
        sectors.add(sector);
        for (const [date,rank,leader] of history.d) {
          const id = date + m;
          if (!/^\d{8}$/.test(date) || !Number.isInteger(rank) || rank<1 || rank>15 ||
              !leader || ranks.has(id+rank) || entries.has(id+sector)) throw Error('invalid history');
          dates.add(date);
          ranks.add(id+rank);
          entries.add(id+sector);
          records.push({date,market:m,sector,rank,leader});
        }
      }
    }
    if (!dates.size || records.length !== dates.size*30) throw Error('incomplete history');
  } catch {
    root.textContent = '업종 순위 이력을 확인할 수 없습니다. 새로고침 후 다시 시도하세요.';
    return;
  }
  records.sort((a,b) => b.date.localeCompare(a.date) || a.rank-b.rank || a.market.localeCompare(b.market));
  const note = document.querySelector('#leaderCumulativePane .daily-v2-audit')?.textContent || '';
  const gap = note.match(/누락 거래일[^·]+/)?.[0].trim();
  get('Source').textContent = format(records.at(-1).date)+' ~ '+format(records[0].date)+' · '+dates.size+
    '거래일 · 시장별 상위 15위만 집계 · 장중 자료 포함'+(gap?' · '+gap:'');
  function add(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (cls) el.className=cls;
    el.textContent=text;
    parent.append(el);
    return el;
  }
  function toggle(open) {
    list.hidden=!open;
    browse.setAttribute('aria-expanded',String(open));
    browse.textContent=open?'목록 닫기':sectors.size+'개 업종 보기';
  }
  function pick(value, exact) {
    input.value=value;
    exactSector=exact?value:'';
    market.value='';
    limit.value='15';
    toggle(false);
    render();
  }
  function chip(parent, text, exact=false) {
    const button=add(parent,'button',text);
    button.type='button';
    button.onclick=()=>pick(text,exact);
  }
  ['전력','소비','제조'].forEach(word=>chip(get('Quick'),word));
  const unlisted=new Set(sectors);
  for (const [name, members] of Object.entries({...groups,'기타':[...sectors]})) {
    const available=members.filter(s=>unlisted.delete(s));
    if (!available.length) continue;
    const block=add(list,'div','');
    add(block,'b',name);
    available.forEach(s=>chip(block,s,true));
  }
  toggle(false);
  browse.onclick=()=>toggle(list.hidden);
  let exactSector='';
  function render() {
    const query=key(input.value);
    get('Results').hidden=!query;
    body.replaceChildren();
    if (!query) return;
    const matches=new Set([...sectors].filter(s=>exactSector ? s===exactSector :
      key(s).includes(query) || (Object.hasOwn(shortcuts,query) && shortcuts[query].includes(s))));
    const rows=records.filter(r=>matches.has(r.sector) && (!market.value || market.value===r.market) && r.rank<=Number(limit.value));
    const first=rows.filter(r=>r.rank===1).length;
    get('Count').textContent=new Set(rows.map(r=>r.date)).size+'일 · '+rows.length+'건 · 1위 '+first+'회';
    if (!rows.length) {
      add(body,'p',matches.size?'해당 시장과 순위 범위에 기록이 없습니다.':'일치하는 업종이 없습니다. 업종 목록에서 선택해 보세요.');
      return;
    }
    const table=add(body,'table','');
    table.setAttribute('aria-label','날짜별 업종 순위와 당시 대표주');
    const head=table.createTHead().insertRow();
    ['날짜','시장','순위','업종','대표주'].forEach(x=>add(head,'th',x).scope='col');
    const tbody=table.createTBody();
    const addRows=(start,end)=>{
      for (const r of rows.slice(start,end)) {
        const tr=tbody.insertRow();
        add(tr,'td',format(r.date));
        add(tr,'td',names[r.market]);
        add(tr,'td',r.rank+'위',r.rank===1?'lr-first':r.rank<=3?'lr-top':'');
        add(tr,'td',r.sector);
        add(tr,'td',r.leader);
      }
    };
    addRows(0,10);
    if (rows.length>10) {
      const more=add(body,'button','나머지 '+(rows.length-10)+'건 보기','lr-more');
      more.type='button';
      more.onclick=()=>{
        more.disabled=true;
        addRows(10,rows.length);
        more.remove();
      };
    }
    body.scrollTop=0;
  }
  input.oninput=()=>{ exactSector=''; toggle(false); render(); };
  market.onchange=limit.onchange=render;
  get('Reset').onclick=()=>{pick('',false);input.focus();};
  input.addEventListener('keydown',event=>{
    if (event.key==='Escape' && !event.isComposing) {
      event.preventDefault();
      get('Reset').click();
    }
  });
  function openRankSearch() {
    if (location.hash !== '#leader-ranks') return;
    showDashboardTab('leaders');
    requestAnimationFrame(()=>document.getElementById('tossRanks').scrollIntoView({block:'start'}));
  }
  window.addEventListener('hashchange',openRankSearch);
  document.addEventListener('DOMContentLoaded',openRankSearch);
})();
