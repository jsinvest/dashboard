const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  if (!/\bsrc=|application\/json|application\/ld\+json/i.test(match[1]) && match[2].trim()) new vm.Script(match[2]);
}
const saveCode = html.slice(html.indexOf('async function saveDashboardData(){'), html.indexOf('// ── 일정 저장:'));
const bookmarkCode = html.slice(html.indexOf('function publicBookmarkLinks('), html.indexOf('async function fetchDashboardData(){'));
const deleteCode = html.slice(html.indexOf('let scheduleDateDeletePending='), html.indexOf('// ── 링크 모음:'));
assert(saveCode && deleteCode, 'Schedule implementation must be present');
const fixture = {
  schedules: [
    {date:'12월 7일', day:'월', text:'대표 일정', sortKey:'2026-12-07', isRepresentative:true},
    {date:'12월7일', day:'월', text:'같은 날 다른 표기', sortKey:'2026-12-07'},
    {date:'12월 8일', day:'화', text:'다음 날', sortKey:'2026-12-08'},
    {date:'12월 7일', day:'화', text:'다음 해', sortKey:'2027-12-07'},
    {date:'-', day:'-', text:'날짜 미정', sortKey:'9999-99-99'}
  ],
  links:[{name:'보존할 링크', url:'https://example.com'}],
  memos:[{text:'보존할 메모'}]
};
const clone = value => JSON.parse(JSON.stringify(value));
function setup({edit=true, key='test-only', confirmed=true, fail=null, wait=null, data=fixture}={}) {
  const posts=[], alerts=[], confirmations=[];
  const controls=[{disabled:false}, {disabled:true}];
  const context = vm.createContext({
    IS_EDIT_MODE:edit, ADMIN_KEY:key, DASHBOARD_API:'https://test.invalid/dashboard',
    dashboardData:clone(data), console:{error(){}},
    document:{querySelectorAll:()=>controls},
    alert:message=>alerts.push(message),
    confirm:message=>{confirmations.push(message); return confirmed;},
    loadSchedules(){},
    async fetch(url, options) {
      posts.push({url, ...options, payload:JSON.parse(options.body)});
      if(wait) await wait;
      if(fail==='network') throw new Error('Network failed');
      return {ok:fail!=='http', status:fail==='http'?500:200, text:async()=> 'test failure'};
    }
  });
  vm.runInContext(`function sortSchedules(){dashboardData.schedules.sort((a,b)=>a.sortKey.localeCompare(b.sortKey));}
    function getSortedSchedules(){sortSchedules();return dashboardData.schedules;}
    ${bookmarkCode}\n${saveCode}\n${deleteCode}`,context);
  return {context,posts,alerts,confirmations,controls,run:key=>vm.runInContext(`deleteScheduleDate(${JSON.stringify(key)})`,context)};
}

(async()=>{
  const ok=setup(); await ok.run('2026-12-07');
  assert.equal(ok.posts.length,1);
  assert.match(ok.confirmations[0], /2026년 12월 7일.*2건/s);
  assert.deepEqual(ok.posts[0].payload.schedules,fixture.schedules.slice(2));
  assert.deepEqual(ok.posts[0].payload.links,fixture.links);
  assert.deepEqual(ok.posts[0].payload.memos,fixture.memos);
  assert.deepEqual(ok.controls.map(x=>x.disabled),[false,true]);

  for(const settings of [{confirmed:false},{edit:false},{key:''}]) {
    const test=setup(settings); await test.run('2026-12-07');
    assert.equal(test.posts.length,0); assert.deepEqual(clone(test.context.dashboardData),fixture);
  }
  for(const key of ['9999-99-99','undated-4','2026-12-09','']) {
    const test=setup(); await test.run(key);
    assert.equal(test.posts.length,0); assert.equal(test.confirmations.length,0);
  }
  for(const fail of ['http','network']) {
    const test=setup({fail}); await test.run('2026-12-07');
    assert.deepEqual(clone(test.context.dashboardData),fixture);
    assert(test.alerts.some(message=>message.includes('새로고침')));
    assert.deepEqual(test.controls.map(x=>x.disabled),[false,true]);
  }
  let release;
  const pending=setup({wait:new Promise(resolve=>{release=resolve;})});
  const first=pending.run('2026-12-07');
  assert(pending.controls.every(x=>x.disabled));
  await pending.run('2026-12-07'); assert.equal(pending.posts.length,1);
  release(); await first;
  const last=setup({data:{...fixture,schedules:fixture.schedules.slice(0,2)}});
  await last.run('2026-12-07'); assert.deepEqual(last.posts[0].payload.schedules,[]);
  console.log('PASS: syntax, exact date/year, confirmation/cancel, viewer/key guards, undated/missing date, save failure restoration, duplicate-submit guard, empty calendar, links/memos preserved.');
})().catch(error=>{console.error(error);process.exitCode=1;});
