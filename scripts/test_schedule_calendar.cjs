const assert=require('node:assert/strict');
const {test}=require('node:test');
const calendar=require('../schedule-calendar/calendar.js');

test('panel width keeps room for the calendar and clamps stale or invalid preferences',()=>{
 const desktop=calendar.panelWidthLimits(1360),tablet=calendar.panelWidthLimits(682),phone=calendar.panelWidthLimits(390,true);
 assert.deepEqual(desktop,{min:280,max:720});assert.equal(682-tablet.max>=298,true);
 assert.equal(calendar.clampPanelWidth(900,tablet,300),tablet.max);
 assert.equal(calendar.clampPanelWidth(100,desktop,360),280);
 assert.equal(calendar.clampPanelWidth(null,phone,390),390);
 assert.equal(calendar.clampPanelWidth(NaN,desktop,360),360);
 assert.equal(calendar.clampPanelWidth(720,phone,390),390);
 assert.deepEqual(calendar.panelWidthLimits(280,true),{min:280,max:280});
});

test('article links accept public sources and reject executable, local or credential URLs',()=>{
 for(const value of ['javascript:alert(1)','data:text/html,test','file:///C:/secret','https://localhost/a','http://127.0.0.1/a','http://2130706433/a','http://10.0.0.1/a','http://172.20.0.1/a','https://user:pass@example.com/a','https://example.com/a?token=secret','https://t.me/private','//example.com'])assert.equal(calendar.safeArticleUrl(value),null,value);
 assert.equal(calendar.safeArticleUrl('https://www.yna.co.kr/view/AKR20260110039900009'),'https://www.yna.co.kr/view/AKR20260110039900009');
});
test('article bindings require exact event identity, deduplicate URLs and preserve source arrays',()=>{
 const item={sortKey:'2027-01-05',text:'정오 행사'},article={title:'행사 안내',publisher:'공식 뉴스룸',url:'https://example.com/article',published_at:'2026-12-03',kind:'official'};
 item.articles=[article];const registry={entries:[{...item,articles:[article,{...article,url:'javascript:alert(1)'}]}]};
 const before=JSON.stringify({item,registry});assert.equal(calendar.articlesFor(item,registry).length,1);assert.equal(JSON.stringify({item,registry}),before);
 assert.equal(calendar.articlesFor({sortKey:'2027-01-06',text:item.text},registry).length,0);
 assert.equal(calendar.articlesFor({sortKey:item.sortKey,text:'다른 행사'},registry).length,0);
});
test('editing an event keeps unknown metadata but hides old articles until reviewed',()=>{
 const original={date:'1월 5일',sortKey:'2027-01-05',text:'기존 행사',isRepresentative:true,custom:{source:'keep'},articles:[{title:'행사 기사',publisher:'매체',url:'https://example.com/a',kind:'news'}]};
 const before=JSON.stringify(original),same=calendar.mergeScheduleEdit(original,{text:original.text});assert.equal(calendar.articlesFor(same).length,1);
 const edited=calendar.mergeScheduleEdit(original,{sortKey:'2027-01-06',text:'변경 행사'});assert.equal(calendar.articlesFor(edited).length,0);assert.equal(edited.custom.source,'keep');assert.equal(edited.articles.length,1);assert.equal(JSON.stringify(original),before);
 const restored=calendar.mergeScheduleEdit(edited,{sortKey:original.sortKey,text:original.text});assert.equal(calendar.articlesFor(restored).length,1);
});
test('publication validation detects wrong bindings, malformed articles and duplicates',()=>{
 const {validate}=require('./validate_schedule_articles.cjs'),registry=require('../schedule-calendar/articles.json');
 assert.equal(validate(registry,{schedules:registry.entries}).status,'PASS');
 assert.throws(()=>validate(registry,{schedules:[]}),/absent or changed/);
 const broken=structuredClone(registry);broken.entries[0].articles.push(broken.entries[0].articles[0]);assert.throws(()=>validate(broken),/duplicate article/);
});

test('Korean calendar day follows Seoul at the UTC midnight boundary',()=>{
 assert.equal(calendar.todayKey(new Date('2026-12-31T14:59:59Z')),'2026-12-31');
 assert.equal(calendar.todayKey(new Date('2026-12-31T15:00:00Z')),'2027-01-01');
});
test('month grid contains complete Sunday to Saturday weeks and a leap day',()=>{
 const december=calendar.monthCells('2026-12');
 assert.equal(december.length,35);assert.equal(december[0],'2026-11-29');assert.equal(december.at(-1),'2027-01-02');
 assert.equal(calendar.monthCells('2028-02').filter(day=>day.startsWith('2028-02')).length,29);
 assert.equal(calendar.monthCells('2026-08').length,42);
 assert.equal(calendar.shiftMonth('2026-12',1),'2027-01');
 assert.equal(calendar.shiftMonth('2027-01',-1),'2026-12');
});
test('invalid or unresolved dates remain separate and are never assigned a calendar day',()=>{
 for(const day of ['9999-99-99','2026-02-29','2026-13-01','2026-04-31','2026-1-2',''])assert.equal(calendar.validDate(day),false);
 assert.equal(calendar.validDate('2028-02-29'),true);
 const entries=calendar.entriesFor([{text:'미정',sortKey:'9999-99-99'},{text:'오류 날짜',sortKey:'2026-02-31'}]);
 assert(entries.every(entry=>entry.date===null));assert.equal(calendar.groupEntries(entries).get('undated').length,2);
});
test('classification, search and representative filter preserve original records and edit indices',()=>{
 const fixture=Object.freeze([
  Object.freeze({sortKey:'2026-12-25',text:'한국·미국 성탄절 휴장',isRepresentative:true}),
  Object.freeze({sortKey:'2026-12-25',text:'일본 소비자물가지수(CPI)'}),
  Object.freeze({sortKey:'2027-01-05',text:'신규 상장 종목\n원문 https://example.com/공시'}),
  Object.freeze({sortKey:'9999-99-99',text:'발표일 미정'})
 ]);
 const before=JSON.stringify(fixture),entries=calendar.entriesFor(fixture);
 assert.equal(calendar.filterEntries(entries,'미국 성탄절')[0].index,0);
 assert.equal(calendar.filterEntries(entries,'','primary').length,1);
 assert.equal(calendar.filterEntries(entries,'','business')[0].index,2);
 assert.equal(calendar.filterEntries(entries,'CPI','economy')[0].index,1);
 assert.equal(calendar.groupEntries(entries).get('2026-12-25').length,2);
 assert.equal(JSON.stringify(fixture),before);
});
test('upcoming dates use whole Korean calendar days across years without reordering sources',()=>{
 const entries=calendar.entriesFor([{sortKey:'2027-01-02',text:'다음 해'},{sortKey:'2026-12-30',text:'지난 일정'},{sortKey:'2026-12-31',text:'오늘'},{sortKey:'9999-99-99',text:'미정'}]);
 const before=entries.map(entry=>entry.index);
 assert.deepEqual(calendar.upcomingEntries(entries,'2026-12-31').map(entry=>entry.index),[2,0]);
 assert.equal(calendar.dayDistance('2027-01-02','2026-12-31'),2);
 assert.deepEqual(entries.map(entry=>entry.index),before);
});

test('original list grouping preserves source edit indices after filters and keeps undated records separate',()=>{
 const items=Object.freeze([
  Object.freeze({sortKey:'2026-12-31',text:'일반 일정'}),
  Object.freeze({sortKey:'2026-12-31',text:'검색 대표',isRepresentative:true}),
  Object.freeze({sortKey:'2027-01-01',text:'검색 다음 해'}),
  Object.freeze({sortKey:'9999-99-99',text:'검색 미정1'}),
  Object.freeze({sortKey:'9999-99-99',text:'검색 미정2'})
 ]),before=JSON.stringify(items),groups=calendar.listGroups(calendar.filterEntries(calendar.entriesFor(items),'검색'));
 assert.deepEqual(groups.map(g=>g.key),['2026-12-31','2027-01-01','undated-3','undated-4']);
 assert.deepEqual(groups.flatMap(g=>g.entries.map(e=>e.index)),[1,2,3,4]);
 assert.equal(groups[0].entries[0].item,items[1]);
 assert.equal(calendar.listGroups(calendar.entriesFor(items))[0].entries.length,2);
 assert.equal(JSON.stringify(items),before);
});
