const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const html = fs.readFileSync(path.join(__dirname,'../cta-trend/index.html'),'utf8');
const payload = html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1];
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
  vm.runInNewContext(script,{document,location,window:{addEventListener(){}}});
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
}
console.log('CTA zoom interactions: both markets PASS');
