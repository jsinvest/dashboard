const assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {scoreStats,windowRows}=require('../cta-trend/score-range.js');
const rows=Array.from({length:26},(_,i)=>[new Date(Date.UTC(2020,0,3)+i*7*86400000).toISOString().slice(0,10),1,1,1,1,i]);
const anchor=rows.at(-1)[0];assert.equal(scoreStats(rows,13,anchor).normalized,100);assert.equal(scoreStats(rows,26,anchor).percent,100);
assert.equal(scoreStats(rows.map(r=>[...r.slice(0,5),12]),13,anchor).normalized,null);
assert.equal(scoreStats(rows.slice(-5),13,anchor).status,'insufficient');assert.equal(scoreStats([],13,anchor).normalized,null);
assert(windowRows(rows,13,rows.at(-5)[0]).every(r=>r[0]<=rows.at(-5)[0]));
const html=fs.readFileSync(path.join(__dirname,'../cta-trend/index.html'),'utf8'),data=JSON.parse(html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1]);
for(const item of Object.values(data))for(const n of [13,26]){const m=scoreStats(item.weeks,n,item.weeks.at(-1)[0]);assert(m.normalized>=-100&&m.normalized<=100);assert(Math.abs(m.percent-(m.normalized+100)/2)<1e-10);}
if(data.kospi.weeks.at(-1)[0]==='2026-12-24'){const a=scoreStats(data.kospi.weeks,13,'2026-12-24'),b=scoreStats(data.kospi.weeks,26,'2026-12-24');assert.equal(a.normalized.toFixed(1),'14.3');assert.equal(a.percent.toFixed(1),'57.2');assert.equal(b.normalized.toFixed(1),'-20.3');assert.equal(b.percent.toFixed(1),'39.8');}
for(const file of ['index.html','panel.template.html']){const body=fs.readFileSync(path.join(__dirname,'../cta-trend',file),'utf8');assert(body.includes('score-range.js')&&body.includes('score-range.css')&&body.includes('id="date-range-form"'));}
console.log('PASS: CTA 13/26-week relative scores, unrounded percentages, missing/constant data and generator assets');
