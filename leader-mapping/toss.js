(() => {
  'use strict';
  const root = document.getElementById('tossRanks');
  if (!root) return;
  const el = id => document.getElementById('tr'+id);
  const label = ['대분류','중분류','소분류'];
  const markets = {KOSPI:'코스피',KOSDAQ:'코스닥'};
  const date = d => d.slice(0,4)+'.'+d.slice(4,6)+'.'+d.slice(6);
  const key = str => str.normalize('NFC').replace(/[\s·/+&-]/g,'').toUpperCase();
  const input=el('Query'), tree=el('Tree'), body=el('Body'), market=el('Market'), limit=el('Limit');
  const add=(parent,tag,text,css)=>{
    const node=document.createElement(tag);
    node.textContent=text;
    if(css) node.className=css;
    parent.append(node);
    return node;
  };
  let data,cat,ids,days,latest,top;
  const fullPath=id=>{
    const path=[];
    while(id){path.unshift(id);id=cat[id][1];}
    return path;
  };
  try {
    data=JSON.parse(document.getElementById('tossLeaderData').textContent);
    cat=data.categories;
    ids=Object.keys(cat).sort((a,b)=>cat[a][0].localeCompare(cat[b][0],'ko'));
    top=ids.filter(k=>cat[k][2]===0);
    days=Object.keys(data.days).sort().reverse();
    latest=data.days[data.date];
    if(!top.length || days[0]!==data.date || !latest.matched) throw Error('snapshot');
    for(const k of ids) {
      const [name,parent,level]=cat[k];
      if(!name || !label[level] || (level ? cat[parent][2]!==level-1 : parent!==null)) throw Error('hierarchy');
    }
    for(const day of days) {
      const seen=new Set();
      for(const [id,results] of Object.entries(data.days[day].ranks)){
        for(const [m,[rank,leader,n]] of Object.entries(results)){
          const token=[m,cat[id][2],rank].join('/');
          const leaves=data.days[day].leaderPaths[id][m];
          if(!Array.isArray(leaves) || !leaves.length || leaves.some(k=>!fullPath(k).includes(id))) throw Error('leader path');
          if (!markets[m] || !Number.isInteger(rank) || rank<1 || !leader || !(n>0) || seen.has(token)) throw Error('rank');
          seen.add(token);
        }
      }
    }
  } catch {
    root.textContent='토스 분류 자료를 확인할 수 없습니다. 기존 55개 업종은 아래에서 확인하세요.';
    return;
  }
  const aliases={'원전':'원자력발전','방산':'방위산업물자','2차전지':'배터리','이차전지':'배터리'};
  const terms={'소비':['음식료','유통','의류','생활용품','가전제품','여행','화장품'],
    '제조':['기계','조선','자동차','반도체','전자부품','금속','디스플레이','배터리']};
  let selected='',matches=[],query='';
  const name=id=>cat[id][0];
  const chips=(title,options,path)=>{
    const line=add(tree,'div','','tr-line');
    add(line,'b',title);
    const wrap=add(line,'div','','tr-chips');
    for(const id of options){
      const btn=add(wrap,'button',name(id));
      btn.type='button';
      btn.dataset.sid=id;
      btn.setAttribute('aria-pressed',String(path.includes(id)));
      btn.title=fullPath(id).map(name).join(' › ');
      btn.onclick=()=>choose(id,true);
    }
  };
  function choose(id,scroll=false){
    selected=id;
    query='';
    matches=[];
    input.value=id?name(id):'';
    limit.value=id?'0':'5';
    render();
    if(scroll){
      const anchor=tree.querySelector('[data-sid="'+id+'"]');
      anchor?.focus({preventScroll:true});
      if(el('Output').getBoundingClientRect().top>window.innerHeight*0.72)
        (tree.querySelectorAll('.tr-line')[1] || el('Output')).scrollIntoView({block:'start'});
    }
  }
  function search(){
    query=key(input.value);
    const term=Object.hasOwn(aliases,query)?aliases[query]:query;
    selected='';
    matches=query?ids.filter(id=>key(name(id)).includes(term) ||
      (Object.hasOwn(terms,query) && terms[query].includes(name(id)))):[];
    if(matches.length===1) selected=matches[0];
    else if(query) selected=matches.find(id=>key(name(id))===term)||'';
    limit.value=query?'0':'5';
    render();
  }
  function render(){
    tree.replaceChildren();
    const path=fullPath(selected);
    chips(label[0]+' '+top.length,top,path);
    for (const id of path.slice(0,2)){
      const children=ids.filter(k=>cat[k][1]===id);
      if(children.length) chips(label[cat[id][2]+1],children,path);
    }
    if(query && !selected && matches.length) chips('검색 결과',matches,path);
    const overview=!selected && !query;
    const options=selected?[selected]:overview?top:matches;
    const ms=market.value?[market.value]:Object.keys(markets);
    const target=Number(limit.value);
    const rows=[];
    for(const day of overview?[data.date]:days){
      for(const m of ms){
        const ranked=options.filter(k=>data.days[day].ranks[k]?.[m]).map(k=>[k,...data.days[day].ranks[k][m]]);
        ranked.sort((a,b)=>cat[a[0]][2]-cat[b[0]][2] || a[1]-b[1]);
        for(const [id,rank,leader,count,picks] of ranked){
          if(!target || rank <= target) rows.push({id,day,m,rank,leader,count,picks});
        }
      }
    }
    el('Title').textContent=overview?(target?'당일 대분류 상위 '+target+'위':'당일 대분류 전체 순위'):selected?
      path.map(name).join(' › ')+' · '+label[cat[selected][2]]:'검색 결과';
    body.replaceChildren();
    if(!rows.length) {
      add(body,'p',!options.length?'검색 결과가 없습니다. 업종명이나 하위 분류명을 확인하세요.':
        target?'선택한 순위 안에 든 기록이 없습니다.':'선택한 시장에서 분류와 연결된 분석 종목이 없어 순위를 매기지 않았습니다.');
      return;
    }
    if(!overview) {
      const info=add(body,'div','','tr-count');
      add(info,'span',new Set(rows.map(r=>r.day)).size+'일 · '+rows.length+'건');
      for(const m of ms){
        const rr=rows.filter(r=>r.m===m);
        if(rr.length) add(info,'span',markets[m]+' 1위 '+rr.filter(r=>r.rank===1).length+'회');
      }
    }
    const sections=add(body,'div','',overview && ms.length===2?'tr-boards':'');
    for(const m of overview?ms:['']){
      const box=add(sections,'div','','tr-box');
      const subset=m?rows.filter(r=>r.m===m):rows;
      if(m) add(box,'h4',markets[m]);
      const table=add(box,'table','');
      table.setAttribute('aria-label',m?markets[m]+' 당일 주도 업종':'날짜별 업종 순위');
      const head=table.createTHead().insertRow();
      if(!m) table.className='tr-history';
      const headers=m?['순위','업종','주도 종목','표본']:['날짜','시장','순위','대표주 분류','대표주','표본'];
      for(const header of headers) add(head,'th',header).scope='col';
      const tbody=table.createTBody();
      let shown=0;
      function draw(){
        for(const r of subset.slice(shown,shown+30)){
          const tr=tbody.insertRow();
          if(!m){
            add(tr,'td',date(r.day),'tr-date');
            add(tr,'td',markets[r.m]);
          }
          add(tr,'td',r.rank+'위',r.rank===1?'tr-gold':r.rank<=3?'tr-cyan':'');
          if(!m){
            const cell=add(tr,'td','','tr-path');
            for(const leaf of data.days[r.day].leaderPaths[r.id][r.m]){
              const route=add(cell,'div','');
              const chain=fullPath(leaf);
              for(const [i,k] of chain.entries()){
                if(i) add(route,'span',' › ','tr-sep');
                if(k===r.id && !selected){
                  const jump=add(route,'button',name(k),'tr-jump');
                  jump.type='button';
                  jump.onclick=()=>choose(k,true);
                } else add(route,k===r.id?'strong':'span',name(k));
              }
            }
            if(!selected) add(cell,'small',label[cat[r.id][2]]+' 순위');
          } else {
            const cell=add(tr,'td','');
            const button=add(cell,'button',name(r.id),'tr-jump');
            button.type='button';
            button.onclick=()=>choose(r.id,true);
          }
          add(tr,'td',m&&r.picks?r.picks.join(', '):r.leader,'tr-stock');
          add(tr,'td',r.count+'개',r.count<3?'tr-small':'');
          shown++;
        }
      }
      draw();
      if(shown<subset.length){
        const more=add(box,'button','더 보기','tr-more');
        more.type='button';
        more.onclick=()=>{draw();if(shown===subset.length)more.remove();};
      }
    }
  }
  el('Date').dataset.day=data.date;
  el('Date').textContent=date(data.date)+' · '+latest.clock+' 장중 자료';
  el('Note').textContent=date(days.at(-1))+' ~ '+date(data.date)+' · '+days.length+'거래일'+
    (data.missing.length?' · 누락 '+data.missing.map(date).join(', '):'')+
    ' · 토스증권 분류에 기존 주도주 산식을 적용한 시장별·분류 단계별 순위입니다. 당일 '+latest.total+'개 중 '+latest.matched+
    '개 연결, 복수 대분류 '+latest.multi+'개. 표본 1~2개는 소수 종목의 영향이 큽니다.';
  market.onchange=limit.onchange=render;
  input.oninput=search;
  el('Reset').onclick=()=>{market.value='';choose('');input.focus();};
  input.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !event.isComposing){event.preventDefault();el('Reset').click();}
  });
  choose('');
})();
