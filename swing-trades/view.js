'use strict';
(() => {
  const host = document.getElementById('swingTrades');
  const ui = host.attachShadow({mode:'open'});
  ui.innerHTML = '<link rel="stylesheet" href="swing-trades/view.css?v=20261230-groups8"><main></main>';
  const $ = selector => ui.querySelector(selector);
  const main = $('main');
  const sharedUrl='https://jsinvest.github.io/dashboard/#trades';
  const localOwner=location.hostname==='127.0.0.1' && location.pathname==='/manage/' && !window.showDashboardTab;
  const editMode=!localOwner&&typeof IS_EDIT_MODE!=='undefined'&&IS_EDIT_MODE;
  const webOwner=!!(editMode&&typeof ADMIN_KEY==='string'&&ADMIN_KEY.trim());
  const admin=localOwner||webOwner;
  const session=localOwner ? (location.hash.slice(1)||sessionStorage.getItem('journal-session')) : '';
  if(localOwner){
    history.replaceState(null,'',location.pathname);
    if(session)sessionStorage.setItem('journal-session',session);
  }
  let fallback=false;
  const memoId='js-trades-v2';
  const dashboardUrl='https://j-dashboard-proxy.love98321.workers.dev/api/dashboard';
  async function snapshot(){
    if(typeof DASHBOARD_API==='undefined'||DASHBOARD_API!==dashboardUrl)throw Error('endpoint');
    const res=await fetch(dashboardUrl,{cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(9000)});
    if(!res.ok)throw Error('dashboard');
    const state=await res.json();
    if(!['schedules','links','memos'].every(k=>Array.isArray(state[k])))throw Error('schema');
    const records=state.memos.filter(m=>m?.id===memoId);
    if(records.length!==1)throw Error('journal');
    const journal=JSON.parse(records[0].content);
    if(!journal?.baseIv||journal?.box?.v!==2||!journal.box.iv||!journal.box.cipher)throw Error('journal');
    return {state,journal};
  }
  if(!localOwner)window.readLatestDashboardMemos=async()=> (await snapshot()).state.memos;
  async function repository(){
    const url='https://api.github.com/repos/jsinvest/dashboard/contents/swing-trades/records.json?ref=main';
    const res=await fetch(url,{cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(6500)});
    if(!res.ok)throw Error('repository');
    const box=await res.json();
    if(box?.v!==2||!box.iv||!box.cipher)throw Error('records');
    return box;
  }
  async function combined(forSave=false){
    const [remote,git]=await Promise.allSettled([snapshot(),repository()]);
    if(remote.status==='fulfilled'&&git.status==='fulfilled'){
      const {journal}=remote.value,base=git.value;
      const fromWeb=journal.baseIv===base.iv;
      if(!fromWeb&&base.webParent!==journal.box.iv)throw Error('conflict');
      return {box:fromWeb?journal.box:base,sha:base.iv+':'+journal.box.iv,journal,base};
    }
    if(forSave||webOwner)throw Error('source');
    fallback=true;
    if(remote.status==='fulfilled')return {box:remote.value.journal.box};
    if(git.status==='fulfilled')return {box:git.value};
    const res=await fetch('swing-trades/records.json?ts='+Date.now(),{cache:'no-store'});
    if(!res.ok)throw Error('records');
    return {box:await res.json()};
  }
  async function publish({sha,box}){
    const current=await combined(true);
    if(sha!==current.sha)throw Error('conflict');
    if(box.salt!==current.box.salt||box.v!==2)throw Error('format');
    const before=await decrypt(current.box,key),next=await decrypt(box,key);
    if(next.history.length<453||JSON.stringify(next.history.slice(-453))!==JSON.stringify(before.history.slice(-453)))throw Error('history');
    const fresh=await snapshot();
    if(fresh.journal.box.iv!==current.journal.box.iv)throw Error('conflict');
    const state=fresh.state;
    const content=JSON.stringify({baseIv:current.base.iv,box});
    state.memos=state.memos.map(m=>m.id===memoId?{...m,content,updatedAt:new Date().toISOString()}:m);
    const response=await fetch(dashboardUrl,{
      method:'POST',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json','X-Admin-Key':ADMIN_KEY},body:JSON.stringify(state)
    });
    if([401,403].includes(response.status))throw Error('denied');
    if(!response.ok)throw Error('save');
    for(const ms of [0,500,1200,2500]){
      if(ms)await new Promise(resolve=>setTimeout(resolve,ms));
      const check=await snapshot();
      if(check.journal.box.iv!==box.iv)continue;
      if(check.journal.box.cipher!==box.cipher||check.journal.baseIv!==current.base.iv)throw Error('verify');
      dashboardData.memos=check.state.memos;
      return {sha:current.base.iv+':'+box.iv};
    }
    throw Error('verify');
  }
  async function manage(action,payload={}){
    if(webOwner&&action==='save'){
      return navigator.locks ? navigator.locks.request('js-dashboard-save',()=>publish(payload)) : publish(payload);
    }
    if(!localOwner||!session)throw Error('permission');
    const response=await fetch('/journal',{method:'POST',headers:{'Content-Type':'application/json','X-Session':session},body:JSON.stringify({action,...payload})});
    if(response.status===409)throw Error('conflict');
    if(!response.ok)throw Error('save');
    return response.json();
  }
  async function loadRecord(){
    fallback=false;
    return localOwner?manage('read'):combined();
  }

  function previous(){
    try{return localStorage.getItem('trades.v1');}catch{return null;}
  }
  const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const base64 = data => btoa(Array.from(data, n => String.fromCharCode(n)).join(''));
  const enc = new TextEncoder();
  const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = n => !n ? '—' : /^\d+$/.test(n) ? Number(n).toLocaleString('ko-KR') : esc(n);
  const fmt = n => Number(n.toFixed(4)).toString()+'%';
  const signed = s => !s ? '—' : '<strong class="'+(s.startsWith('-')?'negative':/^\+?\d/.test(s)?'positive':'')+'">'+esc(s)+'</strong>';
  const dateLabel = d => new Date(d+'T12:00:00Z').toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Seoul'});
  const today = () => new Date(Date.now()+32400000).toISOString().slice(0,10);
  const currentYear=()=>today().slice(0,4);
  const sum = (rows,i) => rows.reduce((v,row)=>v+parseFloat(row[i]),0);
  const lockIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 1 1 10 0v3m-5 4v3"/></svg>';
  let data, key, salt, version, idle, epoch=0, view='hold', selectedDate, historyYear='', query='', monthNo=0;
  async function decrypt(box,k) {
    if(box.v!==2 || box.salt!==salt) throw Error('잘못된 자료');
    const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(box.iv)}, k, bytes(box.cipher));
    const doc = JSON.parse(new TextDecoder().decode(raw));
    if (!['holdings','history','returns','days'].every(n=>Array.isArray(doc[n]))) throw Error('자료 형식 오류');
    return doc;
  }
  async function encrypt(doc) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const raw=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(doc)));
    return JSON.stringify({v:2,salt,iv:base64(iv),cipher:base64(new Uint8Array(raw))});
  }
  let openDate='',dayTab='',doneMonth='';
  function syncDate(){
    if(!key||openDate===today()||saving||blocked||dirty||$('.typing')||$('dialog[open]'))return;
    const next=today();
    if(!historyYear||historyYear===openDate.slice(0,4)){
      historyYear=next.slice(0,4);monthNo=+next.slice(5,7);query='';
    }
    if(!selectedDate||selectedDate===openDate){
      selectedDate=next;doneMonth='';
      if(dayTab==='new')dayTab='';
    }
    openDate=next;draw();
  }
  setInterval(syncDate,30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncDate();});
  function resetTimer(){
    clearTimeout(idle);
    if(key) idle=setTimeout(()=>saving||dirty||blocked||$('.typing')?resetTimer():lock(),15*60000);
  }
  function lock(){
    ++epoch;
    key=data=version=salt=null;
    selectedDate=undefined; dayTab=doneMonth=''; view='hold'; historyYear=query=''; monthNo=0;dirty=saving=blocked=refresh=false;
    clearTimeout(idle);
    main.innerHTML='<form id="gate" autocomplete="off"><div class="seal">'+lockIcon+'</div><h2>실전매매</h2>'+
      '<p>'+(admin?'관리자 모드 · 열람 비밀번호를 입력하면 바로 수정할 수 있습니다.':'스윙주와 단타 매매 내역, 수익률을 확인하세요.')+'</p>'+
      '<div class="entry"><input type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="비밀번호" aria-label="비밀번호" required autocomplete="off"><button class="primary">잠금 해제</button></div>'+
      '<div role="alert"></div><small>'+(localOwner?'이 PC의 관리자 권한으로 저장합니다.':webOwner?'관리자 모드 · 저장 시 서버에서 권한을 확인합니다.':editMode?'관리자 키가 없어 열람만 가능합니다.':'열람 전용 · 메뉴를 떠나면 잠깁니다.')+'</small></form>';
    $('#gate').onsubmit=unlock;
  }
  // The original import has no group field. Identify the verified block only
  // once, after unlocking. Keep its membership with the encrypted journal on save.
  async function prepareHoldings(doc){
    if(Number.isInteger(doc.pastHoldingCount)&&doc.pastHoldingCount>=0&&doc.pastHoldingCount<=doc.holdings.length)return;
    if(doc.asOf!=='2026-12-30'||!doc.holdings.length){doc.pastHoldingCount=0;return;}
    const rows=doc.holdings;
    const signature='05e85a6be665da7c4912f02e85d96b04003c90e282bb8a45576b3ffc089b3fc7';
    // Older editors prepended new items. Never assume that the first four
    // items in an arbitrary backup are the original four.
    for(let i=0;i+4<=rows.length;i++){
      const block=rows.slice(i,i+4).map(row=>row.slice(0,3));
      const hash=await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(block)));
      if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')!==signature)continue;
      if(i)rows.unshift(...rows.splice(i,4));
      doc.pastHoldingCount=4;
      return;
    }
    // Unknown pre-migration backup: preserve its rows without reporting a false total.
    doc.pastHoldingCount=null;
  }
  async function unlock(e){
    e.preventDefault();
    const form=e.target, pin=$('#gate input'), button=$('#gate button'), error=$('[role=alert]');
    const at=epoch;
    if(button.disabled) return;
    button.disabled=true; button.textContent='확인 중'; error.textContent='';
    let failure=admin?'기록을 읽지 못했습니다. 관리 화면을 다시 열고 서버 연결을 확인하세요.':'기록을 불러오지 못했습니다. 잠시 후 다시 시도하세요.';
    try {
      const {box,sha}=await loadRecord();
      if(at!==epoch)return;
      salt=box.salt;
      const material=await crypto.subtle.importKey('raw',enc.encode(pin.value),'PBKDF2',false,['deriveKey']);
      const k=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes(salt),iterations:600000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      failure='비밀번호가 맞지 않습니다.';
      const doc=await decrypt(box,k);
      await prepareHoldings(doc);
      if(at!==epoch||host.classList.contains('hidden'))return;
      version=sha; data=doc; key=k;openDate=today();
      resetTimer(); draw();
    } catch {
      if(at!==epoch)return;
      error.textContent=failure; button.disabled=false; button.textContent='잠금 해제'; form.reset(); pin.focus();
    }
  }
  window.tradeSavePending=()=>!!(admin&&key&&(saving||dirty||$('.typing')||$('dialog[open] .primary:disabled')));
  window.lockSwingTrades=()=>{if(key || $('#gate input')?.value || $('#gate button')?.disabled)lock();};
  window.addEventListener('pagehide',lock);
  ['keydown','pointerdown','wheel','touchmove'].forEach(name=>host.addEventListener(name,resetTimer,{passive:true}));
// Source rows stay immutable. Owner corrections refer to the original table and row.
  function saleDate(text,year){
    const iso=/^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    const md=/^(\d{1,2})월\s*(\d{1,2})일?$/.exec(text);
    if(!iso&&!md)return null;
    const y=iso?iso[1]:year,m=Number(iso?iso[2]:md[1]),d=Number(iso?iso[3]:md[2]);
    const date=new Date(Date.UTC(Number(y),m-1,d));
    if(date.getUTCFullYear()!==Number(y)||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)return null;
    return {year:y,m,d,iso:!!iso};
  }
  function gain(raw){
    const v=raw.trim();
    if(/^(보합|보합마무리|본전)$/.test(v))return 0;
    if(!/^[+-]?(0|[1-9]\d*)(\.\d+)?%?$/.test(v))return null;
    return parseFloat(v);
  }
  function ledger(){
    const seen=new Set();
    return data.history.map((h,i)=>{
      const fix=h.ref&&data.corrections?.[h.ref],row=fix?.row||h.row;
      const date=saleDate(row[1],h.year);
      const uncertain=!date||(!date.iso&&['8-9','16-3','16-4'].includes(h.ref));
      const year=date?.year||h.year,m=date?.m||parseInt(h.group)||0;
      const reason=!date?'날짜 확인':uncertain?'연도 확인':'';
      const id=JSON.stringify([year,...row]);
      const duplicate=!!h.duplicate&&seen.has(id);
      if(h.duplicate)seen.add(id);
      return {...h,year,row,i,m,day:date?.d||0,reason,duplicate,corrected:!!fix,value:gain(row[7])};
    });
  }
  const pct=n=>percent(String(+n.toFixed(4)));
  function monthStats(all,year,m){
    const records=all.filter(h=>h.year===year&&h.m===m).sort((a,b)=>b.day-a.day);
    const rows=records.filter(h=>!h.duplicate&&!h.reason);
    const valid=rows.filter(h=>h.value!==null);
    const total=valid.length?pct(valid.reduce((t,h)=>t+h.value,0)):'';
    const extra=records.filter(h=>h.duplicate||h.reason);
    return {records,rows,valid,total,extra,missing:rows.length-valid.length};
  }
  function periodRange(label){
    const [lo,hi=lo]=label.replace('월','').split('~').map(Number);
    return [lo,hi];
  }
  function annual(year,all){
    const y=data.returns.find(y=>y.year===year);
    const periods=y?.periods||[];
    // Add later sales only when no manually entered period already covers them.
    const sales=all.filter(h=>h.year===year&&!h.ref&&!h.reason&&h.value!==null&&!h.duplicate&&
      !periods.some(([p,,through])=>{
        const [a,b]=periodRange(p);
        if(h.m<a||h.m>b)return false;
        return through ? h.row[1]<=through : !y.source||h.row[1]<data.asOf;
      }));
    const returns=periods.map(([,v])=>gain(v));
    const canSum=(returns.length||sales.length)&&returns.every(v=>v!==null);
    const sum=canSum?pct(returns.reduce((t,v)=>t+v,0)+sales.reduce((t,h)=>t+h.value,0)):'';
    const empty=year===currentYear()&&!periods.length&&!all.some(h=>h.year===year);
    return {periods,sales,value:y?.annual||sum||(empty?'0.00%':''),reported:!!y?.annual,empty};
  }
  function chosenYear(all){
    const years=[...new Set([currentYear(),...data.returns.map(y=>y.year),...all.map(h=>h.year)])].sort().reverse();
    if(!years.includes(historyYear))historyYear=currentYear();
    return years;
  }
  function performance(){
    const all=ledger();chosenYear(all);
    const year=view==='month'?historyYear:currentYear(),a=annual(year,all);
    const label=a.reported?'연간 수익률':'누적 수익률';
    const parts=[];
    if(a.periods.length)parts.push(a.periods.length+'개 기간');
    if(a.sales.length)parts.push('매도 '+a.sales.length+'건');
    const basis=a.empty?'올해 등록된 매도 0건':a.reported?'직접 기록한 연간 값':
      parts.length?parts.join(' + ')+' 단순합 · 복리 미적용':'확인 가능한 수익률 없음';
    return '<div class="performance"><div><small>'+esc(year)+'년 '+label+'</small>'+signed(a.value)+'</div>'+
      '<small>시드 대비 · '+basis+'</small></div>';
  }
  function saleTable(rows,compact=false){
    const labels=['종목명','매도일','매수일','매수가','비중','시드 대비 수익'];
    if(!compact)labels.splice(4,0,'손절가','1차수익');
    return table(labels,rows.map(h=>{
      const r=h.row;
      const badge=h.duplicate?'중복 제외':h.reason||(h.value===null?'수익 확인':h.corrected?'정정':'');
      const info=[h.memo,h.target?'목표 '+h.target:''].filter(Boolean).join(' · ');
      const result=h.value!==null&&/^[+-]?[0-9.]+$/.test(r[7])?signed(r[7]+'%')+'<small title="원문에 % 기호 없음">*</small>':signed(r[7]);
      const cells=[esc(r[2]),esc(r[1]),esc(r[0]),money(r[3]),esc(r[6]),result];
      if(!compact)cells.splice(4,0,money(r[4]),esc(r[5]));
      const cols=compact?[2,1,0,3,6,7]:[2,1,0,3,4,5,6,7];
      const out=cells.map((cell,j)=>editable('history',h.i,cols[j],cell));
      out[0]='<b>'+out[0]+'</b>'+(badge?' <small class="warn">'+badge+'</small>':'')+
        (info?'<small>'+esc(info)+'</small>':'');
      return out;
    }));
  }
  function monthInfo(s){
    if(!s.rows.length)return '';
    const label=s.missing?'확인분 합계':'시드 대비 합계';
    const names=new Set(s.rows.map(h=>h.row[2].toLowerCase().replaceAll(' ','')));
    return '<div class="sale-total">'+names.size+'종목 · '+s.rows.length+'건 · '+label+' '+signed(s.total)+
      (s.missing?' <small>수익 미확인 '+s.missing+'건 제외</small>':'')+'</div>';
  }
  function extraRows(s,compact){
    if(!s.extra.length)return '';
    return '<details class="excluded"><summary>합산 제외 '+s.extra.length+'건 · '+
      s.extra.map(h=>esc(h.row[2])+' ('+(h.reason||'중복')+')').join(', ')+'</summary>'+saleTable(s.extra,compact)+'</details>';
  }
  function currentSales(){
    const [year,m]=today().split('-'),s=monthStats(ledger(),year,+m);
    return '<section id="current-sales"><div class="bar"><h3>이번 달 매도종목 <small>'+year+'년 '+Number(m)+'월 · 매도일순</small></h3>'+
      monthInfo(s)+'</div>'+saleTable(s.rows,true)+extraRows(s,true)+
      '<p>분할 매도도 거래별로 표시합니다. 별표(*)는 원문에 %가 빠진 숫자로, % 단위로, 보합과 본전은 0%로 계산했습니다.</p></section>';
  }
  let dirty=false,saving=false,blocked=false,refresh=false;
  function editable(type,i,j,html){
    if(!admin)return html||'—';
    return '<button type="button" class="quick" title="클릭해서 바로 수정" data-quick="'+type+':'+i+':'+j+'">'+(html||'—')+'</button>';
  }
  function status(text){
    if($('[role=status]'))$('[role=status]').textContent=text;
  }
  function refreshWhenReady(){
    if(refresh&&!saving&&!dirty&&!blocked&&key&&!$('.typing')&&!$('dialog[open]')&&!$('#find:focus')){
      refresh=false;draw('저장 및 공개 완료');
    }
  }
  async function flushEdits(){
    if(saving||blocked||!dirty)return;
    const at=epoch;
    saving=true;
    try{
      while(dirty&&at===epoch){
        dirty=false;
        data.updated=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
        const sealed=await encrypt(data);
        if(at!==epoch)return;
        const result=await manage('save',{sha:version,box:JSON.parse(sealed)});
        if(at!==epoch)return;
        version=result.sha;
      }
      refresh=true;status('저장 및 공개 완료');
    }catch(e){
      if(at!==epoch)return;
      blocked=true;
      status(e.message==='denied'?'서버에서 관리자 키를 거부했습니다. 변경은 저장되지 않았습니다.':e.message==='conflict'?'다른 창에서 수정했습니다. 이 화면의 변경은 저장되지 않았습니다. 백업 후 새로고침하세요.':'공개 저장을 확인하지 못했습니다. 백업 후 다시 열어 확인하세요.');
    }finally{
      if(at===epoch){saving=false;setTimeout(refreshWhenReady,80);}
    }
  }
  function editCell(btn){
    if(!key||!admin||blocked||$('.typing'))return;
    const [type,x,y]=btn.dataset.quick.split(':'),i=+x,j=+y;
    const item=data.history[i];
    const origin=type==='history'?(data.corrections?.[item.ref]?.row||item.row):type==='hold'?data.holdings[i]:type==='day'?data.days[i].row:null;
    const value=origin?origin[j]:type==='period'?data.returns[i].periods[j][1]:data.returns[i].annual;
    const kind=({hold:['date','name','price','opt','opt','weight','text'],day:['name','weight','price','opt','result'],history:['date','sold','name','price','opt','text','weight','result']})[type]?.[j]||'result';
    const field=document.createElement('input');
    field.className='typing';field.maxLength=100;
    field.setAttribute('aria-label',btn.closest('td')?.dataset.label||'수익률');
    field.autocomplete='off';
    const init=value.replace(/%$/,'').replace(/원$/,'');
    field.value=kind==='text'||kind==='name'?value:init;
    const start=field.value,at=epoch;
    let undo=false;
    if(['weight','result','price','opt'].includes(kind))field.inputMode='decimal';
    field.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Escape'){e.preventDefault();undo=true;field.blur();}
      if(e.key==='Enter'){e.preventDefault();field.blur();}
      if(e.key==='Tab'){
        const list=Array.from(ui.querySelectorAll('.quick,.typing'));
        const target=list[list.indexOf(field)+(e.shiftKey?-1:1)];
        if(target){e.preventDefault();field.blur();if(!field.isConnected)target.click();}
      }
    };
    field.onblur=()=>{
      if(!field.isConnected||at!==epoch)return;
      let v=field.value.trim();
      if(undo||v===start){field.replaceWith(btn);if(undo&&!blocked)status('수정 취소');setTimeout(refreshWhenReady,80);return;}
      function invalid(msg){
        status(msg+' · Esc로 취소');
        field.setAttribute('aria-invalid','true');
        setTimeout(()=>{if(field.isConnected){field.focus();field.select();}},0);
      }
      if(blocked)return invalid('저장 상태를 먼저 확인하세요.');
      if((kind==='price'||kind==='opt')&&v)v=v.replace(/[,원]/g,'');
      if(kind==='weight'||kind==='result')v=v.replace(/%$/,'');
      if(['name','price','date','sold','weight'].includes(kind)&&!v)return invalid('필수 값입니다.');
      if(['date','sold'].includes(kind)&&!saleDate(v,item?.year||today().slice(0,4)))return invalid('날짜는 YYYY-MM-DD 또는 12월 30일처럼 입력하세요.');
      if(['price','opt'].includes(kind)&&v&&(!/^\d{1,12}$/.test(v)||+v<1))return invalid('금액을 원 단위 양의 정수로 입력하세요.');
      if(kind==='weight'){
        if(!/^\d+(\.\d{1,4})?$/.test(v)||+v<=0||+v>100)return invalid('비중은 0 초과 100 이하입니다.');
        v=fmt(+v);
      }
      if(kind==='result'){
        if(type==='day'&&!origin[3])return invalid('완료금액을 먼저 입력하세요.');
        if(!/^[+-]?\d+(\.\d{1,6})?$/.test(v)||+v< -100||+v>100000)return invalid('수익률을 숫자로 입력하세요.');
        v=percent(String(+v));
      }
      if(origin){
        const row=origin.slice();
        row[j]=v;
        if(type==='day'){
          if(j===2||j===3)row[4]=row[3]?percent(String(+((row[3]/row[2]-1)*100).toFixed(2))):'';
          if(j===3){
            if(row[3]&&!origin[3]){
              data.days[i].closedOn=selectedDate;dayTab='done';doneMonth='';
            }
            if(!row[3]){
              delete data.days[i].closedOn;
              dayTab=openGroup(data.days[i],selectedDate);
            }
          }
          data.days[i].row=row;
        }else if(type==='history'){
          if(/^\d{4}-/.test(row[0])&&/^\d{4}-/.test(row[1])&&row[0]>row[1])return invalid('매도일이 매수일보다 빠릅니다.');
          if(item.ref){
            data.corrections??={};data.corrections[item.ref]={row,at:new Date().toISOString()};
          }else item.row=row;
          const dt=saleDate(row[1],item.year);
          if(dt&&j===1){historyYear=dt.year;monthNo=dt.m;}
        }else data.holdings[i]=row;
      }else if(type==='period'){
        data.returns[i].periods[j][1]=v;
        data.returns[i].periods[j][2]=today();
      }else data.returns[i].annual=v;
      btn.textContent=v||'—';field.replaceWith(btn);
      dirty=true;status('저장 중…');resetTimer();flushEdits();
    };
    btn.replaceWith(field);field.focus();field.select();
  }
  if(admin)window.addEventListener('beforeunload',e=>{
    if(saving||dirty||blocked||$('.typing')){e.preventDefault();e.returnValue='';}
  });
  const tab = (v,label) => '<button data-view="'+v+'" aria-pressed="'+(v===view||v==='hold'&&view==='month')+'">'+label+'</button>';
  function draw(message=''){
    const day=view==='day';
    if(admin&&!message)message='셀을 눌러 수정 · Enter 또는 다른 칸을 누르면 바로 공개 · Esc 취소';
    const controls=admin?'<button data-action="backup">백업</button><button data-action="restore">복원</button>':'<button data-action="share">링크 복사</button>';
    main.innerHTML='<div class="head"><div><h2>실전매매</h2><small>'+(admin?'관리자 모드':'열람 전용')+' · '+(data.updated?'수정 '+esc(data.updated):'기준일 '+esc(data.asOf))+'</small></div>'+
      '<div class="tools">'+controls+'<button data-action="lock">'+lockIcon+' 잠금</button></div></div>'+
      (fallback?'<p class="warn">최신 기록을 대조하지 못해 마지막으로 확인한 자료를 표시합니다.</p>':'')+
      '<nav>'+tab('hold','스윙주')+tab('day','단타')+'</nav>'+
      (day?'':'<div class="sub"><button data-view="hold" aria-pressed="'+(view==='hold')+'">보유종목</button>'+tab('month','월별 수익률')+'</div>')+
      '<div role="status">'+esc(message)+'</div>'+(!day?performance():'')+'<div id="content"></div>'+
      '<footer>'+(admin?'저장하면 열람자에게 공개됩니다.':'직접 입력한 매매 기록입니다. 증권사에서 검증한 계좌 수익률과 다를 수 있습니다.')+'</footer>'+
      (admin?'<input hidden type="file" accept=".json" id="restoreFile"><dialog></dialog>':previous()?'<button data-action="previous">이 브라우저의 이전 기록 백업</button>':'');
    if(admin)$('#restoreFile').onchange=restore;
    if(day) drawDays(); else if(view==='hold') drawHoldings(); else drawMonths();
  }
  const stats = items => '<div class="stats">'+items.map(([label,value])=>'<div><small>'+label+'</small><b>'+value+'</b></div>').join('')+'</div>';
  const act = (action,label,i='',cls='')=>!admin&&action!=='more'?'':'<button class="'+cls+'" data-action="'+action+'" data-index="'+i+'">'+label+'</button>';
  function table(labels,rows){
    if(!admin&&labels.at(-1)==='관리'){labels=labels.slice(0,-1);rows=rows.map(r=>r.slice(0,-1));}
    if(!rows.length)return '<p class="empty">해당 기록이 없습니다.</p>';
    return '<div class="sheet"><table><thead><tr>'+labels.map(l=>'<th>'+l+'</th>').join('')+'</tr></thead><tbody>'+
      rows.map(cells=>'<tr>'+cells.map((value,i)=>'<td data-label="'+labels[i]+'">'+(value||'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  function holdingTable(start,end,past=false){
    const rows=data.holdings.slice(start,end);
    return table(['종목명','매매일','매수가','손절가','목표가',past?'기록 비중':'현재 비중','비고','관리'],
      rows.map(([d,n,b,s,t,p,m],offset)=>{
        const i=start+offset;
        return [editable('hold',i,1,'<b>'+esc(n)+'</b>'),editable('hold',i,0,esc(d)),editable('hold',i,2,money(b)),editable('hold',i,3,money(s)),editable('hold',i,4,money(t)),editable('hold',i,5,'<em>'+esc(p)+'</em>'),editable('hold',i,6,esc(m)),act('edit','수정',i)+act('sell','매도',i,'accent')+act('removeHold','삭제',i,'remove')];
      }));
  }
  function drawHoldings(){
    const split=data.pastHoldingCount, count=data.holdings.length;
    const known=Number.isInteger(split), active=known?data.holdings.slice(split):[];
    const w=sum(active,5);
    const past=split?'<section id="pastHoldings"><div class="bar"><h3>예전 종목 <small>'+split+'종목</small></h3>'+
      '<span class="past-note">현재 보유 합산 제외</span></div>'+holdingTable(0,split,true)+'</section>':'';
    $('#content').innerHTML=(known?
      stats([['현재 보유',active.length+'종목'],['사용 시드',fmt(w)],['잔여 비중',fmt(100-w)]])+
      '<div class="meter"><span style="width:'+Math.min(w,100)+'%"></span></div>':
      '<p class="warn">예전 종목의 구분을 확인할 수 없어 합계를 표시하지 않습니다.</p>')+
      past+'<section id="currentHoldings"><div class="bar"><h3>'+(known?'현재 보유종목':'보유종목')+
      ' <small>단위 원</small></h3>'+act('add','＋ 종목 추가','','primary')+'</div>'+
      holdingTable(split??0,count)+'</section>'+
      (known?'<p>잔여 비중은 100%에서 현재 보유종목의 비중만 뺀 값입니다.</p>':'')+removedList(false)+currentSales();
  }
  function dayContribution(d){
    const [,weight,,exit,result]=d.row;
    if(!exit)return null;
    const w=gain(weight),r=gain(result);
    return w>0&&w<=100&&r!==null?w*r/100:null;
  }
  // Older records have no separate completion date. Their record date is the closing date.
  const exitDate=d=>d.closedOn||d.date;
  // Imported holdings only have an observation date. Keep it separate from an actual purchase.
  const buyDate=d=>d.boughtOn||(d.group==='당일 매매'?d.date:'');
  const firstDate=d=>buyDate(d)||d.date;
  const openGroup=(d,date)=>d.group==='당일 매매'&&firstDate(d)===date?'new':'held';
  function dayAmount(total){
    if(total===null)return '<span class="warn">비중·수익 확인</span>';
    const digits=Math.abs(total*100-Math.round(total*100))<1e-8?2:4;
    return signed(percent(total.toFixed(digits).replace(/(\.\d{2}\d*?)0+$/, '$1')));
  }
  // Derive the balances from saved closes once, in completion order. A correction also
  // changes every subsequent balance, without creating a second trade at rollover.
  function dayBook(date){
    const book={new:[],held:[],done:[],count:0,yearCount:0,ytd:0,daily:0,total:0};
    const closes=new Map();
    data.days.forEach((d,i)=>{
      if(d.removedAt||firstDate(d)>date)return;
      const item={...d,i};
      if(d.row[3]&&exitDate(d)<=date){
        const end=exitDate(d);
        if(!closes.has(end))closes.set(end,[]);
        closes.get(end).push(item);
      }else{
        if(d.row[3]){item.later=true;item.row=[...d.row.slice(0,3),'',''];}
        book[openGroup(d,date)].push(item);
      }
    });
    const add=(a,b)=>a===null||b===null?null:a+b;
    let year='',running=0;
    for(const end of [...closes.keys()].sort()){
      if(year!==end.slice(0,4)){year=end.slice(0,4);running=0;}
      const rows=closes.get(end);
      const daily=rows.map(dayContribution).reduce(add,0);
      running=add(running,daily);
      book.total=add(book.total,daily);
      book.count+=rows.length;
      if(year===date.slice(0,4)){book.ytd=running;book.yearCount+=rows.length;}
      if(end===date)book.daily=daily;
      book.done.push({end,rows,daily,ytd:running,total:book.total});
    }
    book.done.reverse();
    book.held.sort((a,b)=>buyDate(b).localeCompare(buyDate(a)));
    return book;
  }
  function dayTotals(date,b){
    return '<div class="performance" id="dayTotals"><div><small>'+esc(date.slice(0,4))+'년 누적 수익률</small>'+dayAmount(b.ytd)+'</div>'+
      '<div><small>당일 수익률</small>'+dayAmount(b.daily)+'</div>'+
      '<div><small>전체 누적 수익률</small>'+dayAmount(b.total)+'</div>'+
      '<small>'+esc(date)+'까지 연내 완료 '+b.yearCount+'건 · 전체 '+b.count+'건<br>시드 대비 · 비중 × 수익률 합산</small></div>';
  }
  function dayTable(list){
    return table(['종목명','매수일','비중','매수금액','→','완료금액','수익률','관리'],list.map(d=>{
      const {row:[n,w,b,s,r],i,arrow,later}=d;
      const cell=(j,text)=>later?text:editable('day',i,j,text);
      const buy=buyDate(d)?esc(buyDate(d)):'미기재 <small>'+esc(d.date)+' 기록</small>';
      return [cell(0,'<b>'+esc(n)+'</b>'),buy,cell(1,esc(w)),cell(2,money(b)),s||arrow?'→':' ',cell(3,money(s)),cell(4,signed(r)),
        later?'—':act('change','수정',i)+(s?'':act('finish','완료',i,'accent')+act('removeDay','삭제',i,'remove'))];
    }));
  }
  function completedDays(done){
    if(!done.length)return '<p class="empty">이 날짜까지 완료한 매매가 없습니다.</p>';
    const months=[...new Set(done.map(d=>d.end.slice(0,7)))];
    if(!months.includes(doneMonth))doneMonth=months[0];
    const picker=months.length>1?'<select id="doneMonth" aria-label="완료 월">'+months.map(m=>
      '<option value="'+esc(m)+'" '+(m===doneMonth?'selected':'')+'>'+esc(m.slice(0,4))+'년 '+Number(m.slice(5))+'월</option>').join('')+'</select>':'';
    const days=done.filter(d=>d.end.slice(0,7)===doneMonth);
    return '<div class="bar"><h3>날짜별 완료종목 <small>완료일 기준 · '+days.length+'일</small></h3>'+picker+'</div>'+
      days.map(({end,rows,daily,ytd,total},i)=>
        '<details class="done-day" data-end="'+esc(end)+'" '+(i?'':'open')+'><summary><b>'+dateLabel(end)+' · '+rows.length+'건</b>'+
        '<span>당일 '+dayAmount(daily)+'</span><span>연간 누적 '+dayAmount(ytd)+'</span><span>전체 누적 '+dayAmount(total)+'</span></summary>'+
        dayTable(rows)+'</details>').join('');
  }
  function drawDays(){
    const dates=[...new Set([today(),...data.days.filter(d=>!d.removedAt).flatMap(d=>[d.date,firstDate(d),exitDate(d)])])].sort().reverse();
    if(!dates.includes(selectedDate))selectedDate=today();
    const b=dayBook(selectedDate);
    if(!dayTab)dayTab=b.new.length?'new':b.held.length?'held':b.count?'done':'new';
    const section=(id,label,count)=>'<button type="button" data-day-tab="'+id+'" aria-pressed="'+(dayTab===id)+'">'+label+' <span>'+count+'</span></button>';
    const list=b[dayTab],isNew=dayTab==='new';
    const body=dayTab==='done'?completedDays(b.done):
      '<h3>'+(isNew?'당일매매':'보유종목')+' <small>'+list.length+'건 · 비중 '+fmt(sum(list.map(d=>d.row),1))+'</small></h3>'+
      dayTable(list)+(isNew?'<p>조회일에 매수한 종목은 완료하면 완료종목으로, 미완료 상태로 날짜가 바뀌면 보유종목으로 이동합니다.</p>':
      '<p>이전 날짜에서 넘어온 종목과 직접 등록한 보유종목입니다. 매수일이 없는 원문은 기록일만 표시합니다.</p>'+(selectedDate===data.asOf?'<p>원문 메모 “5%는 보초병입니다”</p>':''));
    $('#content').innerHTML='<div class="bar"><select id="date" aria-label="조회 기준일">'+dates.map(d=>'<option value="'+esc(d)+'" '+(d===selectedDate?'selected':'')+'>'+dateLabel(d)+'</option>').join('')+'</select>'+act('newDay','＋ 매매 추가','','primary')+'</div>'+
      dayTotals(selectedDate,b)+'<div class="sub day-tabs">'+section('new','당일매매',b.new.length)+section('done','완료종목',b.count)+section('held','보유종목',b.held.length)+'</div>'+
      '<section id="dayRows">'+body+'</section>'+(dayTab==='done'?'':removedList(true))+
      '<p>금액 단위는 원입니다. 완료일 기준으로 거래별 비중 × 수익률을 합산합니다. 완료일이 없는 기존 완료 거래는 기록일로 집계합니다. 세금·수수료는 별도로 차감하지 않습니다.</p>';
    $('#date').onchange=e=>{selectedDate=e.target.value;doneMonth='';drawDays();};
    if($('#doneMonth'))$('#doneMonth').onchange=e=>{doneMonth=e.target.value;drawDays();};
  }
  function yearPicker(years,sales){
    return '<div class="year-picker" role="group" aria-label="수익률 연도 선택">'+years.map(year=>{
      const a=annual(year,sales);
      return '<button type="button" data-year="'+year+'" aria-pressed="'+(year===historyYear)+'"><span>'+year+'년</span>'+signed(a.value)+'</button>';
    }).join('')+'</div>';
  }
  function drawMonths(){
    const sales=ledger(),years=chosenYear(sales),a=annual(historyYear,sales);
    const y=data.returns.findIndex(r=>r.year===historyYear);
    const bins=Array.from({length:12},(_,i)=>monthStats(sales,historyYear,i+1));
    if(!monthNo){
      monthNo=historyYear===currentYear()?Number(today().slice(5,7)):
        bins.findLastIndex(s=>s.records.length)+1||periodRange(a.periods.at(-1)?.[0]||'12월')[1];
    }
    const months=bins.map((s,i)=>{
      const m=i+1,record=a.periods.find(([p])=>p===m+'월');
      const val=s.total||record?.[1]||'';
      const combined=a.periods.find(([p])=>{const [l,r]=periodRange(p);return l!==r&&l<=m&&m<=r;});
      const note=s.rows.length?s.rows.length+'건'+(s.missing?' · 일부':''):record?'원문':combined?esc(combined[0])+' 합산':'기록 없음';
      return '<button data-month="'+m+'" aria-pressed="'+(m===monthNo)+'"><small>'+m+'월</small>'+signed(val)+'<small>'+note+'</small></button>';
    }).join('');
    const labels=a.periods.map(([p,v],i)=>'<div><small>'+esc(p)+'</small>'+editable('period',y,i,signed(v))+
      (admin?act('period','설정',y+','+i):'')+'</div>').join('');
    const raw=data.returns[y]?.source;
    const validRows=bins.flatMap(s=>s.valid);
    const subtotal=validRows.length?pct(validRows.reduce((sum,h)=>sum+h.value,0)):'';
    const reconcile=subtotal?'<p class="reconcile">매도 이력 중 계산 가능 '+validRows.length+'건 합계 '+signed(subtotal)+
      (a.value&&gain(a.value)!==gain(subtotal)?' · 기간별 기록과 차이가 있어 별도로 표시합니다.':'')+'</p>':'';
    $('#content').innerHTML='<div class="bar"><h3>연도별 수익률 <small>연도를 선택하면 월별 내역이 표시됩니다.</small></h3>'+
      act('addMonth','＋ 수익률 입력','','primary')+'</div>'+yearPicker(years,sales)+
      '<div class="bar"><h3>'+historyYear+'년 월별 수익률</h3></div><div class="months chooser">'+months+'</div>'+reconcile+
      '<p>매도한 달에 시드 대비 수익을 한 번씩 합산합니다. ‘일부’는 확인 가능한 거래만 더한 값입니다. 거래 이력이 없는 달은 원문에 월별 값이 있는 경우만 표시합니다.</p>'+
      '<section class="year"><div class="bar"><h3>기간별 기록 <small>누적 수익률 기준</small></h3>'+
      (a.reported?'<span>연간 '+editable('annual',y,0,signed(a.value))+'</span>':'')+'</div>'+
      '<div class="periods">'+(labels||'별도 기간 기록 없음')+'</div>'+
      (raw?'<details><summary>원문 확인</summary>'+raw.map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>':'')+'</section>'+
      '<div class="bar"><h3>'+historyYear+'년 '+monthNo+'월 매매 이력</h3><input type="search" id="find" placeholder="이달 종목명 검색" aria-label="종목명 검색" value="'+esc(query)+'"></div>'+
      '<div id="history"></div>'+
      '<details><summary>집계 기준과 원문 차이</summary><p>월별 값은 매도일 기준입니다. 매도 연도가 없는 원문은 표의 연도를 사용합니다. 연도가 불분명하거나 날짜 표기가 잘못된 건은 해당 월의 합산 제외 목록에서 볼 수 있습니다.</p>'+
      '<p>별표(*)는 원문에 % 기호가 없는 값입니다. 수익 칸의 숫자는 % 단위로 보고 보합·본전은 0%로 처리합니다. 표기가 불명확한 값과 중복은 제외합니다. 원문 기간 수익률은 여러 달로 나누지 않았습니다. 미기재·중복·기간 차이로 월별 합계와 다를 수 있습니다.</p></details>';
    $('#find').oninput=e=>{query=e.target.value;drawHistory();};
    drawHistory();
  }
  function drawHistory(){
    const s=monthStats(ledger(),historyYear,monthNo);
    const match=h=>h.row[2].toLowerCase().includes(query.trim().toLowerCase());
    const rows=s.rows.filter(match);
    const grouped=annual(historyYear,[]).periods.find(([p])=>{
      const [lo,hi]=periodRange(p);return lo<=monthNo&&monthNo<=hi;
    });
    if(!s.records.length&&grouped){
      const [p,v]=grouped;
      $('#history').innerHTML='<p class="record-only">'+esc(p)+' 기록 '+signed(v)+' · '+(p.includes('~')?'합산 기록만 있어 월별로 나누지 않았습니다.':'개별 매도 이력은 없습니다.')+'</p>';
      return;
    }
    $('#history').innerHTML=monthInfo(s)+(query?' <small>검색 '+rows.length+'건 · 합계는 해당 월 전체</small>':'')+
      saleTable(rows)+extraRows({...s,extra:s.extra.filter(match)},false);
  }
  function input(name,label,value='',type='text',required=true,attrs=''){
    return '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+' '+attrs+' maxlength="100"></label>';
  }
  const price=(name,label,v,required=true)=>input(name,label+' (원)',v,'number',required,'min="1" step="1" max="999999999999" inputmode="numeric"');
  const weight=v=>input('w','비중 (%)',v?.replace('%',''),'number',true,'min="0.0001" max="100" step="0.0001" inputmode="decimal"');
  const rate=(name,label,v,required=true)=>input(name,label+' (%)',v?.replace('%',''),'number',required,'step="any" min="-100" max="100000"');
  const percent=s=>s===''?'':(Number(s)>0?'+':'')+s+'%';
  function editor(title,fields,note,apply,submitLabel='저장 및 공개'){
    if(!admin||saving||blocked)return;
    const dlg=$('dialog');
    dlg.innerHTML='<form autocomplete="off"><h2>'+esc(title)+'</h2><div class="fields">'+fields+'</div><p>'+note+'</p><div role="alert"></div><div class="tools"><button type="button" id="cancel">취소</button><button class="primary">'+esc(submitLabel)+'</button></div></form>';
    $('#cancel').onclick=()=>dlg.close();
    dlg.showModal();
    const form=dlg.querySelector('form');
    form.onsubmit=async e=>{
      e.preventDefault();
      const submit=dlg.querySelector('.primary'),at=epoch;
      if(submit.disabled)return;
      submit.disabled=true;
      let failure='저장을 확인하지 못했습니다. 관리 화면을 다시 열어 확인하세요.';
      dlg.oncancel=e=>e.preventDefault();
      $('#cancel').disabled=true;
      submit.textContent='저장 중…';
      try{
        const next=structuredClone(data);
        const values=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
        const warning=apply(next,values);
        if(warning){failure=warning;throw Error();}
        next.updated=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
        const sealed=await encrypt(next);
        if(at!==epoch||!dlg.open)return;
        const result=await manage('save',{sha:version,box:JSON.parse(sealed)});
        if(at!==epoch)return;
        version=result.sha;data=next;
        dlg.close(); draw('저장했습니다. 열람자는 메뉴를 다시 열면 최신 기록을 볼 수 있습니다.');
      }catch(err){
        if(at!==epoch)return;
        if(err.message==='denied')failure='서버에서 관리자 키를 거부했습니다. 변경은 저장되지 않았습니다.';
        if(err.message==='conflict')failure='다른 창에서 변경했습니다. 관리 화면을 다시 열어 주세요.';
        dlg.oncancel=null;
        $('#cancel').disabled=false;
        submit.textContent=submitLabel;
        dlg.querySelector('[role=alert]').textContent=failure; submit.disabled=false;
      }
    };
    return form;
  }
  function removedList(day){
    if(!admin)return '';
    const items=day?data.days:(data.removedHoldings||[]);
    const rows=[];
    items.forEach((item,i)=>{
      if(!item.removedAt||(day&&item.row[3]))return;
      const [name,date,weight]=day?[item.row[0],buyDate(item),item.row[1]]:[item.row[1],item.row[0],item.row[5]];
      rows.push([esc(name),esc(date||'미기재'),esc(weight),esc(item.removedAt),act(day?'undoDay':'undoHold','복원',i)]);
    });
    return rows.length?'<details class="removed"><summary>삭제한 종목 '+rows.length+'건 · 관리자 전용</summary>'+
      table(['종목명','매수일','비중','삭제일','관리'],rows)+'</details>':'';
  }
  function changeRemoval(day,i,undo){
    if(!admin||!Number.isInteger(i)||i<0)return;
    const item=day?data.days[i]:undo?data.removedHoldings?.[i]:data.holdings[i];
    // A historical view may show a position that has since closed. Never remove its sale.
    if(!item||!!item.removedAt!==undo||(day&&item.row[3]))return;
    const row=undo&&!day?item.row:item;
    const [name,date,weight,price]=day?[item.row[0],buyDate(item),item.row[1],item.row[2]]:[row[1],row[0],row[5],row[2]];
    const action=undo?'복원':'삭제';
    const note=esc(name)+' · 매수일 '+esc(date||'미기재')+' · '+money(price)+'원 · 비중 '+esc(weight)+'<br>'+
      (undo?'이 종목을 매매 기록에 다시 표시합니다.':'이 종목을 목록에서 삭제할까요? 매도로 집계하지 않으며, 삭제한 종목에서 복원할 수 있습니다.');
    editor((day?'단타':'스윙주')+' 종목 '+action,'',note,next=>{
      if(day){
        if(undo){
          delete next.days[i].removedAt;
          if(selectedDate<firstDate(item))selectedDate=firstDate(item);
          dayTab=openGroup(item,selectedDate);
        }else next.days[i].removedAt=today();
      }else if(undo){
        const previous=next.removedHoldings.splice(i,1)[0];
        const split=next.pastHoldingCount??0;
        const index=previous.past?Math.min(previous.index,split):Math.max(previous.index,split);
        next.holdings.splice(index,0,previous.row);
        if(previous.past)next.pastHoldingCount++;
      }else{
        next.removedHoldings??=[];
        const past=i<next.pastHoldingCount;
        next.removedHoldings.unshift({row:next.holdings.splice(i,1)[0],index:i,past,removedAt:today()});
        if(past)next.pastHoldingCount--;
      }
    },action+' 확인');
    if(!undo)$('dialog .primary').classList.add('danger');
    $('#cancel').focus();
  }
  function holding(i){
    const [d,n,b,s,t,w,m]=data.holdings[i]||[today()];
    editor(n?'보유종목 수정':'스윙주 추가',
      input('n','종목명',n)+input('d','매매일',d,n?'text':'date')+price('b','매수가',b)+weight(w)+price('s','손절가',s,false)+price('t','목표가',t,false)+input('m','비고',m,'text',false),
      '손절가, 목표가, 비고는 비워 둘 수 있습니다.',(next,f)=>{
        if(!f.n||!f.d)return '종목명과 매매일을 입력하세요.';
        const row=[f.d,f.n,f.b,f.s,f.t,f.w+'%',f.m];
        if(n)next.holdings[i]=row;else next.holdings.splice(next.pastHoldingCount??0,0,row);
      });
  }
  function sell(i){
    const [d,n,b,s,t,w,m]=data.holdings[i];
    editor(n+' 매도 기록',input('d','매도일',today(),'date')+weight(w)+input('first','1차수익','','text',false)+rate('r','시드 대비 수익'),
      '보유 비중 '+esc(w)+' 중 매도한 비중을 적으세요. 잔여 비중은 보유종목에 남습니다.',(next,f)=>{
        const left=+(parseFloat(w)-Number(f.w)).toFixed(4);
        if(left<0)return '매도 비중이 보유 비중보다 큽니다.';
        if(/^\d{4}-/.test(d)&&d>f.d)return '매도일을 확인하세요.';
        historyYear=f.d.slice(0,4);monthNo=Number(f.d.slice(5,7));query='';
        next.history.unshift({year:f.d.slice(0,4),group:Number(f.d.slice(5,7))+'월 · 직접 입력',row:[d,f.d,n,b,s,f.first,f.w+'%',percent(f.r)],memo:m,target:t});
        if(left)next.holdings[i][5]=fmt(left);
        else{
          next.holdings.splice(i,1);
          if(i<next.pastHoldingCount)next.pastHoldingCount--;
        }
      });
  }
  function dayEntry(i,finish){
    const entry=data.days[i], [n,w,b,s,r]=entry?.row||[];
    const unknown=entry&&!buyDate(entry);
    const defaultEnd=entry?.row[3]?exitDate(entry):entry?selectedDate:'';
    const form=editor(finish?'단타 완료':entry?'단타 수정':'단타 추가',
      input('d','매수일',entry?buyDate(entry):today(),'date',!unknown)+'<label>구분<select name="g"><option>당일 매매</option><option '+(entry?.group==='보유종목'?'selected':'')+'>보유종목</option></select></label>'+
      input('n','종목명',n)+weight(w)+price('b','매수금액',b)+price('s','완료금액',s,finish)+rate('r','수익률',r,false)+input('end','완료일',defaultEnd,'date',false),
      (unknown?'매수일 미기재 · 원문 기록일 '+esc(entry.date)+'입니다. ':'')+'완료일을 비우면 매수일 또는 기존 기록일로 집계합니다. 직접 입력한 수익률을 우선합니다.',(next,f)=>{
        if(!f.n)return '종목명을 입력하세요.';
        if(!f.s&&f.r)return '수익률을 기록하려면 완료금액이 필요합니다.';
        const result=f.s?percent(f.r||String(+((f.s/f.b-1)*100).toFixed(2))):'';
        if(!f.d&&f.g==='당일 매매')return '당일매매는 매수일을 입력하세요.';
        const item={date:f.g==='보유종목'&&entry?.group==='보유종목'?entry.date:f.d,group:f.g,row:[f.n,f.w+'%',f.b,f.s,result],arrow:entry?.arrow||false};
        if(f.g==='보유종목'&&f.d)item.boughtOn=f.d;
        if(f.s){
          item.closedOn=f.end||item.date;
          if(item.closedOn<firstDate(item))return '완료일이 매수일 또는 최초 기록일보다 빠릅니다.';
        }
        if(entry)next.days[i]=item;else next.days.unshift(item);
        selectedDate=item.closedOn||(selectedDate>=firstDate(item)?selectedDate:firstDate(item));
        dayTab=item.closedOn?'done':openGroup(item,selectedDate);
        doneMonth='';
      });
    const els=form.elements;
    for(const el of [els.b,els.s])el.oninput=()=>{
      els.r.value='';
      els.r.placeholder=els.b.value>0&&els.s.value>0?((els.s.value/els.b.value-1)*100).toFixed(2):'';
    };
    if(finish)els.s.focus();
  }
  function monthEntry(index){
    const [i,j]=index.split(',').map(Number);
    const edit=index!=='',y=edit?data.returns[i]:null;
    const [p,v]=y?.periods[j]||[(monthNo||Number(today().slice(5,7)))+'월',''];
    editor(edit?'수익률 수정':'수익률 입력',
      input('y','연도',y?.year||historyYear||currentYear(),'number',true,'min="1900" max="9999" '+(edit?'readonly':''))+
      input('p','기간',p)+input('r','기간 수익률 (%)',v.replace(/%$/,''))+
      rate('a','연간 수익률',y?.annual,false),
      '기간 예시  3월, 7~8월. 연간 수익률은 확인한 경우에만 입력하세요. 기존 연간 값은 기간을 눌러 수정할 수 있습니다.',(next,f)=>{
        if(!/^(?:[1-9]|1[0-2])(?:~(?:[1-9]|1[0-2]))?월$/.test(f.p))return '기간은 3월 또는 7~8월 형식으로 입력하세요.';
        if(!/^[+-]?\d+(\.\d+)?$/.test(f.r)&&f.r!==v)return '수익률을 숫자로 입력하세요.';
        let dest=next.returns.find(x=>x.year===f.y);
        if(!dest){dest={year:f.y,annual:'',periods:[]};next.returns.push(dest);next.returns.sort((a,b)=>b.year-a.year);}
        const interval=p=>p.slice(0,-1).split('~').map(Number);
        const [start,end=start]=interval(f.p);
        if(start>end||dest.periods.some(([label],k)=>{
          const [a,b=a]=interval(label);
          return (!edit||j!==k)&&a<=end&&b>=start;
        }))return '기존 기간과 겹치거나 순서가 잘못되었습니다.';
        historyYear=f.y;monthNo=end;
        const pair=[f.p,f.r===v?v:percent(f.r),today()];
        if(edit)dest.periods[j]=pair;else dest.periods.push(pair);
        dest.periods.sort((a,b)=>parseInt(a[0])-parseInt(b[0]));
        if(edit||f.a)dest.annual=percent(f.a);
      });
  }
  async function backup(old=false){
    const at=epoch;
    try {
      const blob=new Blob([old?previous():await encrypt(data)],{type:'application/json'});
      if(at!==epoch)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);link.download='실전매매-'+today()+'.json';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    }catch{if(at===epoch)$('[role=status]').textContent='백업을 만들지 못했습니다.';}
  }
  async function restore(e){
    const file=e.target.files[0],at=epoch;
    if(!file)return;
    e.target.value='';
    try{
      if(file.size>5000000)throw Error();
      const box=JSON.parse(await file.text());
      const restored=box.v===1 ? (await manage('previous',{box})).doc : await decrypt(box,key);
      await prepareHoldings(restored);
      if(at!==epoch)return;
      const groups=restored.pastHoldingCount===null?'구분 미확인':('현재 '+(restored.holdings.length-restored.pastHoldingCount)+'종목 · 예전 '+restored.pastHoldingCount+'종목');
      editor('백업 복원','',esc(restored.updated||restored.asOf)+' 기준 '+groups+', 단타 '+restored.days.filter(d=>!d.removedAt).length+'건으로 공유 기록을 교체합니다. 현재 기록은 먼저 백업하세요.',next=>{Object.assign(next,{removedHoldings:[]},restored);});
    }catch{if(at===epoch)$('[role=status]').textContent='실전매매 백업 파일을 확인하세요.';}
  }
  ui.addEventListener('click',event=>{
    const btn=event.target.closest('button');
    if(!btn||!key)return;
    if(blocked&&btn.dataset.action!=='backup')return;
    if(admin&&btn.dataset.quick){editCell(btn);return;}
    if($('.typing'))return;
    if((saving||dirty)&&!btn.dataset.month&&!btn.dataset.view){status('저장 중입니다. 잠시 후 다시 시도하세요.');return;}
    if(btn.dataset.dayTab){dayTab=btn.dataset.dayTab;drawDays();return;}
    if(btn.dataset.year){historyYear=btn.dataset.year;monthNo=0;query='';draw();return;}
    if(btn.dataset.month){monthNo=+btn.dataset.month;query='';drawMonths();return;}
    const {view:v,action,index}=btn.dataset;
    if(v){view=v;draw(saving?'저장 중…':'');return;}
    if(!admin&&!['lock','share','more','previous'].includes(action))return;
    const i=index===''?-1:Number(index);
    switch(action){
      case 'lock':lock();break;
      case 'share':
        navigator.clipboard.writeText(sharedUrl).then(()=>{if(key)$('[role=status]').textContent='열람 링크를 복사했습니다.';}).catch(()=>{if(key)$('[role=status]').textContent=sharedUrl;});
        break;
      case 'previous':backup(true);break;
      case 'backup':backup();break;
      case 'restore':$('#restoreFile').click();break;
      case 'add':case 'edit':holding(i);break;
      case 'sell':sell(i);break;
      case 'removeHold':case 'removeDay':case 'undoHold':case 'undoDay':
        changeRemoval(action.endsWith('Day'),i,action.startsWith('undo'));break;
      case 'newDay':case 'change':case 'finish':dayEntry(i,action==='finish');break;
      case 'addMonth':case 'period':monthEntry(index);break;
    }
  });
  lock();
  const route=()=>{
    if(location.hash!=='#trades')return;
    window.showDashboardTab('trades');
    const tab=document.querySelector('[data-tab="trades"]');
    if(tab.parentElement.scrollWidth>tab.parentElement.clientWidth)tab.parentElement.scrollLeft=tab.offsetLeft-tab.parentElement.clientWidth/2+tab.offsetWidth/2;
  };
  window.addEventListener('hashchange',route);
  route();
})();
