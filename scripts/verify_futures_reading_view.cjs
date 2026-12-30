/* Actual menu and direct document QA. No publication or message sending. */
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert/strict');
const selectDashboardTab=require('./select_dashboard_tab.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const args=Object.fromEntries(process.argv.slice(2).map(x=>{const i=x.indexOf('=');return i<0?[x.replace(/^--/,''),true]:[x.slice(0,i).replace(/^--/,''),x.slice(i+1)]}));
const repo=path.resolve(args.root||process.cwd()),out=path.resolve(args.output||'reading-view-qa');fs.mkdirSync(out,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(repo,'supply-zone/reading_view_latest.json'),'utf8'));
let server,browser;
(async()=>{
 let base=args.base;
 if(!base){server=http.createServer((req,res)=>{try{const url=new URL(req.url,'http://localhost'),file=path.resolve(repo,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(repo+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end('Not found')}const ext=path.extname(file);res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png'})[ext]||'application/octet-stream');res.setHeader('Cache-Control','no-store');fs.createReadStream(file).pipe(res)}catch(e){res.writeHead(500);res.end('Read failure')}});await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}/`}
 if(!base.endsWith('/'))base+='/';browser=await chromium.launch({channel:'chrome',headless:true});const results=[];
 for(const [name,width,height] of [['desktop',1440,1080],['narrow',560,950],['mobile',390,844]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'?reading_verify='+Date.now()+'#supply',{waitUntil:'domcontentloaded',timeout:60000});
  const lock=page.locator('#dashboardPassword');if(await lock.count()&&await lock.isVisible()){
   const credential=process.env.JS_DASHBOARD_QA_PASSWORD;if(!credential)throw Error('Existing dashboard QA credential is required; lock is not bypassed');await lock.fill(credential);await page.locator('#dashboardUnlockButton').click();
  }
  await selectDashboardTab(page,'supply');const iframe=page.locator('#futuresReadingFrame');await iframe.waitFor({state:'visible',timeout:45000});const frame=page.frameLocator('#futuresReadingFrame');await frame.locator('#direction').waitFor();
  const data=await frame.locator('body').evaluate(()=>window.FuturesReadingData);assert.equal(data.as_of,manifest.as_of);assert.equal(data.contract,manifest.contract);assert.equal(data.code,manifest.code);
  assert((await frame.locator('#direction').innerText()).includes(data.direction.label));assert.equal(await frame.locator('details[open]').count(),0);assert.equal(await page.locator('#futuresLegacyFold').getAttribute('open'),null);
  assert(await frame.locator('[data-window-panel="60"]').isVisible());
  const allFolded=await frame.locator('#price').evaluate(p=>{const all=[...p.parentElement.children];return all.slice(all.indexOf(p)+1).every(x=>x.tagName==='DETAILS')});assert(allFolded,'All content after chart must start folded');
  await page.waitForFunction(()=>{const f=document.getElementById('futuresReadingFrame'),r=f?.contentDocument?.getElementById('reading');return r&&Math.abs(parseFloat(f.style.height)-r.getBoundingClientRect().height-8)<3});
  const collapsed=await iframe.evaluate(f=>parseFloat(f.style.height));
  await page.locator('[data-tab-panel="supply"]').evaluate(e=>e.scrollIntoView({block:'start'}));
  const capture=args.live?(name==='desktop'?'weekly-live.png':name==='mobile'?'weekly-live-mobile.png':'weekly-live-narrow.png'):'local-'+name+'.png';await page.screenshot({path:path.join(out,capture)});
  for(const n of [30,60]){
   await frame.locator(`button[data-window="${n}"]`).click();const panel=frame.locator(`[data-window-panel="${n}"]`);assert(await panel.isVisible());const chart=panel.locator(width<=700?'svg.mobile':'svg.desktop');assert.equal(await chart.locator('.candle').count(),Math.min(n,data.chart.bars.length));
   const prices=await chart.locator('.level').evaluateAll(xs=>xs.map(x=>+x.dataset.price).sort((a,b)=>a-b));assert.deepEqual(prices,data.levels.map(l=>l.price).sort((a,b)=>a-b));
   const overlap=await chart.evaluate(s=>{const boxes=[...s.querySelectorAll('.callout rect')].map(x=>x.getBBox());return boxes.some((a,i)=>boxes.slice(i+1).some(b=>Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y)&&Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)))});assert(!overlap);
  }
  await frame.locator('nav a[href="#options"]').click();assert(await frame.locator('#options').getAttribute('open')!==null);assert.equal(await frame.locator('details[open]').count(),1);assert.equal(await iframe.getAttribute('src'),null,'Fragment navigation must not reload dashboard inside iframe');
  const expanded=await iframe.evaluate(f=>parseFloat(f.style.height));assert(expanded>collapsed);
  for(const [i,e] of (data.options?.expiries||[]).entries()){
   await frame.locator(`[data-expiry="${i}"]`).click();const p=frame.locator(`[data-expiry-panel="${i}"]`);assert(await p.isVisible());assert.equal(await p.locator('.oi-row').count(),e.rows.length);
   for(const r of e.rows)for(const cp of ['call','put'])if(r[cp].status==='EXCLUDED_CONFLICT')assert.equal(await p.locator(`[data-strike="${r.strike}"] .${cp} .bar`).count(),0);
  }
  if(data.options?.expiries?.length){await frame.locator('[data-expiry="compare"]').click();assert(await frame.locator('[data-expiry-panel="compare"]').isVisible())}
  await frame.locator('#options > summary').click();assert.equal(await frame.locator('details[open]').count(),0);
  await page.waitForFunction(old=>parseFloat(document.getElementById('futuresReadingFrame').style.height)<=old+2,collapsed);
  await frame.locator('nav a[href="#proof"]').click();assert.equal(await frame.locator('details[open]').count(),1);await frame.locator('#proof > summary').click();
  await page.locator('#futuresLegacyFold > summary').click();await page.locator('#futuresLegacyBody .futures-review').waitFor({state:'attached',timeout:30000});assert((await page.locator('#futuresLegacyBody').innerText()).includes(data.as_of));await page.locator('#futuresLegacyFold > summary').click();
  assert.equal(await frame.locator('body').evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await selectDashboardTab(page,'supply');assert.equal(await frame.locator('details[open]').count(),0);
  assert.equal(errors.length,0,JSON.stringify(errors));results.push({name,width,as_of:data.as_of,contract:data.contract,priority:data.direction.priority,all_below_chart_folded:true,only_target_shortcut_opens:true,reclose_resizes_iframe:true,windows:[30,60],oi_conflicts_excluded:true,legacy_preserved:true,no_document_overflow:true,errors});await context.close();
 }
 const directContext=await browser.newContext({viewport:{width:390,height:844}}),direct=await directContext.newPage();await direct.goto(base+'supply-zone/'+manifest.html.file+'?reading_verify='+Date.now(),{waitUntil:'load'});assert.equal(await direct.locator('details[open]').count(),0);assert((await direct.locator('#direction').innerText()).length>0);await directContext.close();
 const report={status:'VERIFIED',mode:args.live?'PUBLIC_LIVE':'LOCAL',base,manifest,results,direct_document:true};fs.writeFileSync(path.join(out,args.live?'public-verification.json':'local-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,mode:report.mode,views:results.length,direct_document:true}));
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r))});
