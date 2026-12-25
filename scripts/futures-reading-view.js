/* Only the futures menu is replaced; original dated material remains folded and accessible. */
(function(root){
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const validFile=f=>typeof f==='string'&&/^futures_reading_[A-Za-z0-9_.-]+\.html$/.test(f);
  async function mount(data,legacy){
    const panel=document.querySelector('[data-tab-panel="supply"]');if(!panel)return;
    let manifest,content,error;
    try{
      const response=await fetch('supply-zone/reading_view_latest.json?v='+Date.now(),{cache:'no-store'});
      if(!response.ok)throw Error('새 분석 표지 미생성');manifest=await response.json();
      if(manifest.schema!=='futures-reading-manifest-v1'||manifest.as_of!==data.as_of||manifest.contract!==data.futures_contract||manifest.code!==data.contract_code||manifest.source_generated_at!==data.generated_at||!validFile(manifest.html?.file)||!/^[a-f0-9]{64}$/.test(manifest.html?.sha256))throw Error('분석 표지의 날짜·월물·생성 기준 불일치');
      const r=await fetch('supply-zone/'+manifest.html.file+'?v='+manifest.html.sha256,{cache:'no-store'});if(!r.ok)throw Error('분석 표지 파일 없음');const bytes=await r.arrayBuffer();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(digest!==manifest.html.sha256)throw Error('분석 표지 해시 불일치');
      content=new TextDecoder().decode(bytes);
    }catch(e){error=e.message}
    panel.innerHTML=`<div class="futures-reading-host">${content?`<iframe id="futuresReadingFrame" title="선물옵션 방향 판단과 주요 가격 구조" style="display:block;width:100%;height:1200px;border:0" referrerpolicy="same-origin"></iframe>`:`<section class="chart-card" style="padding:20px"><h2>방향 판단 · 판단 보류</h2><p>${esc(error)}. 이전 방향과 가격선을 현재 판단으로 이어 쓰지 않습니다.</p></section>`}<details class="chart-card" id="futuresLegacyFold" style="margin-top:12px"><summary style="padding:16px;cursor:pointer;font-weight:bold">기존 분석 원문 · 차트 · 원자료</summary><div id="futuresLegacyBody"></div></details></div>`;
    const frame=document.getElementById('futuresReadingFrame');
    if(frame){
      const handler=event=>{if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.type!=='futures-reading-height')return;const h=Number(event.data.height);if(Number.isFinite(h)&&h>=200&&h<=100000)frame.style.height=Math.ceil(h+8)+'px'};
      root.addEventListener('message',handler);frame.srcdoc=content;
      new MutationObserver(()=>frame.contentWindow?.postMessage({type:'futures-reading-resize'},location.origin)).observe(panel,{attributes:true,attributeFilter:['class']});
    }
    const fold=document.getElementById('futuresLegacyFold');let loaded=false;
    fold.addEventListener('toggle',async()=>{if(!fold.open||loaded)return;loaded=true;try{await legacy(data,document.getElementById('futuresLegacyBody'));document.querySelectorAll('#futuresLegacyBody details').forEach(x=>x.open=false)}catch(e){document.getElementById('futuresLegacyBody').textContent='기존 원문 확인 불가: '+e.message}});
    panel.dataset.readingView=content?'ready':'withheld';
  }
  function route(){if(location.hash==='#supply'&&typeof root.showDashboardTab==='function')root.showDashboardTab('supply')}
  root.addEventListener('hashchange',route);root.addEventListener('DOMContentLoaded',route);
  root.FuturesReadingView={mount};
})(window);
