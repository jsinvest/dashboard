'use strict';
(()=>{
  const views=['program','investor'];let request=0,expectedOrigin='';
  const frames=new Map(views.map(view=>[view,{frame:document.getElementById('integrated-'+view+'-frame'),status:document.getElementById('integrated-'+view+'-status'),link:document.getElementById('integrated-'+view+'-open'),ready:false,timer:null}]));
  const retry=document.getElementById('integrated-flow-retry'),note=document.getElementById('integrated-flow-status');
  if(!retry||!note)return;
  window.loadIntegratedFlow=async(options={})=>{
    const current=++request;retry.disabled=true;note.textContent='두 수급 화면의 연결 정보를 확인하고 있습니다.';
    try{
      const config=await window.LiveMonitorConnection.get(options.force===true);if(current!==request)return;
      expectedOrigin=new URL(config.url).origin;
      for(const [view,item] of frames){
        const target=new URL('/'+view+'/',config.url);target.searchParams.set('embed','integrated');target.searchParams.set('parent_origin',location.origin);
        const key=target.href;
        if(item.frame.dataset.target!==key||options.force){
          clearTimeout(item.timer);item.ready=false;item.status.textContent='원본 화면 연결 중…';item.frame.dataset.target=key;
          if(options.force)target.searchParams.set('checked',String(Date.now()));item.frame.src=target.href;
          item.timer=setTimeout(()=>{if(current===request&&!item.ready)item.status.textContent='화면 응답을 확인하지 못했습니다. 연결을 다시 확인해 주세요.';},15000);
        }
        item.frame.hidden=false;item.link.href=new URL('/'+view+'/',config.url).href;item.link.hidden=false;
      }
      note.textContent='각 화면의 자료 기준일·시각을 확인하세요. 프로그램과 투자자별 수급은 집계 범위를 구분해 표시합니다.';
    }catch{
      if(current!==request)return;expectedOrigin='';
      for(const item of frames.values()){clearTimeout(item.timer);item.ready=false;item.frame.hidden=true;item.frame.src='about:blank';delete item.frame.dataset.target;item.link.hidden=true;item.link.removeAttribute('href');item.status.textContent='공유 연결 확인 필요';}
      note.textContent='공유 연결 정보를 확인하지 못했습니다. 연결 다시 확인을 눌러 주세요.';
    }finally{if(current===request)retry.disabled=false;}
  };
  window.addEventListener('message',event=>{
    if(!expectedOrigin||event.origin!==expectedOrigin||!event.data||event.data.type!=='jsinvest-flow-size')return;
    const item=frames.get(event.data.view),height=Number(event.data.height);
    if(!item||event.source!==item.frame.contentWindow||!Number.isFinite(height)||height<100||height>12000)return;
    item.frame.style.height=Math.ceil(Math.max(280,height))+'px';item.ready=true;clearTimeout(item.timer);item.status.textContent='화면 연결됨 · 자료 시각은 아래 원본 표시 기준';
  });
  retry.onclick=()=>window.loadIntegratedFlow({force:true});
  const openRoute=()=>{if(location.hash==='#flow-integrated'&&typeof showDashboardTab==='function')showDashboardTab('flow-integrated');};
  window.addEventListener('hashchange',openRoute);openRoute();
})();
