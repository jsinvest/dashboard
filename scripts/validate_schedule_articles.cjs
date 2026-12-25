'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const calendar=require('../schedule-calendar/calendar.js');
function validateArticles(articles,label){
  assert(Array.isArray(articles)&&articles.length>0,`${label}: articles must be a nonempty array`);
  const normalized=calendar.normalizeArticles(articles);
  assert.equal(normalized.length,articles.length,`${label}: invalid or duplicate article`);
  for(const article of articles){
    assert.equal(typeof article.url,'string');assert(calendar.safeArticleUrl(article.url),`${label}: public HTTP(S) URL required`);
    assert(typeof article.title==='string'&&article.title.trim(),`${label}: title required`);
    assert(typeof article.publisher==='string'&&article.publisher.trim(),`${label}: publisher required`);
    assert(['news','official'].includes(article.kind),`${label}: kind must distinguish news and official newsroom`);
    if(article.published_at!=null)assert(calendar.validDate(article.published_at),`${label}: invalid publication date`);
  }
}
function validate(registry,snapshot){
  assert.equal(registry.schema_version,1);assert(calendar.validDate(registry.updated_at));assert(Array.isArray(registry.entries));
  const keys=new Set();let count=0;
  for(const entry of registry.entries){
    assert(calendar.validDate(entry.sortKey)||entry.sortKey==='9999-99-99','invalid event date');
    assert(typeof entry.text==='string'&&entry.text.trim(),'event text required');
    const key=calendar.eventKey(entry);assert(!keys.has(key),'duplicate exact event');keys.add(key);
    validateArticles(entry.articles,entry.sortKey);count+=entry.articles.length;
  }
  if(snapshot){
    assert(Array.isArray(snapshot.schedules),'snapshot.schedules required');
    const liveKeys=new Set(snapshot.schedules.map(calendar.eventKey));
    for(const key of keys)assert(liveKeys.has(key),'article registry refers to an absent or changed event; review this binding');
    for(const item of snapshot.schedules){
      if(item.articles?.length){
        validateArticles(item.articles,item.sortKey);
        assert(!item.articles_for||item.articles_for===calendar.eventKey(item),'inline articles need source review after event edit');
      }
    }
  }
  return {status:'PASS',supplement_events:keys.size,supplement_articles:count,exact_event_match:snapshot?'PASS':'not_checked',factual_source_review:'requires_reading_original_articles'};
}
if(require.main===module){
  try{
    const registry=JSON.parse(fs.readFileSync(process.argv[2]||path.join(__dirname,'../schedule-calendar/articles.json'),'utf8'));
    const snapshot=process.argv[3]?JSON.parse(fs.readFileSync(process.argv[3],'utf8')):null;
    console.log(JSON.stringify(validate(registry,snapshot)));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={validate};
