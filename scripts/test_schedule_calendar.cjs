const assert=require('node:assert/strict');
const {test}=require('node:test');
const calendar=require('../schedule-calendar/calendar.js');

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
