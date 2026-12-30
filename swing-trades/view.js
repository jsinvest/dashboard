'use strict';
(() => {
  const host = document.getElementById('swingTrades');
  const ui = host.attachShadow({mode:'open'});
  ui.innerHTML = '<link rel="stylesheet" href="swing-trades/view.css?v=20261230"><main></main>';
  const $ = selector => ui.querySelector(selector);
  const main = $('main');
  const store = 'trades.v1', device = 'trades.device', pending = 'swing.pending';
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
    if(box.v!==1 || box.salt!==salt) throw Error('잘못된 자료');
    const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(box.iv)}, k, bytes(box.cipher));
    const doc = JSON.parse(new TextDecoder().decode(raw));
    if (!['holdings','history','returns','days'].every(n=>Array.isArray(doc[n]))) throw Error('자료 형식 오류');
    return doc;
  }
  async function encrypt(doc) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const raw=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(doc)));
    return JSON.stringify({v:1,salt,iv:base64(iv),cipher:base64(new Uint8Array(raw))});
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
    let ready=false;
    try { ready=!!(localStorage.getItem(device)||sessionStorage.getItem(pending)); } catch {}
    main.innerHTML='<form id="gate" autocomplete="off"><div class="seal">'+lockIcon+'</div><h2>실전매매</h2>'+
      '<p>스윙주와 단타 기록을 보려면 비밀번호를 입력하세요.</p>'+
      '<div class="entry"><input type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="비밀번호" aria-label="비밀번호" required autocomplete="off"><button class="primary">잠금 해제</button></div>'+
      '<div role="alert"></div><small>'+(ready?'메뉴를 떠나거나 15분간 사용하지 않으면 잠깁니다.':'첫 연결은 PC 바탕화면의 ‘실전매매 - 첫 연결’ 바로가기를 이용하세요.')+'</small></form>';
    $('#gate').onsubmit=unlock;
  }
  async function unlock(e){
    e.preventDefault();
    const form=e.target, pin=$('#gate input'), button=$('#gate button'), error=$('[role=alert]');
    const at=epoch;
    if(button.disabled) return;
    button.disabled=true; button.textContent='확인 중'; error.textContent='';
    let failure='브라우저의 사이트 저장 권한을 확인하세요.';
    try {
      const token=sessionStorage.getItem(pending)||localStorage.getItem(device);
      if(!token){failure='먼저 전용 바로가기로 이 브라우저를 연결해 주세요.';throw Error();}
      const saved=localStorage.getItem(store);
      failure='매매 자료를 읽지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.';
      const box=saved ? JSON.parse(saved) : await (await fetch('swing-trades/records.json?v=20261230',{cache:'no-store'})).json();
      if(at!==epoch)return;
      salt=box.salt;
      const material=await crypto.subtle.importKey('raw',enc.encode(token+'|'+pin.value),'PBKDF2',false,['deriveKey']);
      const k=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes(salt),iterations:600000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      failure='비밀번호 또는 연결 정보가 맞지 않습니다.';
      const doc=await decrypt(box,k);
      if(at!==epoch||host.classList.contains('hidden'))return;
      failure='이 브라우저에 연결 정보를 저장하지 못했습니다.';
      localStorage.setItem(device,token); sessionStorage.removeItem(pending);
      version=saved; data=doc; key=k;
      resetTimer(); draw();
    } catch {
      if(at!==epoch)return;
      error.textContent=failure; button.disabled=false; button.textContent='잠금 해제'; form.reset(); pin.focus();
    }
  }
  window.lockSwingTrades=()=>{if(key || $('#gate input')?.value || $('#gate button')?.disabled)lock();};
  window.addEventListener('pagehide',lock);
  ['keydown','pointerdown','wheel','touchmove'].forEach(name=>host.addEventListener(name,resetTimer,{passive:true}));
  window.addEventListener('storage',e=>{if(key && [null,device,store].includes(e.key))lock();});
  const tab = (v,label) => '<button data-view="'+v+'" aria-pressed="'+(v===view||v==='hold'&&view==='month')+'">'+label+'</button>';
  function draw(message=''){
    const day=view==='day';
    main.innerHTML='<div class="head"><div><h2>실전매매</h2><small>원본 기준 '+esc(data.asOf)+' · '+(data.updated?'이 브라우저에 저장됨 '+esc(data.updated):'사용자 제공 기록')+'</small></div>'+
      '<div class="tools"><button data-action="connect">기기 연결</button><button data-action="backup">백업</button><button data-action="restore">복원</button><button data-action="lock">'+lockIcon+' 잠금</button></div></div>'+
      '<nav>'+tab('hold','스윙주')+tab('day','단타')+'</nav>'+
      (day?'':'<div class="sub"><button data-view="hold" aria-pressed="'+(view==='hold')+'">보유종목</button>'+tab('month','월별 수익률')+'</div>')+
      '<div role="status">'+esc(message)+'</div><div id="content"></div>'+
      '<footer>수정 내역은 이 브라우저에만 암호화해 저장됩니다. 사이트 데이터 삭제 전 백업하세요. 다른 기기에서는 첫 연결 후 백업을 복원하세요.</footer>'+
      '<input hidden type="file" accept=".json" id="restoreFile"><dialog></dialog>';
    $('#restoreFile').onchange=restore;
    if(day) drawDays(); else if(view==='hold') drawHoldings(); else drawMonths();
  }
  const stats = items => '<div class="stats">'+items.map(([label,value])=>'<div><small>'+label+'</small><b>'+value+'</b></div>').join('')+'</div>';
  const act = (action,label,i='',cls='')=>'<button class="'+cls+'" data-action="'+action+'" data-index="'+i+'">'+label+'</button>';
  function table(labels,rows){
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
    const groupTable=g=>{
      const list=rows.filter(d=>d.group===g);
      if(!list.length)return '';
      return '<h3>'+g+' <small>'+list.length+'건'+(g==='보유종목'&&selectedDate===data.asOf?' · 원문 메모 “5%는 보초병입니다”':'')+'</small></h3>'+
        table(['종목명','비중','매수금액','→','완료금액','수익률','상태','관리'],list.map(({row:[n,w,b,s,r],i,arrow})=>
          ['<b>'+esc(n)+'</b>',esc(w),money(b),s||arrow?'→':' ',money(s),signed(r),s?'<span class="done">완료</span>':'<em>보유</em>',act('change','수정',i)+(s?'':act('finish','완료',i,'accent'))]));
    };
    $('#content').innerHTML='<div class="bar"><select id="date" aria-label="매매일">'+dates.map(d=>'<option value="'+d+'" '+(d===selectedDate?'selected':'')+'>'+dateLabel(d)+'</option>').join('')+'</select>'+act('newDay','＋ 매매 추가','','primary')+'</div>'+
      stats([['보유 중',open.length+'건'],['보유 비중',fmt(sum(open.map(d=>d.row),1))],['매매 완료',(rows.length-open.length)+'건']])+
      groupTable('당일 매매')+groupTable('보유종목')+
      '<p>금액 단위는 원입니다. 원문 수익률은 입력값 그대로 표시하며, 완료금액이 비어 있으면 보유로 집계합니다.</p>';
    $('#date').onchange=e=>{selectedDate=e.target.value;drawDays();};
  }
  function drawMonths(){
    const years=[...new Set(data.history.map(h=>h.year))].sort().reverse();
    $('#content').innerHTML='<div class="bar"><h3>시드 대비 수익률</h3>'+act('addMonth','＋ 수익률 입력','','primary')+'</div>'+
      data.returns.map(({year,annual,periods,source},i)=>
        '<section class="year"><div class="bar"><h3>'+esc(year)+'년</h3><div>연간 '+(annual?signed(annual):'미기재')+'</div></div>'+
        '<div class="months">'+periods.map(([p,v],j)=>'<button data-action="period" data-index="'+i+','+j+'"><small>'+esc(p)+'</small>'+signed(v)+'</button>').join('')+'</div>'+
        (source?'<details><summary>수익률 원문</summary>'+source.map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>':'')+'</section>').join('')+
      '<p>기간을 누르면 수정할 수 있습니다. 월별·연간 수익률은 직접 기록한 값이며, 매매 이력과 별도로 관리합니다.</p>'+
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
    const dlg=$('dialog');
    dlg.innerHTML='<form autocomplete="off"><h2>'+esc(title)+'</h2><div class="fields">'+fields+'</div><p>'+note+'</p><div role="alert"></div><div class="tools"><button type="button" id="cancel">취소</button><button class="primary">저장</button></div></form>';
    $('#cancel').onclick=()=>dlg.close();
    dlg.showModal();
    const form=dlg.querySelector('form');
    form.onsubmit=async e=>{
      e.preventDefault();
      const submit=dlg.querySelector('.primary'),at=epoch;
      if(submit.disabled)return;
      submit.disabled=true;
      let failure='저장하지 못했습니다. 저장 공간과 브라우저 권한을 확인해 주세요.';
      try{
        const next=structuredClone(data);
        const values=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
        const warning=apply(next,values);
        if(warning){failure=warning;throw Error();}
        next.updated=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
        const sealed=await encrypt(next);
        if(at!==epoch||!dlg.open)return;
        if(localStorage.getItem(store)!==version){failure='다른 창에서 바뀐 내역이 있습니다. 다시 열어 주세요.';throw Error();}
        localStorage.setItem(store,sealed);
        version=sealed;data=next;
        dlg.close(); draw('저장했습니다.');
      }catch{
        if(at!==epoch)return;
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
  async function backup(){
    const at=epoch;
    try {
      const blob=new Blob([version||await encrypt(data)],{type:'application/json'});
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
      const restored=await decrypt(JSON.parse(await file.text()),key);
      if(at!==epoch)return;
      editor('백업 복원','',esc(restored.updated||restored.asOf)+' 기준 보유 '+restored.holdings.length+'종목, 단타 '+restored.days.length+'건으로 이 브라우저의 기록을 교체합니다. 현재 기록은 먼저 백업하세요.',next=>{Object.assign(next,restored);});
    }catch{if(at===epoch)$('[role=status]').textContent='이 연결에서 사용할 수 있는 실전매매 백업 파일인지 확인하세요.';}
  }
  ui.addEventListener('click',event=>{
    const btn=event.target.closest('button');
    if(!btn||!key)return;
    const {view:v,action,index}=btn.dataset;
    if(v){view=v;draw();return;}
    const i=index===''?-1:Number(index);
    switch(action){
      case 'lock':lock();break;
      case 'connect':{
        const dlg=$('dialog');
        dlg.innerHTML='<h2>다른 기기 연결</h2><p>내 기기에서만 연결 주소를 여세요. 이 주소와 비밀번호로 원본 기록을 열 수 있으니 다른 사람과 공유하지 마세요.</p><p>수정 기록은 백업 후 새 기기에서 복원하세요.</p><div role="alert"></div><div class="tools"><button id="cancel">닫기</button><button id="copy" class="primary">연결 주소 복사</button></div>';
        $('#cancel').onclick=()=>dlg.close();
        $('#copy').onclick=async()=>{
          try{
            const url=new URL('swing-trades/connect.html',location.href);
            url.hash=localStorage.getItem(device);
            await navigator.clipboard.writeText(url.href);
            dlg.querySelector('#copy').textContent='복사 완료';
          }catch{dlg.querySelector('[role=alert]').textContent='주소를 복사하지 못했습니다. 브라우저 권한을 확인하세요.';}
        };
        dlg.showModal();
        break;
      }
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
