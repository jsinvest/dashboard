(()=>{
  const el=id=>document.getElementById(id);
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const normalize=v=>String(v??'').toLowerCase().replace(/\s+/g,'');
  let data, history=[], historyState='loading';
  const weekStart=value=>{const d=new Date(value+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10);};
  const weekEnd=value=>{const d=new Date(value+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+6);return d.toISOString().slice(0,10);};
  const priceLabel=value=>value==null?'미제시':Number(value).toLocaleString('ko-KR')+'원';
  const weekLabel=document.createElement('label');
  weekLabel.textContent='리포트 주간 ';
  const weekSelect=document.createElement('select');weekSelect.id='dailyReportWeek';weekSelect.setAttribute('aria-label','리포트 주간');
  weekLabel.append(weekSelect);el('dailyReportSearch').before(weekLabel);
  const comparison=document.createElement('div');
  comparison.id='dailyReportComparison';
  el('dailyReportResults').before(comparison);
  function renderComparison(query,rows){
    comparison.hidden=!query;
    if(!query){comparison.innerHTML='';return;}
    if(historyState!=='ready'){
      comparison.textContent=historyState==='loading'?'보유 리포트 최고목표주가 조회 중…':'보유 리포트 DB를 불러오지 못해 최고목표주가 비교가 불가능해요.';
      return;
    }
    const codes=new Set(rows.map(r=>r.code));
    const matches=history.filter(r=>codes.has(r['종목코드'])||Object.values(r).some(v=>normalize(v).includes(query)));
    const matchedCodes=new Set(matches.map(r=>r['종목코드']));
    const missing=[...new Map(rows.filter(r=>!matchedCodes.has(r.code)).map(r=>[r.code,r])).values()];
    comparison.innerHTML='<h3>보유 리포트 DB 최고목표주가</h3><p>전체 리포트 검색 DB 기준입니다. 병합이 끝난 이번 주 자료도 포함되며 시장 전체 최고가는 아닙니다.</p>'+matches.map(r=>{
      const high=Number(r['최고목표주가']), code=r['종목코드'];
      const selected=rows.filter(x=>x.code===code);
      const comparisons=selected.map(x=>{
        let status='비교 불가';
        if(Number.isFinite(high)&&high>0&&r['최고가날짜']<=x.date){
          const difference=x.price-high;
          status=(difference>0?'DB 최고가 초과':difference===0?'DB 최고가 동일':'DB 최고가 미만')+' · '+(difference>0?'+':'')+difference.toLocaleString('ko-KR')+'원 ('+(difference>0?'+':'')+(difference/high*100).toFixed(2)+'%)';
        }
        return `<li>${escape(x.date)} · ${escape(x.broker)} · ${x.price.toLocaleString('ko-KR')}원 → <b>${escape(status)}</b></li>`;
      }).join('');
      return `<article data-history-code="${escape(code)}"><strong>${escape(r['종목명'])} (${escape(code)})</strong><p>최고목표주가 <b>${priceLabel(r['최고목표주가'])}</b> · ${escape(r['최고가날짜'])} · ${escape(r['기관(최고가기준)'])}</p><p>최근목표주가 ${priceLabel(r['최근목표주가'])} · ${escape(r['최근날짜'])} · 언급 ${escape(r['언급횟수'])}건</p>${comparisons?'<ul>'+comparisons+'</ul>':'<p>선택한 주에 일치하는 상향·하향 리포트가 없어요.</p>'}</article>`;
    }).join('')+missing.map(r=>`<p>${escape(r.name)} (${escape(r.code)}): 보유 DB 비교자료 없음</p>`).join('')+(!matches.length&&!missing.length?'<p>보유 DB 검색 결과가 없어요.</p>':'');
  }
  fetch('report_data.json?v='+Date.now(),{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json()}).then(value=>{
    if(!Array.isArray(value.summary))throw Error('Invalid report summary');
    history=value.summary;historyState='ready';if(data)render();
  }).catch(()=>{historyState='error';if(data)render();});
  function render(){
    const dates=Object.keys(data.days).filter(d=>weekStart(d)===weekSelect.value).sort().reverse();
    const allRows=dates.flatMap(d=>data.days[d].reports).sort((a,b)=>b.date.localeCompare(a.date)||a.name.localeCompare(b.name));
    const query=normalize(el('dailyReportSearch').value);
    const rows=allRows.filter(r=>[r.name,r.code,r.broker,r.title,r.summary].some(v=>normalize(v).includes(query)));
    renderComparison(query,rows);
    el('dailyReportCounts').textContent=`주간 누적 ${weekSelect.value} ~ ${weekEnd(weekSelect.value)} · 상향 ${allRows.filter(r=>r.status==='목표주가 상향').length}건 · 하향 ${allRows.filter(r=>r.status==='목표주가 하향').length}건 · 중복 제외 ${new Set(allRows.map(r=>r.code)).size}종목 · 확인 보류 ${dates.reduce((n,d)=>n+(data.days[d].held_reports||[]).length,0)}건 · 검색 결과 ${rows.length}건`;
    el('dailyReportResults').innerHTML=[['up','목표주가 상향'],['down','목표주가 하향']].map(([cls,status])=>{
      const list=rows.filter(r=>r.status===status);
      return `<section class="${cls}" aria-label="${status}"><h3>${status} · ${list.length}건</h3>${list.map(r=>`<article data-report-date="${escape(r.date)}"><strong>${Number(r.date.slice(5,7))}월 ${Number(r.date.slice(8))}일 · ${escape(r.name)} (${escape(r.code)})</strong><p>${escape(r.broker)} · 목표주가 <b>${priceLabel(r.price)}</b></p><p>${escape(r.title)}</p><details><summary>리포트 요약 펼쳐보기</summary><p>${escape(r.summary)}</p></details></article>`).join('')||'<p>선택한 주에 해당 조건의 리포트가 없어요.</p>'}</section>`;
    }).join('');
  }
  fetch('daily-reports/latest.json?v='+Date.now(),{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json()}).then(value=>{
    data=value;
    const weeks=[...new Set(Object.keys(data.days).map(weekStart))].sort().reverse();
    weekSelect.innerHTML=weeks.map(w=>`<option value="${w}">${w} ~ ${weekEnd(w)}</option>`).join('');
    weekSelect.addEventListener('change',render);
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    el('dailyReportMeta').textContent=`주간 누적 · 최근 확인 ${data.latest_date} · 수집 ${data.collected_at.replace('T',' ').slice(0,19)} KST${data.latest_date!==today?' · 오늘 자료 미확인':''}`;
    el('dailyReportSearch').addEventListener('input',render);
    render();
  }).catch(()=>{el('dailyReportMeta').textContent='당일 리포트 자료를 불러오지 못했어요. 새로고침 후 다시 확인해 주세요.';});
})();
