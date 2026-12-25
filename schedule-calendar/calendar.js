(function(global,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else global.ScheduleCalendar=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const DAY=86400000,WEEKDAYS=['일','월','화','수','목','금','토'];
  const CATEGORIES={economy:'경제지표',earnings:'실적',listing:'상장·공모',overseas:'해외',holiday:'배당·휴장',general:'주요 일정'};
  const FILTERS=[['all','전체'],['primary','대표 일정'],['economy','경제지표'],['business','실적·공모'],['overseas','해외'],['holiday','배당·휴장']];
  const instances=new WeakMap();
  const pad=value=>String(value).padStart(2,'0');
  function dateKey(date){return `${date.getUTCFullYear()}-${pad(date.getUTCMonth()+1)}-${pad(date.getUTCDate())}`;}
  function validDate(value){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value==='9999-99-99')return false;
    const date=new Date(value+'T00:00:00Z');
    return Number.isFinite(date.getTime())&&dateKey(date)===value;
  }
  function todayKey(now=new Date()){
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(part=>[part.type,part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  function shiftDate(key,days){return dateKey(new Date(Date.parse(key+'T00:00:00Z')+days*DAY));}
  function shiftMonth(month,offset){const date=new Date(month+'-01T00:00:00Z');date.setUTCMonth(date.getUTCMonth()+offset);return dateKey(date).slice(0,7);}
  function monthCells(month){
    const first=new Date(month+'-01T00:00:00Z');
    const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0));
    const count=Math.ceil((first.getUTCDay()+last.getUTCDate())/7)*7;
    return Array.from({length:count},(_,index)=>shiftDate(month+'-01',index-first.getUTCDay()));
  }
  function categoryFor(item){
    const text=String(item.text||'').split('\n')[0];
    if(/휴장|폐장|배당|분배금|권리락/.test(text))return 'holiday';
    if(/상장|공모|청약|\bIPO\b/i.test(text))return 'listing';
    if(/실적|어닝|컨퍼런스콜/.test(text))return 'earnings';
    if(/GDP|PCE|CPI|PPI|PMI|ISM|FOMC|BOJ|ECB|고용|실업|물가|소비|수출입|금리|연준|통화정책/i.test(text))return 'economy';
    if(/미국|일본|중국|유럽|해외|CES|다보스/.test(text))return 'overseas';
    return 'general';
  }
  function titleFor(text){return String(text||'일정').trim().split('\n').find(line=>line.trim())||'일정';}
  function entriesFor(items){
    return (Array.isArray(items)?items:[]).map((item,index)=>({item,index,date:validDate(item.sortKey)?item.sortKey:null,title:titleFor(item.text),category:categoryFor(item),search:String(item.text||'').toLocaleLowerCase('ko-KR')}));
  }
  function filterEntries(entries,query='',filter='all'){
    const words=query.trim().toLocaleLowerCase('ko-KR').split(/\s+/).filter(Boolean);
    return entries.filter(entry=>words.every(word=>entry.search.includes(word))&&(filter==='all'||(filter==='primary'?entry.item.isRepresentative===true:filter==='business'?['earnings','listing'].includes(entry.category):entry.category===filter)));
  }
  function groupEntries(entries){
    const groups=new Map();
    for(const entry of entries){const key=entry.date||'undated';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(entry);}
    return groups;
  }
  function upcomingEntries(entries,today,limit=5){return entries.filter(entry=>entry.date&&entry.date>=today).sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index).slice(0,limit);}
  function dayDistance(date,today){return Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/DAY);}
  function labelDate(key){const date=new Date(key+'T00:00:00Z');return `${date.getUTCMonth()+1}월 ${date.getUTCDate()}일 (${WEEKDAYS[date.getUTCDay()]})`;}
  function create(host){
    const doc=host.ownerDocument,win=doc.defaultView;
    const state={month:todayKey().slice(0,7),selected:null,open:false,query:'',filter:'all',entries:[],options:{},focusDate:null};
    const el=(tag,className,text)=>{const node=doc.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
    const button=(text,className,action)=>{const node=el('button',className,text);node.type='button';if(action)node.dataset.action=action;return node;};
    host.classList.add('sc-calendar');
    host.innerHTML=`<div class="sc-heading"><div><span class="sc-eyebrow">MARKET CALENDAR</span><h2>증시 일정 캘린더</h2><p>날짜를 선택하면 오른쪽에서 일정을 자세히 볼 수 있어요.</p><p class="sc-data-updated"></p></div><label class="sc-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><span class="sc-sr-only">이 달의 일정 검색</span><input type="search" placeholder="이 달의 일정·종목·키워드 검색" autocomplete="off"></label></div>
      <div class="sc-toolbar"><div class="sc-filters" role="group" aria-label="일정 분류"></div><div class="sc-month-controls"><button type="button" data-action="previous" class="sc-icon-button" aria-label="이전 달"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button><h3 class="sc-month"></h3><button type="button" data-action="next" class="sc-icon-button" aria-label="다음 달"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6"/></svg></button><button type="button" data-action="today" class="sc-today-button">오늘</button></div></div>
      <div class="sc-caption"><p class="sc-month-count" role="status" aria-live="polite"></p><button type="button" class="sc-undated" data-action="undated"></button></div>
      <div class="sc-layout"><div class="sc-month-board"><div class="sc-weekdays" aria-hidden="true"></div><div class="sc-grid" role="group" aria-label="월간 일정"></div><div class="sc-legend"><span><i class="sc-dot economy"></i>경제지표</span><span><i class="sc-dot listing"></i>상장·공모</span><span><i class="sc-dot earnings"></i>실적</span><span><i class="sc-dot holiday"></i>배당·휴장</span><span><i class="sc-dot overseas"></i>해외</span></div></div><div class="sc-backdrop" hidden></div><aside class="sc-sidebar" aria-label="선택한 날짜 일정" hidden><div class="sc-panel-head"><div><span class="sc-panel-eyebrow">SELECTED DAY</span><h3 class="sc-panel-date"></h3><p class="sc-panel-count" role="status" aria-live="polite"></p></div><button type="button" data-action="close" class="sc-close" aria-label="일정 상세 닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><div class="sc-panel-scroll"><div class="sc-event-list"></div><section class="sc-upcoming"><div class="sc-upcoming-heading"><h4>다가오는 일정</h4><span>D-Day</span></div><div class="sc-upcoming-list"></div></section></div></aside></div>`;
    const refs={};
    for(const name of ['filters','month','month-count','undated','grid','weekdays','sidebar','panel-date','panel-count','event-list','upcoming-list','backdrop'])refs[name]=host.querySelector('.sc-'+name);
    for(const weekday of WEEKDAYS)refs.weekdays.append(el('span','',weekday));
    for(const [key,label] of FILTERS){const node=button(label,'sc-filter','filter');node.dataset.filter=key;refs.filters.append(node);}
    const isMobile=()=>win.matchMedia('(max-width: 760px)').matches;
    const visibleEntries=()=>filterEntries(state.entries,state.query,state.filter);
    function syncPanel(){
      refs.sidebar.hidden=!state.open;
      refs.backdrop.hidden=!(state.open&&isMobile());
      host.classList.toggle('has-panel',state.open);
      doc.body.classList.toggle('schedule-calendar-open',state.open&&isMobile()&&host.getClientRects().length>0);
      if(state.open&&isMobile()){refs.sidebar.setAttribute('role','dialog');refs.sidebar.setAttribute('aria-modal','true');}
      else{refs.sidebar.removeAttribute('role');refs.sidebar.removeAttribute('aria-modal');}
    }
    function closePanel(restoreFocus=true){
      state.open=false;syncPanel();
      if(restoreFocus){const target=state.focusDate&&host.querySelector(`[data-date="${state.focusDate}"]`);(target||host.querySelector('[data-action="undated"]')).focus({preventScroll:true});}
    }
    function openDate(key,focusPanel=false){
      if(key!=='undated'&&!validDate(key))return;
      state.selected=key;state.open=true;
      if(key!=='undated'){state.month=key.slice(0,7);state.focusDate=key;}
      draw();
      if(focusPanel&&isMobile())refs.sidebar.querySelector('.sc-close').focus({preventScroll:true});
      else if(focusPanel&&key!=='undated')host.querySelector(`[data-date="${key}"]`)?.focus({preventScroll:true});
    }
    function appendText(container,text){
      const expression=/https?:\/\/[^\s<>"']+/g;let offset=0;
      for(const match of String(text||'').matchAll(expression)){
        container.append(doc.createTextNode(String(text).slice(offset,match.index)));
        const anchor=el('a','sc-source-link',match[0]);anchor.href=match[0];anchor.target='_blank';anchor.rel='noopener noreferrer';container.append(anchor);offset=match.index+match[0].length;
      }
      container.append(doc.createTextNode(String(text||'').slice(offset)));
    }
    function drawPanel(entries){
      const selected=entries.filter(entry=>(entry.date||'undated')===state.selected);
      refs['panel-date'].textContent=state.selected==='undated'?'날짜 미정':labelDate(state.selected||todayKey());
      refs['panel-count'].textContent=selected.length?`${selected.length}건의 일정`:'등록된 일정이 없어요';
      refs['event-list'].replaceChildren();
      const representative=selected.find(entry=>entry.item.isRepresentative===true)||selected[0];
      if(!selected.length){const empty=el('div','sc-empty');empty.append(el('span','sc-empty-icon','—'),el('h4','',state.options.error?'일정 자료를 확인할 수 없어요':'이 날짜에 표시할 일정이 없어요'),el('p','',state.options.error?'새로고침해 자료를 다시 불러와 주세요.':state.query||state.filter!=='all'?'검색어나 분류를 바꾸면 다른 일정도 확인할 수 있어요.':'다른 날짜를 선택해 일정을 확인해 보세요.'));refs['event-list'].append(empty);}
      for(const entry of selected){
        const card=el('article','sc-event-card '+entry.category),meta=el('div','sc-event-meta');
        meta.append(el('span','sc-event-category '+entry.category,CATEGORIES[entry.category]));
        if(!entry.date&&entry.item.date&&!['-','미정','날짜 미정'].includes(entry.item.date))meta.append(el('span','sc-primary-label',entry.item.date));
        if(entry.index===representative.index)meta.append(el('span','sc-primary-label','대표 일정'));
        card.append(meta);
        const content=el('div','sc-event-content');appendText(content,entry.item.text);card.append(content);
        if(state.options.editMode){
          const actions=el('div','sc-event-actions');
          for(const [action,label] of [['primary',entry.index===representative.index?'현재 대표':'대표로 선택'],['edit','수정'],['delete','삭제']]){
            const node=button(label,'sc-manage-button','manage');node.dataset.manage=action;node.dataset.index=String(entry.index);node.disabled=action==='primary'&&entry.index===representative.index;actions.append(node);
          }
          card.append(actions);
        }
        refs['event-list'].append(card);
      }
      if(state.options.editMode&&selected.length&&state.selected!=='undated'){
        const node=button('선택 날짜 일정 전체 삭제','sc-delete-day','delete-day');refs['event-list'].append(node);
      }
      refs['upcoming-list'].replaceChildren();
      const upcoming=upcomingEntries(entries,todayKey());
      for(const entry of upcoming){
        const node=button('','sc-upcoming-item','open-date');node.dataset.target=entry.date;
        const info=el('span','sc-upcoming-info');info.append(el('strong','',entry.title),el('small','',labelDate(entry.date)));
        const distance=dayDistance(entry.date,todayKey());node.append(info,el('span','sc-dday'+(distance===0?' is-today':''),distance===0?'D-Day':`D-${distance}`));refs['upcoming-list'].append(node);
      }
      if(!upcoming.length)refs['upcoming-list'].append(el('p','sc-no-upcoming','표시할 다가오는 일정이 없어요.'));
    }
    function draw(){
      const entries=visibleEntries(),groups=groupEntries(entries),monthEntries=entries.filter(entry=>entry.date?.startsWith(state.month));
      const total=state.entries.filter(entry=>entry.date?.startsWith(state.month)).length;
      const updated=new Date(state.options.updatedAt||'');
      host.querySelector('.sc-data-updated').textContent=Number.isFinite(updated.getTime())?`일정 수정 ${new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(updated)} · 전체 ${state.entries.length}건`:`전체 ${state.entries.length}건`;
      refs.month.textContent=state.month.replace('-','.');
      refs.grid.setAttribute('aria-label',`${state.month.slice(0,4)}년 ${Number(state.month.slice(5))}월 일정`);
      refs['month-count'].textContent=`${Number(state.month.slice(5))}월 ${total}건${state.query||state.filter!=='all'?` 중 ${monthEntries.length}건 표시`:''} · 날짜를 선택해 자세히 보기`;
      if(state.options.error){refs['month-count'].textContent='일정 자료를 불러오지 못했어요. 새로고침해 다시 확인해 주세요.';refs['month-count'].setAttribute('role','alert');}
      else refs['month-count'].setAttribute('role','status');
      refs.undated.textContent=`날짜 미정 ${groups.get('undated')?.length||0}건`;
      refs.undated.disabled=!groups.has('undated');
      for(const node of refs.filters.children){const active=node.dataset.filter===state.filter;node.classList.toggle('is-active',active);node.setAttribute('aria-pressed',String(active));}
      refs.grid.replaceChildren();
      const today=todayKey();
      for(const key of monthCells(state.month)){
        const currentMonth=key.startsWith(state.month),dayEntries=groups.get(key)||[],date=new Date(key+'T00:00:00Z');
        const node=button('','sc-day'+(!currentMonth?' is-outside':'')+(key===today?' is-today':'')+(state.selected===key?' is-selected':''),'select-date');
        node.dataset.date=key;node.setAttribute('aria-label',`${key.slice(0,4)}년 ${labelDate(key)} 일정 ${dayEntries.length}건`);node.setAttribute('aria-pressed',String(state.open&&state.selected===key));
        if(key===today)node.setAttribute('aria-current','date');
        if(date.getUTCDay()===0)node.classList.add('is-sunday');if(date.getUTCDay()===6)node.classList.add('is-saturday');
        const top=el('span','sc-day-top');top.append(el('span','sc-day-number',String(date.getUTCDate())));if(dayEntries.length)top.append(el('span','sc-day-count',String(dayEntries.length)));node.append(top);
        const previews=el('span','sc-day-events');
        const ordered=dayEntries.slice().sort((a,b)=>Number(b.item.isRepresentative===true)-Number(a.item.isRepresentative===true)||a.index-b.index);
        for(const entry of ordered.slice(0,3)){const chip=el('span','sc-event-chip '+entry.category,entry.title);chip.title=entry.title;previews.append(chip);}
        if(dayEntries.length>3)previews.append(el('span','sc-more',`+${dayEntries.length-3}건 더보기`));node.append(previews);refs.grid.append(node);
      }
      drawPanel(entries);syncPanel();
    }
    host.addEventListener('input',event=>{if(event.target.matches('.sc-search input')){state.query=event.target.value;draw();}});
    host.addEventListener('click',event=>{
      if(event.target===refs.backdrop){closePanel();return;}
      const node=event.target.closest('button[data-action]');if(!node||!host.contains(node))return;
      const action=node.dataset.action;
      if(action==='select-date')openDate(node.dataset.date,true);
      else if(action==='open-date')openDate(node.dataset.target);
      else if(action==='undated')openDate('undated',true);
      else if(action==='close')closePanel();
      else if(action==='today')openDate(todayKey(),true);
      else if(action==='previous'||action==='next'){state.month=shiftMonth(state.month,action==='previous'?-1:1);state.selected=null;state.open=false;draw();}
      else if(action==='filter'){state.filter=node.dataset.filter;draw();}
      else if(action==='delete-day'&&state.options.editMode)state.options.onDeleteDate?.(state.selected);
      else if(action==='manage'&&state.options.editMode){const callback={primary:'onPrimary',edit:'onEdit',delete:'onDelete'}[node.dataset.manage];state.options[callback]?.(Number(node.dataset.index));}
    });
    host.addEventListener('keydown',event=>{
      const node=event.target.closest('[data-date]');if(!node||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
      event.preventDefault();const day=new Date(node.dataset.date+'T00:00:00Z').getUTCDay();
      const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-day,End:6-day}[event.key],key=shiftDate(node.dataset.date,offset);
      openDate(key);host.querySelector(`[data-date="${key}"]`)?.focus({preventScroll:true});
    });
    doc.addEventListener('keydown',event=>{
      if(!state.open||!host.getClientRects().length)return;
      if(event.key==='Escape'){event.preventDefault();closePanel();}
      if(event.key==='Tab'&&isMobile()){
        const nodes=[...refs.sidebar.querySelectorAll('button:not(:disabled),a[href],input')].filter(node=>node.getClientRects().length),first=nodes[0],last=nodes.at(-1);
        if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first?.focus();}
      }
    });
    win.addEventListener('resize',syncPanel);
    const panel=host.closest('[data-tab-panel]');
    if(panel)new win.MutationObserver(syncPanel).observe(panel,{attributes:true,attributeFilter:['class','style']});
    return {render(options){state.options=options;state.entries=entriesFor(options.items);draw();},openDate,close:closePanel,getState:()=>({month:state.month,selected:state.selected,open:state.open,query:state.query,filter:state.filter})};
  }
  function render(host,options){if(!host)return;let instance=instances.get(host);if(!instance){instance=create(host);instances.set(host,instance);}instance.render(options);return instance;}
  return {render,dateKey,validDate,todayKey,shiftDate,shiftMonth,monthCells,entriesFor,filterEntries,groupEntries,upcomingEntries,dayDistance};
});
