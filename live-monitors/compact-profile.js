// Presentation only: reuse the existing read-only monitor scripts and data.
(()=>{
  const params=new URLSearchParams(location.search),view=location.pathname.split('/')[1];
  if(params.get('embed')!=='integrated'||!['program','investor'].includes(view))return;
  document.documentElement.dataset.flowIntegrated=view;
  const root=document.getElementById('viewerContent');if(!root)return;
  if(view==='investor')for(const id of ['chart','slopeChart']){
    const chart=document.getElementById(id);if(!chart)continue;
    chart.closest('section')?.classList.add('integrated-chart-panel');
    const viewport=document.createElement('div');viewport.className='integrated-plot-viewport';viewport.tabIndex=0;viewport.setAttribute('aria-label','투자자별 수급 차트 가로 이동');chart.before(viewport);viewport.append(chart);
    const hint=document.createElement('p');hint.className='integrated-scroll-hint';hint.textContent='차트는 좌우로 밀어 확인할 수 있습니다.';viewport.after(hint);
  }
  const meta=document.createElement('div');meta.id='integratedSource';meta.className='integrated-source';meta.setAttribute('role','status');meta.textContent='자료 기준 시각 확인 중…';root.prepend(meta);
  let target='';try{
    const url=new URL(params.get('parent_origin')||'https://jsinvest.github.io');
    if(url.origin==='https://jsinvest.github.io'||(url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))target=url.origin;
  }catch{}
  let scheduled=false,lastHeight=0;
  const content=id=>document.getElementById(id)?.textContent.trim()||'';
  const refresh=()=>{
    scheduled=false;
    const programNotice=content('notice').replace('실행 버튼을 누르면 자동조회를 시작합니다.','저장된 수급을 표시합니다.');
    const parts=view==='program'?[content('runTitle'),content('currentTime'),content('historyScope'),programNotice]:[content('times'),content('coverage'),content('source')];
    const text=[...new Set(parts.filter(Boolean))].join(' · ')||'자료 기준 시각 확인 중…';
    if(meta.textContent!==text)meta.textContent=text;
    if(view==='program'&&document.getElementById('flowChart')?.classList.contains('flow-expanded'))return;
    const height=Math.ceil(Math.max(root.offsetHeight,root.getBoundingClientRect().height)+12);
    if(target&&window.parent!==window&&Math.abs(height-lastHeight)>1){lastHeight=height;window.parent.postMessage({type:'jsinvest-flow-size',view,height},target);}
  };
  // Offscreen cross-origin frames may suspend animation frames before sizing.
  const schedule=()=>{if(!scheduled){scheduled=true;setTimeout(refresh,40);}};
  new MutationObserver(schedule).observe(root,{subtree:true,childList:true,characterData:true});
  new ResizeObserver(schedule).observe(root);
  window.addEventListener('resize',schedule);refresh();
})();
