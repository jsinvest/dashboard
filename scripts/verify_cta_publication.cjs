const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert');
const {chromium}=require(path.join(require('os').homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const root=path.resolve(__dirname,'..'), mode=process.argv[2], output=path.resolve(process.argv[3]);
const expected=JSON.parse(fs.readFileSync(path.join(root,'cta-trend/status.json'),'utf8'));
fs.mkdirSync(output,{recursive:true});
(async()=>{
 let server,browser;
 try {
  let base=mode;
  if(mode==='local') {
   server=http.createServer((req,res)=>{
    let file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://local').pathname));
    if(fs.existsSync(file)&&fs.statSync(file).isDirectory())file=path.join(file,'index.html');
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
    res.writeHead(200,{'Content-Type':({'.js':'application/javascript','.json':'application/json','.html':'text/html; charset=utf-8','.txt':'text/plain'})[path.extname(file)]||'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
   });
   await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}/`;
  }
  browser=await chromium.launch({headless:true,channel:'chrome'});
  const results=[];
  for(const width of [1280,390]) {
   const context=await browser.newContext({viewport:{width,height:920}}),page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   if(mode==='local') {
    await context.route('**/publication-status/build.txt',r=>r.fulfill({body:'5e73004fe6413b5377b74f7658a1f9b4d5750325'}));
    await context.route('https://api.github.com/**',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({workflow_runs:new URL(r.request().url()).searchParams.has('head_sha')?[]:[{head_sha:'5e73004fe6413b5377b74f7658a1f9b4d5750325',conclusion:'success',path:'.github/workflows/update-report-dashboard.yml',updated_at:'2099-01-01T00:00:00Z'},{head_sha:'5e73004fe6413b5377b74f7658a1f9b4d5750325',conclusion:'success',path:'dynamic/pages/pages-build-deployment',updated_at:'2026-12-01T00:07:28Z',html_url:'https://github.com/jsinvest/dashboard/actions/runs/46542115371'}]})}));
   }
   await page.goto(base+'?cta_publication_qa='+Date.now()+'#cta-trend/kospi',{waitUntil:'domcontentloaded',timeout:45000});
   await page.waitForFunction(()=>document.querySelector('#publication-status')?.dataset.revision,{timeout:30000});
   const info=await page.locator('#publication-status').innerText();
   assert(info.includes('KST'));assert(!info.includes('확인 불가'));
   if(process.argv[4])assert.equal(await page.locator('#publication-status').getAttribute('data-revision'),process.argv[4]);
   const coverage=await page.evaluate(()=>[...document.querySelectorAll('[data-tab-panel]')].every(p=>p.querySelector('[data-publication-panel]')));
   assert(coverage,JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('[data-tab-panel]')].filter(p=>!p.querySelector('[data-publication-panel]')).map(p=>({tag:p.tagName,key:p.dataset.tabPanel,html:p.outerHTML.slice(0,160)})))));
   await page.waitForFunction(()=>document.querySelector('[data-publication-panel="cta-trend"]')?.textContent.includes('2026-11-27'));
   const panel=page.locator('[data-tab-panel="cta-trend"]');await panel.waitFor({state:'visible'});
   await page.screenshot({path:path.join(output,`dashboard-${width}.png`)});
   for(const market of ['kospi','nasdaq']) {
    await page.goto(base+'cta-trend/?qa='+Date.now()+'#'+market,{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForFunction(()=>document.querySelector('#publication-status')?.dataset.revision,{timeout:30000});
    assert((await page.locator('#date').innerText()).includes(expected.markets[market].last_session));
    assert.equal(Number(await page.locator('#score').innerText()),expected.markets[market].score);
    assert(await page.locator('#stale').isHidden());
    assert.equal(await page.locator('#chart line#cursor').count(),1);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    await page.screenshot({path:path.join(output,`${market}-${width}.png`)});
   }
   assert.deepEqual(errors,[]);
   results.push({width,all_menu_headers:true,upload_text:info,both_markets:true,week:expected.week_ending,errors});
   if(mode==='local') {
    await page.evaluate(()=>localStorage.clear());
    await context.unroute('https://api.github.com/**');
    await context.route('https://api.github.com/**',r=>r.fulfill({contentType:'application/json',body:JSON.stringify({workflow_runs:[{head_sha:'5e73004fe6413b5377b74f7658a1f9b4d5750325',conclusion:'success',path:'.github/workflows/update-report-dashboard.yml',updated_at:'2099-01-01T00:00:00Z'},{head_sha:'5e73004fe6413b5377b74f7658a1f9b4d5750325',conclusion:'failure',path:'dynamic/pages/pages-build-deployment',updated_at:'2099-01-01T00:00:00Z'}]})}));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#publication-status')?.textContent.includes('확인 불가'));
    await page.evaluate(()=>localStorage.clear());
    await context.unroute('https://api.github.com/**');
    await context.route('https://api.github.com/**',r=>r.fulfill({status:429,body:'unavailable'}));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#publication-status')?.textContent.includes('확인 불가'));
    assert(!(await page.locator('#publication-status').innerText()).includes('2026-12-01'));
   }
   await context.close();
  }
  const result={status:'PASS',mode,checked_at:new Date().toISOString(),results};
  fs.writeFileSync(path.join(output,'validation.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 } finally {if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
