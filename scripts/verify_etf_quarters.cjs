const {chromium}=require('playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const data=JSON.parse(fs.readFileSync('etf-weights/quarters.json','utf8'));
const base=process.argv[2];
const extra=data.periodData;
assert(extra && extra.as_of===data.as_of && extra.csv===data.csv_sha256);
const output=process.argv[3];
if(output)fs.mkdirSync(output,{recursive:true});

function constituents(period, sector){
  const w=extra.periods[period.id], codes=new Set();
  for(const [day,name,c] of extra.selected){
    if(day<w.start||day>w.end||(sector&&sector!==name))continue;
    for(const code of Object.keys(extra.weights[day+'/'+c]||{}))codes.add(code);
  }
  return [...codes].sort();
}

async function verifyPeriods(page,panel,width){
  const el=s=>panel.locator(s);
  const click=async s=>el(s).first().click();
  const fit=async()=>assert(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth+1));
  const capture=async tag=>{
    if(!output)return;
    await panel.evaluate(e=>e.scrollIntoView({block:'start'}));
    await page.screenshot({path:output+'/'+width+'-'+tag+'.png'});
  };
  const codes=async rows=>(await rows.evaluateAll(ls=>ls.map(x=>x.dataset.stock))).sort();
  const select=async (period,type)=>{
    await click('[data-period="'+type+'"]');
    await el(type==='month'?'#eqMonth':'#eqQuarter').selectOption(period.id);
    assert.deepEqual(await el('.eq-name b').allTextContents(),period.rows.map(x=>x.sector));
    assert.deepEqual(await el('.eq-rank').allTextContents(),period.rows.map(x=>String(x.rank)));
    assert.deepEqual(await el('.eq-count b').allTextContents(),period.rows.map(x=>x.count+'일'));
    assert((await el('.ep-meta').first().innerText()).includes(period.as_of));
    await fit();
  };
  await page.waitForSelector('#ewLeaders[data-periods=ready]');
  assert.deepEqual(await el('#eqMonth option').evaluateAll(ls=>ls.map(x=>x.value)),extra.months.map(x=>x.id));
  for(const m of extra.months)await select(m,'month');
  for(const [type,p] of [['month',extra.months[0]],['quarter',data.quarters[0]]]){
    await select(p,type);
    const scope=extra.periods[p.id], expected=constituents(p);
    const card=el('.eq-item[data-sector="로봇"]');
    if(await card.count()){
      if(!await card.evaluate(e=>e.open))await card.locator(':scope > summary').click();
      await card.locator('.ep-inside[data-ready=true]').waitFor();
      const rows=card.locator('[data-stock]');
      assert.deepEqual(await codes(rows),constituents(p,'로봇'));
      console.log(width,p.id,'robot',await rows.count());
      await card.locator(':scope > summary').evaluate(e=>e.scrollIntoView({block:'start'}));
      if(output)await page.screenshot({path:output+'/'+width+'-'+type+'-robot.png'});
      if(await rows.count()){
        await rows.last().locator('summary').click();
        await rows.last().locator('.ep-evidence').waitFor();
      }
      await card.locator(':scope > summary').click();
    }
    const history=el('.ep-history').first();
    if(!await history.evaluate(x=>x.open))await history.locator('summary').click();
    const day=extra.selected.find(x=>x[0]>=scope.start&&x[0]<=scope.end)?.[0];
    if(day){
      await history.locator('.ep-day').selectOption(day);
      const hits=extra.selected.filter(x=>x[0]===day);
      const dates=history.locator('.ep-ranking .ep-day-item');
      assert.deepEqual((await dates.evaluateAll(ls=>ls.map(x=>x.dataset.name))).slice(0,hits.length),hits.map(x=>x[1]));
      for(const [i,h] of hits.entries())assert((await dates.nth(i).innerText()).includes(h[2]));
    }
    await click('[data-pane="industry"]');
    if(extra.weekly[p.id]){
      assert((await el('#epTotal').innerText()).includes(extra.weekly[p.id].fixed.total[1]+'건'));
      await el('#epDepth').selectOption('1');await fit();
    }
    await click('[data-pane="stock"]');
    assert.deepEqual(await codes(el('#epList [data-stock]')),expected);
    if(expected.includes('034020')){
      await el('#epSearch').fill('두산에너빌리티');
      const row=el('#epList [data-stock="034020"]');
      await row.waitFor();
      const items=row.locator('[data-member]');
      const groups=extra.union[p.id].filter(g=>constituents(p,g.name).includes('034020'));
      assert.deepEqual((await items.evaluateAll(ls=>ls.map(x=>x.dataset.member))).sort(),groups.map(x=>x.name).sort());
      for(const g of groups){
        const item=row.locator('[data-member="'+g.name+'"]');
        assert.equal(await item.locator('strong').textContent(),g.name+' '+(g.rank?g.rank+'위/'+p.rows.length:'숨김'));
      }
      const global=await row.locator('.ep-global').textContent();
      const nuclear=row.locator('[data-member="원전"]');
      console.log(width,p.id,global,await nuclear.allTextContents());
      if(data.as_of==='2026-12-24'&&p.id==='2026-12'){
        assert.equal(global,'전체 종목 29위/366');
        assert.equal(await nuclear.locator('strong').textContent(),'원전 2위/12');
        assert((await nuclear.innerText()).includes('섹터 내 종목 2위/26'));
        assert.equal(await row.locator('.ep-ratio').textContent(),'5/5');
        assert.equal(await row.locator('.ep-change').textContent(),'+1.25%p');
        assert.equal(await row.locator('.ep-days').textContent(),'5일공동 29위/366');
        assert.equal(await row.locator('.ep-funds').textContent(),'5개공동 7위/366');
      }
      await fit();await capture(type+'-search');
      await row.locator('summary').click();await row.locator('.ep-source').waitFor();
      if(await nuclear.count()){
        await el('#epSector').selectOption('원전');
        await el('#epSearch').fill('034020');
        assert.equal(await row.locator('.ep-global').textContent(),global);
        assert((await nuclear.innerText()).includes((await row.locator('.ep-overall').textContent()).replace('종합 ','').replaceAll(' ','')));
        await fit();
      }
    }
    console.log(width,p.id,expected.length,'stocks',scope.covered,scope.allHits);
    await click('[data-pane="sector"]');
  }
}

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
      await verifyPeriods(page,panel,width);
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
