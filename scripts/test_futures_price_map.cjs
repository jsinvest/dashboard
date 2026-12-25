const assert=require('node:assert/strict'),{parseDaily,geometry,labels}=require('./futures-price-map.js');
const data={as_of:'2026-12-24',futures_contract:'F202703',contract_code:'A0173000',current_price:796.75,data_validation:{ready_for_editorial_review:true},session_references:{regular:{is_final:true,open:803,high:807.2,low:794.25,close:796.75}}};
const source={as_of:data.as_of,contract:data.futures_contract,code:data.contract_code,checks:{ready_for_editorial_review:true}};
const file='futures_mar_daily_20261224.csv',csv='timestamp,open,high,low,close,volume\n2026-12-23,786.5,809.25,784.6,790.2,103024\n2026-12-24,803,807.2,794.25,796.75,88106\n';
let checks=0;function test(name,fn){fn();checks++;console.log('PASS '+name);}
test('valid same-contract final daily bars',()=>assert.equal(parseDaily(csv,data,source,file).bars.length,2));
for(const [name,change] of Object.entries({'wrong contract':{contract:'F202612'},'wrong code':{code:'A016C000'},'wrong date':{as_of:'2026-12-23'},'unverified source':{checks:{ready_for_editorial_review:false}}}))test(name,()=>assert.throws(()=>parseDaily(csv,data,{...source,...change},file)));
test('wrong expiry filename',()=>assert.throws(()=>parseDaily(csv,data,source,file.replace('mar','dec'))));
test('close differs from published reference',()=>assert.throws(()=>parseDaily(csv.replace('796.75','796.70'),data,source,file)));
test('OHLC contradictions',()=>assert.throws(()=>parseDaily(csv.replace('807.2','790'),data,source,file)));
test('duplicate dates',()=>assert.throws(()=>parseDaily(csv+csv.split('\n')[2],data,source,file)));
test('blank is not zero',()=>assert.throws(()=>parseDaily(csv.replace('803,807.2',',807.2'),data,source,file)));
test('unfinished regular session',()=>assert.throws(()=>parseDaily(csv,{...data,session_references:{regular:{...data.session_references.regular,is_final:false}}},source,file)));
test('next edition selects its own date and expiry',()=>{const d={...data,as_of:'2027-03-12',futures_contract:'F202706',contract_code:'A0176000'};assert.equal(parseDaily(csv.replaceAll('2026-12-23','2027-03-11').replaceAll('2026-12-24','2027-03-12'),d,{...source,as_of:d.as_of,contract:d.futures_contract,code:d.contract_code},'futures_jun_daily_20270312.csv').contract,'F202706');});
const bars=parseDaily(csv,data,source,file).bars,zones=[{bounds:{low:780,high:790}},{bounds:{low:800.65,high:803.7}}];
for(const width of [390,1080])test('identical price shares Y coordinate '+width,()=>{const g=geometry(bars,zones,796.75,width,450);assert.equal(g.y(bars[1].close),g.y(data.current_price));assert(g.y(780)>g.y(803.7));assert.equal(g.y(g.high),g.top);assert.equal(g.y(g.low),g.bottom);const a=labels([...Array(8)].map(()=>({bounds:{low:796,high:797}})),g.y,43,397,43);for(let i=1;i<a.length;i++)assert(a[i].labelY-a[i-1].labelY>=43);assert(a[0].labelY>=43&&a.at(-1).labelY<=397);});
console.log(checks+' checks passed');
