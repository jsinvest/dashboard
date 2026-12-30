'use strict';
(() => {
  const host = document.getElementById('swingTrades');
  const ui = host.attachShadow({mode:'open'});
  ui.innerHTML = '<link rel="stylesheet" href="swing-trades/view.css?v=20261230-share2"><main></main>';
  const $ = selector => ui.querySelector(selector);
  const main = $('main');
  const sharedUrl='https://jsinvest.github.io/dashboard/#trades';
  const admin=location.hostname==='127.0.0.1' && location.pathname==='/manage/' && !window.showDashboardTab;
  const session=admin ? (location.hash.slice(1)||sessionStorage.getItem('journal-session')) : '';
  if(admin){
    history.replaceState(null,'',location.pathname);
    if(session)sessionStorage.setItem('journal-session',session);
  }
  let fallback=false;
  async function manage(action,payload={}){
    if(!admin||!session)throw Error();
    const response=await fetch('/journal',{method:'POST',headers:{'Content-Type':'application/json','X-Session':session},body:JSON.stringify({action,...payload})});
    if(response.status===409)throw Error('conflict');
    if(!response.ok)throw Error('save');
    return response.json();
  }
  async function loadRecord(){
    fallback=false;
    if(admin)return manage('read');
    const url='https://api.github.com/repos/jsinvest/dashboard/contents/swing-trades/records.json?ref=main';
    try{
      const res=await fetch(url,{cache:'no-store',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(4500)});
      if(!res.ok)throw Error();
      const box=await res.json();
      if(box.v!==2)throw Error();
      return {box};
    }catch{
      fallback=true;
      const res=await fetch('swing-trades/records.json?ts='+Date.now(),{cache:'no-store'});
      if(!res.ok)throw Error();
      return {box:await res.json()};
    }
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
  const sum = (rows,i) => rows.reduce((v,row)=>v+parseFloat(row[i]),0);
  const lockIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 1 1 10 0v3m-5 4v3"/></svg>';
  let data, key, salt, version, idle, epoch=0, view='hold', selectedDate, historyYear='', query='', limit=40;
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
  function resetTimer(){
    clearTimeout(idle);
    if(key) idle=setTimeout(lock,15*60000);
  }
  function lock(){
    ++epoch;
    key=data=version=salt=null;
    selectedDate=undefined; view='hold'; historyYear=query=''; limit=40;
    clearTimeout(idle);
    main.innerHTML='<form id="gate" autocomplete="off"><div class="seal">'+lockIcon+'</div><h2>실전매매</h2>'+
      '<p>'+(admin?'관리자용 · 매매 기록을 등록하고 수정합니다.':'스윙주와 단타 매매 내역, 수익률을 확인하세요.')+'</p>'+
      '<div class="entry"><input type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="비밀번호" aria-label="비밀번호" required autocomplete="off"><button class="primary">잠금 해제</button></div>'+
      '<div role="alert"></div><small>'+(admin?'이 PC의 관리자 권한으로 저장합니다.':'열람 전용 · 메뉴를 떠나면 잠깁니다.')+'</small></form>';
    $('#gate').onsubmit=unlock;
  }
  async function unlock(e){
    e.preventDefault();
    const form=e.target, pin=$('#gate input'), button=$('#gate button'), error=$('[role=alert]');
    const at=epoch;
    if(button.disabled) return;
    button.disabled=true; button.textContent='확인 중'; error.textContent='';
    let failure=admin?'기록을 읽지 못했습니다. 관리 화면을 다시 열고 GitHub 연결을 확인하세요.':'기록을 불러오지 못했습니다. 잠시 후 다시 시도하세요.';
    try {
      const {box,sha}=await loadRecord();
      if(at!==epoch)return;
      salt=box.salt;
      const material=await crypto.subtle.importKey('raw',enc.encode(pin.value),'PBKDF2',false,['deriveKey']);
      const k=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes(salt),iterations:600000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      failure='비밀번호가 맞지 않습니다.';
      const doc=await decrypt(box,k);
      if(at!==epoch||host.classList.contains('hidden'))return;
      version=sha; data=doc; key=k;
      resetTimer(); draw();
    } catch {
      if(at!==epoch)return;
      error.textContent=failure; button.disabled=false; button.textContent='잠금 해제'; form.reset(); pin.focus();
    }
  }
  window.lockSwingTrades=()=>{if(key || $('#gate input')?.value || $('#gate button')?.disabled)lock();};
  window.addEventListener('pagehide',lock);
  ['keydown','pointerdown','wheel','touchmove'].forEach(name=>host.addEventListener(name,resetTimer,{passive:true}));
  function performance(){
    const y=data.returns[0];
    if(!y?.periods.length)return '';
    const [period,last]=y.periods.at(-1);
    const simple=y.periods.every(([,v])=>/^[+-]?\d+(\.\d+)?%$/.test(v));
    const total=simple ? y.periods.reduce((a,[,v])=>a+parseFloat(v),0) : null;
    const label=y.annual?'연간 기록':'기간 수익률 단순합';
    const amount=y.annual||(simple?percent(String(+total.toFixed(4))):'');
    return '<div class="performance"><div><small>'+esc(y.year)+'년 '+label+'</small>'+signed(amount)+'</div>'+
      '<div><small>최근 기록 · '+esc(period)+'</small>'+signed(last)+'</div>'+
      '<small>시드 대비 · 직접 기록'+(y.annual?'':' · 복리 미적용')+'</small></div>';
  }
  const tab = (v,label) => '<button data-view="'+v+'" aria-pressed="'+(v===view||v==='hold'&&view==='month')+'">'+label+'</button>';
  function draw(message=''){
    const day=view==='day';
    const controls=admin?'<button data-action="backup">백업</button><button data-action="restore">복원</button>':'<button data-action="share">링크 복사</button>';
    main.innerHTML='<div class="head"><div><h2>실전매매</h2><small>'+(admin?'관리자':'열람 전용')+' · '+(data.updated?'수정 '+esc(data.updated):'기준일 '+esc(data.asOf))+'</small></div>'+
      '<div class="tools">'+controls+'<button data-action="lock">'+lockIcon+' 잠금</button></div></div>'+
      (fallback?'<p class="warn">최근 게시본을 표시합니다. 새로 저장한 내역은 반영까지 몇 분 걸릴 수 있습니다.</p>':'')+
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
  function drawHoldings(){
    const rows=data.holdings,w=sum(rows,5);
    $('#content').innerHTML=stats([['보유종목',rows.length+'종목'],['사용 시드',fmt(w)],['잔여 비중',fmt(100-w)]])+
      '<div class="meter"><span style="width:'+Math.min(w,100)+'%"></span></div>'+
      '<div class="bar"><h3>보유종목 <small>단위 원</small></h3>'+act('add','＋ 종목 추가','','primary')+'</div>'+
      table(['종목명','매매일','매수가','손절가','목표가','현재 비중','비고','관리'],rows.map(([d,n,b,s,t,p,m],i)=>
       ['<b>'+esc(n)+'</b>',esc(d),money(b),money(s),money(t),'<em>'+esc(p)+'</em>',esc(m),act('edit','수정',i)+act('sell','매도',i,'accent')]))+
      '<p>잔여 비중은 100%에서 현재 비중 합계를 뺀 값입니다. 공란은 — 로 표시합니다.</p>';
  }
  function drawDays(){
    const dates=[...new Set(data.days.map(d=>d.date))].sort().reverse();
    if(!dates.includes(selectedDate)) selectedDate=dates[0];
    const rows=data.days.map((d,i)=>({...d,i})).filter(d=>d.date===selectedDate);
    const open=rows.filter(d=>!d.row[3]);
    const closed=rows.filter(d=>d.row[3]);
    const avg=closed.length?closed.reduce((a,d)=>a+parseFloat(d.row[4]),0)/closed.length:null;
    const groupTable=g=>{
      const list=rows.filter(d=>d.group===g);
      if(!list.length)return '';
      return '<h3>'+g+' <small>'+list.length+'건'+(g==='보유종목'&&selectedDate===data.asOf?' · 원문 메모 “5%는 보초병입니다”':'')+'</small></h3>'+
        table(['종목명','비중','매수금액','→','완료금액','수익률','상태','관리'],list.map(({row:[n,w,b,s,r],i,arrow})=>
          ['<b>'+esc(n)+'</b>',esc(w),money(b),s||arrow?'→':' ',money(s),signed(r),s?'<span class="done">완료</span>':'<em>보유</em>',act('change','수정',i)+(s?'':act('finish','완료',i,'accent'))]));
    };
    $('#content').innerHTML='<div class="bar"><select id="date" aria-label="매매일">'+dates.map(d=>'<option value="'+d+'" '+(d===selectedDate?'selected':'')+'>'+dateLabel(d)+'</option>').join('')+'</select>'+act('newDay','＋ 매매 추가','','primary')+'</div>'+
      stats([['보유 중',open.length+'건'],['보유 비중',fmt(sum(open.map(d=>d.row),1))],['매매 완료',(rows.length-open.length)+'건']])+
      (Number.isFinite(avg)?'<p>완료 '+closed.length+'건 평균 수익률 '+signed(percent(String(+avg.toFixed(4))))+' · 종목별 수익률의 단순평균으로 비중은 반영하지 않았습니다.</p>':'')+
      groupTable('당일 매매')+groupTable('보유종목')+
      '<p>금액 단위는 원입니다. 원문 수익률은 입력값 그대로 표시하며, 완료금액이 비어 있으면 보유로 집계합니다.</p>';
    $('#date').onchange=e=>{selectedDate=e.target.value;drawDays();};
  }
  function drawMonths(){
    const years=[...new Set(data.history.map(h=>h.year))].sort().reverse();
    $('#content').innerHTML='<div class="bar"><h3>시드 대비 수익률</h3>'+act('addMonth','＋ 수익률 입력','','primary')+'</div>'+
      data.returns.map(({year,annual,periods,source},i)=>
        '<section class="year"><div class="bar"><h3>'+esc(year)+'년</h3><div>연간 '+(annual?signed(annual):'미기재')+'</div></div>'+
        '<div class="months">'+periods.map(([p,v],j)=>'<button '+(admin?'data-action="period" data-index="'+i+','+j+'"':'disabled')+'><small>'+esc(p)+'</small>'+signed(v)+'</button>').join('')+'</div>'+
        (source?'<details><summary>수익률 원문</summary>'+source.map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>':'')+'</section>').join('')+
      '<p>'+(admin?'기간을 누르면 수정할 수 있습니다. ':'')+'월별·연간 수익률은 직접 기록한 값이며, 매매 이력과 별도로 관리합니다.</p>'+
      '<div class="bar"><h3>매매 이력</h3><div class="tools"><select id="year" aria-label="표 연도"><option value="">전체 연도</option>'+
      years.map(y=>'<option '+(historyYear===y?'selected':'')+' value="'+y+'">'+y+'년</option>').join('')+'</select><input type="search" id="find" placeholder="종목명 검색" aria-label="종목명 검색" value="'+esc(query)+'"></div></div>'+
      '<div id="history"></div>';
    $('#find').oninput=e=>{query=e.target.value;limit=40;drawHistory();};
    $('#year').onchange=e=>{historyYear=e.target.value;limit=40;drawHistory();};
    drawHistory();
  }
  function drawHistory(){
    const items=data.history.filter(h=>(!historyYear||h.year===historyYear)&&h.row[2].toLowerCase().includes(query.trim().toLowerCase()));
    $('#history').innerHTML='<p>원문 표 순서 · '+items.length+'행 · 연도는 표의 위치 기준입니다. 동일한 두 행은 중복으로 표시했습니다.</p>'+
      table(['종목명','표 구간','매수일','매도일','매수가','손절가','1차수익','비중','시드 대비 수익'],items.slice(0,limit).map(({row:r,year,group,duplicate,memo,target})=>
        ['<b>'+esc(r[2])+'</b>'+(duplicate?' <small class="warn">중복</small>':'')+(memo||target?'<small>'+esc([memo,target?'목표 '+target:''].filter(Boolean).join(' · '))+'</small>':''),
         esc(year+' · '+group),esc(r[0]),esc(r[1]),money(r[3]),money(r[4]),esc(r[5]),esc(r[6]),signed(r[7])]))+
      (items.length>limit?act('more','더 보기 ('+limit+' / '+items.length+')','','more'):'');
  }

  function input(name,label,value='',type='text',required=true,attrs=''){
    return '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+' '+attrs+' maxlength="100"></label>';
  }
  const price=(name,label,v,required=true)=>input(name,label+' (원)',v,'number',required,'min="1" step="1" max="999999999999" inputmode="numeric"');
  const weight=v=>input('w','비중 (%)',v?.replace('%',''),'number',true,'min="0.0001" max="100" step="0.0001" inputmode="decimal"');
  const rate=(name,label,v,required=true)=>input(name,label+' (%)',v?.replace('%',''),'number',required,'step="any" min="-100" max="100000"');
  const percent=s=>s===''?'':(Number(s)>0?'+':'')+s+'%';
  function editor(title,fields,note,apply){
    if(!admin)return;
    const dlg=$('dialog');
    dlg.innerHTML='<form autocomplete="off"><h2>'+esc(title)+'</h2><div class="fields">'+fields+'</div><p>'+note+'</p><div role="alert"></div><div class="tools"><button type="button" id="cancel">취소</button><button class="primary">저장 및 공개</button></div></form>';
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
        if(err.message==='conflict')failure='다른 창에서 변경했습니다. 관리 화면을 다시 열어 주세요.';
        dlg.oncancel=null;
        $('#cancel').disabled=false;
        submit.textContent='저장 및 공개';
        dlg.querySelector('[role=alert]').textContent=failure; submit.disabled=false;
      }
    };
    return form;
  }
  function holding(i){
    const [d,n,b,s,t,w,m]=data.holdings[i]||[today()];
    editor(n?'보유종목 수정':'스윙주 추가',
      input('n','종목명',n)+input('d','매매일',d,n?'text':'date')+price('b','매수가',b)+weight(w)+price('s','손절가',s,false)+price('t','목표가',t,false)+input('m','비고',m,'text',false),
      '손절가, 목표가, 비고는 비워 둘 수 있습니다.',(next,f)=>{
        if(!f.n||!f.d)return '종목명과 매매일을 입력하세요.';
        const row=[f.d,f.n,f.b,f.s,f.t,f.w+'%',f.m];
        if(n)next.holdings[i]=row;else next.holdings.unshift(row);
      });
  }
  function sell(i){
    const [d,n,b,s,t,w,m]=data.holdings[i];
    editor(n+' 매도 기록',input('d','매도일',today(),'date')+weight(w)+input('first','1차수익','','text',false)+rate('r','시드 대비 수익'),
      '보유 비중 '+esc(w)+' 중 매도한 비중을 적으세요. 잔여 비중은 보유종목에 남습니다.',(next,f)=>{
        const left=+(parseFloat(w)-Number(f.w)).toFixed(4);
        if(left<0)return '매도 비중이 보유 비중보다 큽니다.';
        if(/^\d{4}-/.test(d)&&d>f.d)return '매도일을 확인하세요.';
        next.history.unshift({year:f.d.slice(0,4),group:Number(f.d.slice(5,7))+'월 · 직접 입력',row:[d,f.d,n,b,s,f.first,f.w+'%',percent(f.r)],memo:m,target:t});
        if(left)next.holdings[i][5]=fmt(left);else next.holdings.splice(i,1);
      });
  }
  function dayEntry(i,finish){
    const entry=data.days[i], [n,w,b,s,r]=entry?.row||[];
    const form=editor(finish?'단타 완료':entry?'단타 수정':'단타 추가',
      input('d','기록일',entry?.date||today(),'date')+'<label>구분<select name="g"><option>당일 매매</option><option '+(entry?.group==='보유종목'?'selected':'')+'>보유종목</option></select></label>'+
      input('n','종목명',n)+weight(w)+price('b','매수금액',b)+price('s','완료금액',s,finish)+rate('r','수익률',r,false),
      '완료금액을 입력하면 가격 기준 수익률을 계산합니다. 직접 입력한 수익률을 우선하며 세금과 수수료는 자동 반영하지 않습니다.',(next,f)=>{
        if(!f.n)return '종목명을 입력하세요.';
        if(!f.s&&f.r)return '수익률을 기록하려면 완료금액이 필요합니다.';
        const result=f.s?percent(f.r||String(+((f.s/f.b-1)*100).toFixed(2))):'';
        const item={date:f.d,group:f.g,row:[f.n,f.w+'%',f.b,f.s,result],arrow:entry?.arrow||false};
        if(entry)next.days[i]=item;else next.days.unshift(item);
        selectedDate=f.d;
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
    const [p,v]=y?.periods[j]||[Number(today().slice(5,7))+'월',''];
    editor(edit?'수익률 수정':'수익률 입력',
      input('y','연도',y?.year||today().slice(0,4),'number',true,'min="1900" max="9999" '+(edit?'readonly':''))+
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
        const pair=[f.p,f.r===v?v:percent(f.r)];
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
      if(at!==epoch)return;
      editor('백업 복원','',esc(restored.updated||restored.asOf)+' 기준 보유 '+restored.holdings.length+'종목, 단타 '+restored.days.length+'건으로 공유 기록을 교체합니다. 현재 기록은 먼저 백업하세요.',next=>{Object.assign(next,restored);});
    }catch{if(at===epoch)$('[role=status]').textContent='실전매매 백업 파일을 확인하세요.';}
  }
  ui.addEventListener('click',event=>{
    const btn=event.target.closest('button');
    if(!btn||!key)return;
    const {view:v,action,index}=btn.dataset;
    if(v){view=v;draw();return;}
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
      case 'newDay':case 'change':case 'finish':dayEntry(i,action==='finish');break;
      case 'addMonth':case 'period':monthEntry(index);break;
      case 'more':limit+=60;drawHistory();break;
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
