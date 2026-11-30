/* Supplementary source charts, kept under the existing folded source section. */
(()=>{
  async function load(){
    const parent=document.getElementById('marketSourceDetails');if(!parent)return;
    const block=document.createElement('details');block.className='chart-card';block.id='usContextDetails';
    block.style.cssText='margin-top:14px;padding:14px;line-height:1.7';
    const title=document.createElement('summary');title.textContent='미국·니케이225 보조 차트 · 월·주·일·10분';block.append(title);parent.append(block);
    try{
      const response=await fetch('market-analysis/us_context_public.json?v='+Date.now(),{cache:'no-store'});
      if(!response.ok)throw Error('HTTP '+response.status);
      const d=await response.json();
      const complete=d.status==='OK'&&d.can_use_for_context===true;
      const partial=d.status==='PARTIAL'&&d.can_use_for_context===false&&d.partial_supplement_validated===true;
      if((!complete&&!partial)||!Array.isArray(d.indices)||d.indices.length!==4)throw Error('자료 검증 미완료');
      if(partial&&d.indices.some(item=>!['monthly','weekly','daily'].every(key=>item.timeframes?.[key]?.can_use===true)
        ||(item.key!=='NIKKEI225'&&(!item.recent_intraday?.can_use||item.recent_intraday?.analysis_scope!=='INDEPENDENT_RECENT_REFERENCE_ONLY'
        ||item.recent_intraday?.analysis_window?.active_window_gaps?.length!==0||item.timeframes?.intraday_10m?.can_use!==false))))throw Error('독립 참고 구간 검증 미완료');
      const p=text=>{const e=document.createElement('p');e.textContent=text;block.append(e);};
      p(`한국 기준 ${d.trade_date} · 미국 완료장 ${d.source_session_date} · Yahoo 지연 보조 원천 · 거래소 공식 가격 독립 검증과 구분`);
      if(partial)p('일부 원천 누락 미해결 · 전체 통합 판단 사용 제외. 월·주·일과 별도로 검증한 최근 완전 구간만 참고 표시해요. 과거 정상값과 현재 값을 섞거나 빈 봉을 채우지 않았어요.');
      p(`니케이 10분 계산 구간: ${d.nikkei_window.start.slice(0,10)} ~ ${d.nikkei_window.end.slice(0,10)} · ${d.nikkei_window.complete_sessions}개 완료 세션 · ${d.nikkei_window.bars_10m}봉. 과거 누락일과 이전 구간은 지표 계산에서 제외하고 이 구간에서 새로 계산했어요.`);
      for(const gap of d.retained_source_gaps||[]){const times=gap.missing_timestamps||[];p(`보존된 원천 누락: ${gap.key||'니케이'} ${gap.date||''} · ${gap.missing_5m_count||times.length}개 5분봉 · ${times[0]||''} ~ ${times.at(-1)||''} · 실제 값 복원·보간 없음`);}
      if(partial&&d.source_version_conflicts?.length)p('과거에 보존한 같은 날의 완전 원천도 현재 값과 일부 달라요. 공급 버전 충돌의 정본과 정정 원인은 확인되지 않아 원천 대체에 사용하지 않았어요. 비교 내역은 증거 ZIP에 보존했어요.');
      p('아래 방향 표시는 스크립트의 완료봉 원신호예요. 현재 진행 중 월·주봉은 판단에서 제외하며 AI 최종 뷰·현금비중·주문에 자동 반영하지 않아요.');
      const notice=document.createElement('p');notice.id='usContextUpdateNotice';notice.style.cssText='font-size:12px;color:var(--text-dim);line-height:1.6';
      notice.textContent=`별도 보조자료 갱신: 한국 ${d.trade_date} / 미국 ${d.source_session_date}. ${partial?'전체 통합 판단은 제외하며 월·주·일과 최근 완전 구간만 참고 표시해요. 과거 원천 누락은 미해결이에요.':'니케이 10분은 '+d.nikkei_window.start.slice(0,10)+' 이후 완전 구간만 사용해요.'} 아래 원본 자료의 미국·니케이 보조 차트에서 확인할 수 있어요.`;
      document.getElementById('marketAIMeta')?.after(notice);
      for(const item of d.indices){
        const card=document.createElement('details');card.style.cssText='margin:14px 0;border-top:1px solid var(--border);padding-top:10px';
        const summary=document.createElement('summary');summary.textContent=`${item.name} · ${item.source_session_date} 완료장`;
        const states=document.createElement('p');states.textContent=[['monthly','월'],['weekly','주'],['daily','일'],['intraday_10m','전체 10분']].map(([key,label])=>`${label}: ${item.timeframes[key].can_use===false?'원천 누락으로 판단 제외':item.timeframes[key].state}`).join(' / ');
        const recent=item.recent_intraday;
        const img=document.createElement('img');
        if(!/^us-context\/[A-Z0-9_]+_mtf\.png$/.test(item.chart))throw Error('차트 경로 오류');
        img.src='market-analysis/'+item.chart+'?v='+encodeURIComponent(d.generated_at);img.alt=item.name+' 월·주·일·10분 원천 차트';img.loading='lazy';img.style.cssText='width:100%;height:auto';
        card.append(summary,states);
        if(recent){const w=recent.analysis_window;const scope=document.createElement('p');scope.textContent=`최근 완전 구간 10분 참고: ${w.start} ~ ${w.end} · ${w.complete_sessions}개 완료 세션 · ${w.bars_10m}봉 · ${recent.state}. 이 구간에서 지표를 새로 계산했으며 이전 누락을 복구한 것은 아니에요.`;card.append(scope);}
        card.append(img);block.append(card);
      }
      const link=document.createElement('a');link.className='quick-btn';link.href='market-analysis/'+d.evidence_zip.file;link.download=d.evidence_zip.file;link.textContent='원본·계산값·검증·원천 누락 기록 ZIP';block.append(link);
      block.dataset.status=partial?'PARTIAL':'OK';window.usContextReady=true;window.usContextCanUseForContext=complete;
    }catch(error){const message=document.createElement('p');message.textContent='미국·니케이 보조 자료 확인 불가: '+error.message;block.append(message);block.dataset.status='UNAVAILABLE';}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',load);else load();
})();
