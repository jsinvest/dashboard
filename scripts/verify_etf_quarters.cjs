const {chromium}=require('playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const data=JSON.parse(fs.readFileSync('etf-weights/quarters.json','utf8'));
const base=process.argv[2];
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    for(const width of [1366,390]){
      const page=await browser.newPage({viewport:{width,height:880}});
      page.setDefaultTimeout(18000);
      const errors=[];
      page.on('pageerror',err=>{if(/etf-weights/.test(err.stack))errors.push(err.message)});
      await page.goto(base+'?verify='+Date.now()+'#etf-weights/leaders',{waitUntil:'domcontentloaded'});
      const lock=page.locator('#dashboardLock');
      if(await lock.isVisible()){
        assert(process.env.JS_DASHBOARD_QA_PASSWORD,'QA credential required');
        await page.locator('#dashboardPassword').fill(process.env.JS_DASHBOARD_QA_PASSWORD);
        await page.locator('#dashboardUnlockButton').click();
        await lock.waitFor({state:'hidden'});
      }
      await page.waitForSelector('#ewLeaders[data-state=ready]');
      const panel=page.locator('#ewLeaders');
      for(const q of data.quarters){
        await page.locator('#eqQuarter').selectOption(q.id);
        assert((await panel.innerText()).includes(q.as_of));
        assert.equal(await panel.locator('.eq-item').count(),q.rows.length);
        const names=await panel.locator('.eq-name b').allTextContents();
        assert.deepEqual(names,q.rows.map(r=>r.sector));
        assert.deepEqual(await panel.locator('.eq-count b').allTextContents(),q.rows.map(r=>r.count+'일'));
        if(q.rows.length){
          await panel.locator('.eq-item summary').first().click();
          assert.equal(await panel.locator('.eq-history').first().locator('span').count(),q.rows[0].count);
        }
        assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1));
        console.log(width,q.id,q.as_of,names.length,names[0]);
      }
      for (const view of ['increase','decrease','portfolio','leaders']){
        await page.locator('[data-ew-tab="'+view+'"]').click();
        assert.equal(await panel.isVisible(),view==='leaders');
        if(view==='portfolio')assert(await page.locator('#ewPortfolioRows tr').count()>0);
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
