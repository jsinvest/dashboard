const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const published = fs.readFileSync(path.join(__dirname,'../cta-trend/index.html'),'utf8');
const template=fs.readFileSync(path.join(__dirname,'../cta-trend/panel.template.html'),'utf8');
const payload = published.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1];
for(const html of [published,template.replace('__CTA_DATA__',payload)]){
const script = html.match(/<script>\s*'use strict';([\s\S]*?)<\/script>/)[1];
for (const market of ['kospi','nasdaq']) {
  const rows=JSON.parse(payload)[market].weeks;
  const latest=rows.at(-1)[0];
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id,{style:{},dataset:{},setAttribute(){},focus(){}});
    return elements.get(id);
  };
  el('data').textContent=payload;
  el('auto-scale').checked=true;
  const rangeButtons=[0,260,156,52,26,13,4].map(range=>({dataset:{range:String(range)},setAttribute(){}}));
  const document={getElementById:el,querySelector:el,querySelectorAll:selector=>selector==='[data-range]'?rangeButtons:[]};
  const location={hash:'#'+market,search:''};
  const context=vm.createContext({document,location,window:{addEventListener(){}}});
  vm.runInContext(script,context);
  const label=()=>el('chart-window').textContent;
  assert.match(label(),/13주/);
  assert(label().includes(latest));
  rangeButtons.at(-1).onclick();
  assert.match(label(),/4주/);
  assert.match(el('chart').innerHTML,/확대 축/);
  el('auto-scale').checked=false;el('auto-scale').onchange();
  assert.match(el('chart').innerHTML,/전체 축/);
  el('pan-back').onclick();
  assert(!label().includes(latest));
  el('reset-chart').onclick();
  assert(label().includes(latest));
  el('zoom-out').onclick();
  assert.match(label(),/13주/);
  rangeButtons[0].onclick();
  assert.match(label(),/2010-01-08/);
  assert(el('zoom-out').disabled);
  assert(!/NaN|Infinity/.test(el('chart').innerHTML));
  const apply=(start,end)=>{el('range-start').value=start;el('range-end').value=end;el('date-range-form').onsubmit({preventDefault(){}});};
  const original=vm.runInContext('JSON.stringify(data)',context);
  apply(rows[0][0],rows[1][0]);assert.match(label(),/2주 · 직접 선택/);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(visible.map(r=>r[0]))',context)),rows.slice(0,2).map(r=>r[0]));
  assert(el('pan-back').disabled&&el('zoom-in').disabled);
  const selected=el('chart').innerHTML;
  for(const [start,end] of [['',''],[rows[1][0],rows[0][0]],['2009-01-01',rows[0][0]],['2010-02-30',latest],['2010-01-09','2010-01-10']]){
    apply(start,end);assert.equal(el('date-range-error').hidden,false);assert.equal(el('chart').innerHTML,selected);
  }
  apply(rows[0][0],rows[0][0]);assert.match(label(),/1주 · 직접 선택/);assert(!/NaN|Infinity/.test(el('chart').innerHTML));
  apply(rows[0][0],latest);assert(label().includes(`${rows.length}주`));
  assert.equal(el('range-start').min,rows[0][0]);assert.equal(el('range-end').max,latest);
  rangeButtons.at(-1).onclick();assert.match(label(),/4주$/);assert.equal(el('date-range-error').hidden,true);
  apply(rows[0][0],rows[1][0]);el('clear-date-range').onclick();assert.match(label(),/4주$/);
  apply(rows[0][0],rows[1][0]);el('reset-chart').onclick();assert.match(label(),/4주$/);assert(label().includes(latest));
  assert.equal(vm.runInContext('JSON.stringify(data)',context),original);
}
}
assert(template.includes('id="date-range-form"')&&template.includes('function filterDateRange('));
assert(template.includes('__CTA_DATA__'));
console.log('CTA zoom and inclusive custom dates: both markets PASS; generator UI retained');
