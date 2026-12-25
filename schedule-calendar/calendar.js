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
  const PANEL_STORAGE_KEY='j-dashboard.schedule-panel-width.v1',VIEW_STORAGE_KEY='j-dashboard.schedule-view.v1';
  const articleUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('articles.json',document.currentScript.src).href:null;
  let articleRequest;
  const pad=value=>String(value).padStart(2,'0');
  function panelWidthLimits(available,mobile=false){
    const space=Math.max(0,Number(available)||0);
    const max=mobile?space:Math.max(0,Math.min(720,Math.floor(space*.6),space-298));
    return {min:Math.min(mobile?300:280,max),max};
  }
  function clampPanelWidth(value,limits,fallback){
    return Math.round(Math.max(limits.min,Math.min(limits.max,Number.isFinite(value)&&value>0?value:fallback)));
  }
  function eventKey(item){return JSON.stringify([String(item.sortKey||''),String(item.text||'').trim()]);}
  function safeArticleUrl(value){
    if(typeof value!=='string'||!/^https?:\/\//i.test(value))return null;
    try{
      const url=new URL(value),name=url.hostname.toLowerCase();
      if(url.username||url.password||!name.includes('.')||name.endsWith('.local')||name.endsWith('.localhost')||['localhost','t.me','telegram.me'].includes(name))return null;
      if(/^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(name)||name.includes(':'))return null;
      if([...url.searchParams.keys()].some(key=>/^(key|token|access_token|auth|password|admin_key)$/i.test(key)))return null;
      return url.href;
    }catch{return null;}
  }
  function normalizeArticles(values){
    const seen=new Set(),result=[];
    for(const article of Array.isArray(values)?values:[]){
      if(!article||typeof article!=='object')continue;
      const url=safeArticleUrl(article.url),title=typeof article.title==='string'?article.title.trim():'',publisher=typeof article.publisher==='string'?article.publisher.trim():'';
      if(!url||!title||!publisher||seen.has(url))continue;
      seen.add(url);result.push({url,title,publisher,published_at:validDate(article.published_at)?article.published_at:null,kind:article.kind==='official'?'official':'news'});
    }
    return result;
  }
  function articlesFor(item,registry){
    const key=eventKey(item),inline=!item.articles_for||item.articles_for===key?item.articles:[];
    return normalizeArticles([...(Array.isArray(inline)?inline:[]),...((registry?.entries||[]).filter(entry=>eventKey(entry)===key).flatMap(entry=>Array.isArray(entry.articles)?entry.articles:[]))]);
  }
  function mergeScheduleEdit(original,parsed){
    const result={...original,...parsed};
    if(Array.isArray(original.articles)&&original.articles.length)result.articles_for=original.articles_for||eventKey(original);
    return result;
  }
  function loadArticles(){
    if(!articleRequest)articleRequest=fetch(articleUrl,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'}).then(response=>{
      if(!response.ok)throw new Error('Article links unavailable');return response.json();
    }).then(data=>{if(data?.schema_version!==1||!Array.isArray(data.entries)||!data.entries.every(entry=>entry&&typeof entry.sortKey==='string'&&typeof entry.text==='string'&&Array.isArray(entry.articles)))throw new Error('Invalid article registry');return data;});
    return articleRequest;
  }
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
  // Keep the original list's separate undated rows and full-source edit indices.
  function listGroups(entries){const groups=new Map();for(const entry of entries){const key=entry.date||'undated-'+entry.index;if(!groups.has(key))groups.set(key,{key,entries:[]});groups.get(key).entries.push(entry);}return [...groups.values()];}
  function upcomingEntries(entries,today,limit=5){return entries.filter(entry=>entry.date&&entry.date>=today).sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index).slice(0,limit);}
  function dayDistance(date,today){return Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/DAY);}
  function labelDate(key){const date=new Date(key+'T00:00:00Z');return `${date.getUTCMonth()+1}월 ${date.getUTCDate()}일 (${WEEKDAYS[date.getUTCDay()]})`;}
  function create(host){
    const doc=host.ownerDocument,win=doc.defaultView;
    const state={month:todayKey().slice(0,7),selected:todayKey(),open:false,view:'calendar',listMonthOnly:false,query:'',filter:'all',entries:[],options:{},focusDate:null,articles:null,articleError:false};
    let widths={desktop:null,mobile:null},drag=null;
    try{const saved=JSON.parse(win.localStorage.getItem(PANEL_STORAGE_KEY));for(const mode of ['desktop','mobile'])if(Number.isFinite(saved?.[mode])&&saved[mode]>0)widths[mode]=saved[mode];}catch{}
    try{const saved=win.localStorage.getItem(VIEW_STORAGE_KEY);if(['calendar','list'].includes(saved))state.view=saved;}catch{}
    const el=(tag,className,text)=>{const node=doc.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
    const button=(text,className,action)=>{const node=el('button',className,text);node.type='button';if(action)node.dataset.action=action;return node;};
    host.classList.add('sc-calendar');
    host.innerHTML=`<div class="sc-heading"><div><span class="sc-eyebrow">MARKET CALENDAR</span><h2>증시 일정 캘린더</h2><p>날짜를 선택하면 오른쪽에서 일정을 자세히 볼 수 있어요.</p><p class="sc-data-updated"></p></div><label class="sc-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><span class="sc-sr-only">이 달의 일정 검색</span><input type="search" placeholder="이 달의 일정·종목·키워드 검색" autocomplete="off"></label></div>
      <div class="sc-toolbar"><div class="sc-filters" role="group" aria-label="일정 분류"></div><div class="sc-month-controls"><button type="button" data-action="previous" class="sc-icon-button" aria-label="이전 달"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button><h3 class="sc-month"></h3><button type="button" data-action="next" class="sc-icon-button" aria-label="다음 달"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6"/></svg></button><button type="button" data-action="today" class="sc-today-button">오늘</button></div></div>
      <div class="sc-caption"><p class="sc-month-count" role="status" aria-live="polite"></p><button type="button" class="sc-undated" data-action="undated"></button></div>
      <div class="sc-layout"><div class="sc-month-board"><div class="sc-weekdays" aria-hidden="true"></div><div class="sc-grid" role="group" aria-label="월간 일정"></div><div class="sc-legend"><span><i class="sc-dot economy"></i>경제지표</span><span><i class="sc-dot listing"></i>상장·공모</span><span><i class="sc-dot earnings"></i>실적</span><span><i class="sc-dot holiday"></i>배당·휴장</span><span><i class="sc-dot overseas"></i>해외</span></div></div><div class="sc-backdrop" hidden></div><aside class="sc-sidebar" aria-label="선택한 날짜 일정" hidden><div class="sc-panel-head"><div><span class="sc-panel-eyebrow">SELECTED DAY</span><h3 class="sc-panel-date"></h3><p class="sc-panel-count" role="status" aria-live="polite"></p></div><button type="button" data-action="close" class="sc-close" aria-label="일정 상세 닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><div class="sc-panel-scroll"><div class="sc-event-list"></div><section class="sc-upcoming"><div class="sc-upcoming-heading"><h4>다가오는 일정</h4><span>D-Day</span></div><div class="sc-upcoming-list"></div></section></div></aside></div>`;
    const refs={};
    const agenda=el('section','sc-mobile-agenda');agenda.setAttribute('aria-label','선택한 날의 일정 목록');host.querySelector('.sc-month-board').after(agenda);
    for(const name of ['filters','month','month-count','undated','grid','weekdays','sidebar','panel-date','panel-count','event-list','upcoming-list','backdrop'])refs[name]=host.querySelector('.sc-'+name);
    const handle=el('div','sc-resize-handle');handle.tabIndex=0;handle.setAttribute('role','separator');handle.setAttribute('aria-orientation','vertical');handle.setAttribute('aria-label','일정 상세 너비 조절');handle.title='왼쪽 경계를 드래그하거나 좌우 방향키로 너비 조절 · 두 번 클릭하면 기본 너비';
    refs.sidebar.id=(host.id||'schedule-calendar')+'-sidebar';handle.setAttribute('aria-controls',refs.sidebar.id);refs.sidebar.prepend(handle);
    const sizeControls=el('div','sc-panel-size');sizeControls.append(el('span','','너비'));
    for(const [action,label,title] of [['narrow','−','일정 상세 좁게'],['widen','＋','일정 상세 넓게'],['reset-width','기본','일정 상세 너비 초기화']]){const node=button(label,'sc-size-button',action);node.setAttribute('aria-label',title);node.title=title;sizeControls.append(node);}
    refs['panel-count'].after(sizeControls);
    for(const weekday of WEEKDAYS)refs.weekdays.append(el('span','',weekday));
    for(const [key,label] of FILTERS){const node=button(label,'sc-filter','filter');node.dataset.filter=key;refs.filters.append(node);}
    const viewBar=el('div','sc-view-bar'),viewGroup=el('div','sc-view-toggle');
    viewGroup.setAttribute('role','group');viewGroup.setAttribute('aria-label','일정 보기 선택');
    for(const [key,title] of [['calendar','캘린더형'],['list','리스트형 · 원래 보기']]){const node=button(title,'sc-view-button','view');node.dataset.view=key;viewGroup.append(node);}
    const viewNote=el('span','sc-view-note');viewNote.setAttribute('role','status');viewBar.append(viewGroup,viewNote);host.prepend(viewBar);
    const listView=el('section','sc-list-view'),listHeading=el('div','sc-list-heading'),scopeLabel=el('label'),scope=el('input'),listCount=el('p','sc-list-count');
    scope.type='checkbox';scope.dataset.listScope='month';scopeLabel.append(scope,doc.createTextNode('선택한 달만'));
    listHeading.append(el('h3','','일정 리스트'),scopeLabel,listCount);listView.append(listHeading,el('p','sc-list-help','날짜별 대표 일정을 누르면 그날의 전체 일정과 관련 기사가 펼쳐집니다. 검색·분류는 두 보기에 같이 적용됩니다.'));
    const listTable=el('table','sc-list-table'),listHead=el('thead'),headRow=el('tr'),listBody=el('tbody');
    for(const title of ['날짜','요일','일정 · 클릭하여 펼치기'])headRow.append(el('th','',title));listHead.append(headRow);listTable.append(listHead,listBody);listView.append(listTable);host.querySelector('.sc-layout').after(listView);
    function appendListArticles(parent,item){
      const articles=articlesFor(item,state.articles);if(!articles.length)return;
      const section=el('section','sc-articles');section.setAttribute('aria-label','관련 기사');section.append(el('h4','',`관련 기사 · ${articles.length}건`));
      for(const article of articles){const link=el('a','sc-article-link');link.href=article.url;link.target='_blank';link.rel='noopener noreferrer';link.append(el('span','sc-article-meta',`${article.publisher}${article.kind==='official'?' · 공식 뉴스룸':''}${article.published_at?' · '+article.published_at:''}`),el('strong','sc-article-title',article.title),el('span','sc-article-open','원문 읽기 ↗'));section.append(link);}parent.append(section);
    }
    function drawList(entries){
      const shown=state.listMonthOnly?entries.filter(entry=>entry.date?.startsWith(state.month)):entries;
      const expanded=new Set([...listBody.querySelectorAll('details[open]')].map(node=>node.dataset.scheduleKey));listBody.replaceChildren();
      listView.dataset.count=String(shown.length);listCount.textContent=`${state.listMonthOnly?state.month.replace('-','.')+' · ':'전체 기간 · '}${shown.length}건 / 전체 ${state.entries.length}건`;scope.checked=state.listMonthOnly;
      const groups=listGroups(shown);
      for(const group of groups){
        const first=group.entries[0],rep=group.entries.find(entry=>entry.item.isRepresentative===true)||first,row=el('tr'),dateCell=el('td'),dayCell=el('td','',first.item.day||'—'),contentCell=el('td');
        if(first.date)dateCell.append(el('small','sc-list-year',first.date.slice(0,4)));dateCell.append(doc.createTextNode(first.item.date||'날짜 미정'));
        const details=el('details','sc-list-group');details.dataset.scheduleKey=group.key;details.open=expanded.has(group.key);
        const summary=el('summary');summary.append(el('span','sc-list-representative',rep.item.text),el('span','sc-list-number',`${group.entries.length}건`));const chevron=el('span','sc-list-chevron','▾');chevron.setAttribute('aria-hidden','true');summary.append(chevron);details.append(summary);
        const items=el('div','sc-list-items');
        group.entries.forEach((entry,i)=>{const card=el('div','sc-list-item'),body=el('div','sc-list-content');body.append(el('span','sc-list-label'+(entry.index===rep.index?' is-primary':''),entry.index===rep.index?'대표':`일정 ${i+1}`));const text=el('div','sc-list-text');appendText(text,entry.item.text);appendListArticles(text,entry.item);body.append(text);card.append(body);
          if(state.options.editMode){const actions=el('div','sc-event-actions');for(const [action,title] of [['primary',entry.index===rep.index?'현재 대표':'대표로 선택'],['edit','수정'],['delete','삭제']]){const node=button(title,'sc-manage-button','manage');node.dataset.manage=action;node.dataset.index=String(entry.index);node.disabled=action==='primary'&&entry.index===rep.index;actions.append(node);}card.append(actions);}items.append(card);
        });details.append(items);contentCell.append(details);
        if(state.options.editMode&&first.date){const node=button('날짜 전체 삭제','sc-delete-day sc-list-delete-date','delete-list-date');node.dataset.target=first.date;node.setAttribute('aria-label',`${first.date} 일정 ${group.entries.length}건 모두 삭제`);dateCell.append(node);}
        row.append(dateCell,dayCell,contentCell);listBody.append(row);
      }
      if(!shown.length){const row=el('tr'),cell=el('td','sc-list-empty',state.options.error?'일정 자료를 불러오지 못했어요. 새로고침해 주세요.':'표시할 일정이 없습니다. 검색·분류 또는 선택한 달을 바꿔 보세요.');cell.colSpan=3;row.append(cell);listBody.append(row);}
    }
    function syncView(entries){
      const isList=state.view==='list';host.classList.toggle('is-list-view',isList);listView.hidden=!isList;
      host.querySelector('.sc-heading h2').textContent=isList?'증시 일정 리스트':'증시 일정 캘린더';
      host.querySelector('.sc-search input').placeholder=isList?'전체 일정·종목·키워드 검색':'이 달의 일정·종목·키워드 검색';
      for(const node of viewGroup.children)node.setAttribute('aria-pressed',String(node.dataset.view===state.view));viewNote.textContent=isList?'날짜별 대표 일정 → 펼쳐보기':'날짜 선택 → 크기 조절 가능한 상세 탭';
      if(isList&&!state.options.error)refs['month-count'].textContent=refs['month-count'].textContent.replace('날짜를 선택해 자세히 보기',`리스트는 ${state.listMonthOnly?'선택한 달':'전체 기간'} 표시`);
      drawList(entries);
    }
    function openListDate(key,focus){
      state.selected=key;state.open=false;if(key==='undated')state.listMonthOnly=false;else state.month=key.slice(0,7);draw();
      const target=[...listBody.querySelectorAll('details')].find(node=>key==='undated'?node.dataset.scheduleKey.startsWith('undated-'):node.dataset.scheduleKey===key);
      if(target){target.open=true;target.scrollIntoView({block:'center'});if(focus)target.querySelector('summary').focus({preventScroll:true});}
      else viewNote.textContent='현재 검색·분류 조건에 맞는 일정이 없습니다.';
    }

    const isMobile=()=>win.matchMedia('(max-width: 760px)').matches;
    const visibleEntries=()=>filterEntries(state.entries,state.query,state.filter);
    const widthMode=()=>isMobile()?'mobile':'desktop';
    const widthLimits=()=>panelWidthLimits(isMobile()?win.innerWidth:(host.clientWidth||win.innerWidth),isMobile());
    const defaultWidth=()=>isMobile()?Math.min(440,win.innerWidth):(win.innerWidth<=1100?300:360);
    const currentWidth=()=>clampPanelWidth(widths[widthMode()],widthLimits(),defaultWidth());
    function saveWidths(){try{win.localStorage.setItem(PANEL_STORAGE_KEY,JSON.stringify(widths));}catch{}}
    function setWidth(value,persist=true){widths[widthMode()]=value===null?null:clampPanelWidth(value,widthLimits(),defaultWidth());syncPanel();if(persist)saveWidths();}
    function finishResize(commit=true){
      if(!drag)return;const previous=drag;drag=null;
      host.classList.remove('is-resizing');
      if(!commit)widths[previous.mode]=previous.preferred;
      if(handle.hasPointerCapture(previous.id))handle.releasePointerCapture(previous.id);
      syncPanel();if(commit)saveWidths();
    }
    function syncPanel(){
      if(drag&&(drag.mode!==widthMode()||!state.open||!host.getClientRects().length))finishResize(false);
      const limits=widthLimits(),width=currentWidth(),cssWidth=width+'px';
      if(host.style.getPropertyValue('--sc-panel-width')!==cssWidth)host.style.setProperty('--sc-panel-width',cssWidth);
      handle.setAttribute('aria-valuemin',String(limits.min));handle.setAttribute('aria-valuemax',String(limits.max));handle.setAttribute('aria-valuenow',String(width));handle.setAttribute('aria-valuetext',`${width}픽셀`);
      handle.setAttribute('aria-disabled',String(limits.min===limits.max));handle.tabIndex=limits.min===limits.max?-1:0;
      sizeControls.querySelector('[data-action="narrow"]').disabled=width<=limits.min;
      sizeControls.querySelector('[data-action="widen"]').disabled=width>=limits.max;
      refs.sidebar.hidden=!state.open;
      refs.backdrop.hidden=!(state.open&&isMobile());
      host.classList.toggle('has-panel',state.open);
      doc.body.classList.toggle('schedule-calendar-open',state.open&&isMobile()&&host.getClientRects().length>0);
      if(state.open&&isMobile()){refs.sidebar.setAttribute('role','dialog');refs.sidebar.setAttribute('aria-modal','true');}
      else{refs.sidebar.removeAttribute('role');refs.sidebar.removeAttribute('aria-modal');}
    }
    handle.addEventListener('pointerdown',event=>{
      if(!state.open||event.button!==0||widthLimits().min===widthLimits().max)return;
      event.preventDefault();handle.focus({preventScroll:true});
      drag={id:event.pointerId,x:event.clientX,width:currentWidth(),mode:widthMode(),preferred:widths[widthMode()]};
      handle.setPointerCapture(event.pointerId);host.classList.add('is-resizing');
    });
    handle.addEventListener('pointermove',event=>{if(drag?.id===event.pointerId){event.preventDefault();setWidth(drag.width+drag.x-event.clientX,false);}});
    handle.addEventListener('pointerup',event=>{if(drag?.id===event.pointerId)finishResize();});
    handle.addEventListener('pointercancel',()=>finishResize(false));
    handle.addEventListener('lostpointercapture',()=>finishResize());
    handle.addEventListener('dblclick',()=>setWidth(null));
    handle.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(event.key))return;
      event.preventDefault();
      if(event.key==='Enter')setWidth(null);
      else if(event.key==='Home')setWidth(widthLimits().min);
      else if(event.key==='End')setWidth(widthLimits().max);
      else setWidth(currentWidth()+(event.key==='ArrowLeft'?1:-1)*(event.shiftKey?80:20));
    });
    function closePanel(restoreFocus=true){
      state.open=false;syncPanel();
      if(restoreFocus){const target=state.focusDate&&host.querySelector(`[data-date="${state.focusDate}"]`);(target||host.querySelector('[data-action="undated"]')).focus({preventScroll:true});}
    }
    function openDate(key,focusPanel=false){
      if(key!=='undated'&&!validDate(key))return;
      if(state.view==='list'){openListDate(key,focusPanel);return;}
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
        const url=safeArticleUrl(match[0]);
        if(url){const anchor=el('a','sc-source-link',match[0]);anchor.href=url;anchor.target='_blank';anchor.rel='noopener noreferrer';container.append(anchor);}else container.append(doc.createTextNode(match[0]));offset=match.index+match[0].length;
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
        const articles=articlesFor(entry.item,state.articles);
        if(articles.length){
          const section=el('section','sc-articles');section.setAttribute('aria-label','관련 기사');section.append(el('h4','',`관련 기사 · ${articles.length}건`));
          for(const article of articles){
            const link=el('a','sc-article-link');link.href=article.url;link.target='_blank';link.rel='noopener noreferrer';
            link.append(el('span','sc-article-meta',`${article.publisher}${article.kind==='official'?' · 공식 뉴스룸':''}${article.published_at?' · '+article.published_at:''}`),el('strong','sc-article-title',article.title),el('span','sc-article-open','원문 읽기 ↗'));
            section.append(link);
          }
          card.append(section);
        }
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
      host.querySelector('.sc-data-updated').textContent=(Number.isFinite(updated.getTime())?`일정 수정 ${new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(updated)} · 전체 ${state.entries.length}건`:`전체 ${state.entries.length}건`)+(state.articleError?' · 기사 링크를 불러오지 못했어요':'');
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
      if(!state.selected)state.selected=today.startsWith(state.month)?today:monthEntries[0]?.date||state.month+'-01';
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
        if(dayEntries.length>3)previews.append(el('span','sc-more',`+${dayEntries.length-3}건 더보기`));node.append(previews);
        const dots=el('span','sc-day-dots');dots.setAttribute('aria-hidden','true');for(const category of [...new Set(dayEntries.map(entry=>entry.category))])dots.append(el('i','sc-dot '+category));node.append(dots);refs.grid.append(node);
      }
      agenda.replaceChildren();
      const dayEntries=groups.get(state.selected)||[],agendaHead=el('div','sc-agenda-heading');
      agendaHead.append(el('h3','',state.selected==='undated'?'날짜 미정':labelDate(state.selected)),el('span','',`${dayEntries.length}건`));agenda.append(agendaHead);
      for(const entry of dayEntries){
        const node=button('','sc-agenda-item','open-date');node.dataset.target=state.selected;
        node.append(el('span','sc-dot '+entry.category),el('strong','',entry.title));const count=articlesFor(entry.item,state.articles).length;if(count)node.append(el('span','sc-agenda-article-count',`기사 ${count}`));agenda.append(node);
      }
      if(!dayEntries.length)agenda.append(el('p','sc-agenda-empty',state.options.error?'일정을 불러오지 못했어요. 새로고침해 주세요.':'표시할 일정이 없어요. 다른 날짜를 선택해 보세요.'));
      if(dayEntries.length){const more=button('일정 상세·관련 기사 보기 ↗','sc-agenda-more','open-date');more.dataset.target=state.selected;agenda.append(more);}
      drawPanel(entries);syncPanel();syncView(entries);
    }
    host.addEventListener('change',event=>{if(event.target===scope){state.listMonthOnly=scope.checked;draw();}});
    host.addEventListener('input',event=>{if(event.target.matches('.sc-search input')){state.query=event.target.value;draw();}});
    host.addEventListener('click',event=>{
      if(event.target===refs.backdrop){closePanel();return;}
      const node=event.target.closest('button[data-action]');if(!node||!host.contains(node))return;
      const action=node.dataset.action;
      if(action==='view'){if(!['calendar','list'].includes(node.dataset.view))return;state.open=false;state.view=node.dataset.view;try{win.localStorage.setItem(VIEW_STORAGE_KEY,state.view);}catch{}draw();viewGroup.querySelector(`[data-view="${state.view}"]`)?.focus({preventScroll:true});}
      else if(action==='delete-list-date'&&state.options.editMode)state.options.onDeleteDate?.(node.dataset.target);
      else if(action==='select-date')openDate(node.dataset.date,true);
      else if(action==='open-date')openDate(node.dataset.target,true);
      else if(action==='undated')openDate('undated',true);
      else if(action==='close')closePanel();
      else if(action==='narrow'||action==='widen')setWidth(currentWidth()+(action==='widen'?40:-40));
      else if(action==='reset-width')setWidth(null);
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
        const nodes=[...refs.sidebar.querySelectorAll('button:not(:disabled),a[href],input,[role="separator"][tabindex="0"]')].filter(node=>node.getClientRects().length),first=nodes[0],last=nodes.at(-1);
        if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first?.focus();}
      }
    });
    win.addEventListener('resize',syncPanel);
    if(win.ResizeObserver)new win.ResizeObserver(syncPanel).observe(host);
    const panel=host.closest('[data-tab-panel]');
    if(panel)new win.MutationObserver(syncPanel).observe(panel,{attributes:true,attributeFilter:['class','style']});
    if(articleUrl)loadArticles().then(data=>{state.articles=data;draw();}).catch(()=>{state.articleError=true;draw();});
    return {render(options){state.options=options;state.entries=entriesFor(options.items);draw();},openDate,close:closePanel,getState:()=>({month:state.month,selected:state.selected,open:state.open,query:state.query,filter:state.filter,view:state.view,listMonthOnly:state.listMonthOnly})};
  }
  function render(host,options){if(!host)return;let instance=instances.get(host);if(!instance){instance=create(host);instances.set(host,instance);}instance.render(options);return instance;}
  return {render,dateKey,validDate,todayKey,shiftDate,shiftMonth,monthCells,entriesFor,filterEntries,groupEntries,listGroups,upcomingEntries,dayDistance,eventKey,safeArticleUrl,normalizeArticles,articlesFor,mergeScheduleEdit,panelWidthLimits,clampPanelWidth};
});
