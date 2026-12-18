const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const assert=require('node:assert/strict');

(async()=>{
  const root=process.cwd();
  const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const match=source.match(/const DAILY_SECTOR_STOCKS_(\d{8}) = (\{[\s\S]*?\n\});/);
  const sectors=JSON.parse(match[2]);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'leader-mapping/news_latest.json'),'utf8'));
  let server;
  const local=!process.argv[2];
  let base=process.argv[2];
  if(local){
    server=http.createServer((req,res)=>{
      const url=new URL(req.url,'http://localhost');
      const p=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
      if(!p.startsWith(root+path.sep)){res.writeHead(403);return res.end();}
      try{
        res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json'})[path.extname(p)]||'application/octet-stream');
        res.end(fs.readFileSync(p));
      }catch{res.writeHead(404);res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base=`http://127.0.0.1:${server.address().port}/`;
  }
  const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const results=[];
  try{
    for(const width of [1600,390]){
      const page=await browser.newPage({viewport:{width,height:1050}});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(base+(base.includes('?')?'&':'?')+'newsqa='+Date.now(),{waitUntil:'domcontentloaded'});
      if(await page.locator('#dashboardLock').isVisible()){
        assert(process.env.JS_DASHBOARD_QA_PASSWORD,'QA password required; do not bypass lock');
        await page.locator('#dashboardPassword').fill(process.env.JS_DASHBOARD_QA_PASSWORD);
        await page.locator('#dashboardUnlockButton').click();
        await page.locator('#dashboardLock').waitFor({state:'hidden'});
      }
      await page.locator('.tab-btn[data-tab="leaders"]').click();
      await page.locator('#legacyLeaders > summary').click();
      await page.waitForFunction(()=>!!window.LeaderSectorNews);
      const seen=[];
      for(const [key,sector] of Object.entries(sectors)){
        const market=sector.stocks[0].market;
        await page.evaluate(({key,market})=>{setDailyLeaderView('all');selectDailySector(key,market);},{key,market});
        const box=page.locator('#dailySectorDetail .leader-sector-news');
        await box.waitFor();
        await page.waitForFunction(()=>!document.querySelector('#dailySectorDetail .leader-sector-news').textContent.includes('관련 뉴스 확인 중'));
        const text=await box.innerText();
        assert(!text.includes('뉴스 검증이 완료되지 않았습니다'),text);
        const expected=manifest.sectors.find(e=>e.market===market&&e.sector===sector.name);
        const links=await box.locator('a').evaluateAll(nodes=>nodes.map(n=>({url:n.href,rel:n.rel,target:n.target})));
        assert.equal(links.length,expected.articles.length);
        expected.articles.forEach((a,i)=>{assert.equal(links[i].url,a.url);assert(links[i].rel.includes('noopener'));assert(text.includes(a.title));assert(text.includes(a.publisher));assert(text.includes(a.published_at.slice(0,10)));});
        if(expected.status==='NOT_VERIFIED')assert(text.includes('관련 재료 확인 불가'));
        const overflow=await box.evaluate(n=>n.scrollWidth>n.clientWidth+2);
        assert(!overflow,'News overflow');
        seen.push({market,sector:sector.name,articles:links.length,status:expected.status});
        if(key==='kqCenter'){
          await box.scrollIntoViewIfNeeded();
          fs.mkdirSync('.codex_spreadsheet_tmp',{recursive:true});
          await page.screenshot({path:`.codex_spreadsheet_tmp/leader_news_${local?'local':'live'}_${width}.png`});
        }
      }
      assert.equal(errors.length,0,errors.join('\n'));
      results.push({width,pass:true,sectors:seen});await page.close();
    }
    if(local){
      for(const failure of ['trade_date','source_sha256','targets','unsafe_url','future_article']){
        const page=await browser.newPage();const bad=structuredClone(manifest);
        if(failure==='trade_date')bad.trade_date='2000-01-01';
        if(failure==='source_sha256')bad.source_sha256='0'.repeat(64);
        if(failure==='targets')bad.sectors[0].targets=['다른 종목'];
        const articleSector=bad.sectors.find(s=>s.articles.length);
        const article=articleSector?.articles[0];
        assert(article,'Fault injection requires at least one reviewed article');
        if(failure==='unsafe_url')article.url='javascript:alert(1)';
        if(failure==='future_article')article.published_at='2099-01-01T10:00:00+09:00';
        await page.route('**/leader-mapping/news_latest.json?*',route=>route.fulfill({json:bad}));
        await page.goto(base,{waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>!!window.LeaderSectorNews);
        const context=['unsafe_url','future_article'].includes(failure)?articleSector:bad.sectors[0];
        const key=Object.keys(sectors).find(k=>sectors[k].name===context.sector&&sectors[k].stocks[0].market===context.market);
        await page.evaluate(({key,market})=>selectDailySector(key,market),{key,market:context.market});
        await page.waitForFunction(()=>document.querySelector('.leader-sector-news')?.textContent.includes('뉴스 검증이 완료되지 않았습니다'));
        assert.equal(await page.locator('.leader-sector-news a').count(),0);
        results.push({failure,rejected:true});await page.close();
      }
    }
    fs.mkdirSync('.codex_spreadsheet_tmp',{recursive:true});
    fs.writeFileSync(`.codex_spreadsheet_tmp/news_${local?'local':'live'}_qa.json`,JSON.stringify(results,null,2));
    console.log(JSON.stringify({pass:true,viewports:2,sectors:Object.keys(sectors).length,faultChecks:local?5:0}));
  }finally{await browser.close();if(server)await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
