/* Related news is a separately reviewed layer; never changes leader scores. */
(() => {
  'use strict';
  let dataPromise;
  const labels = {REPORTED_DRIVER: '당일 특징주 재료 · 보도 기준', RELATED_NEWS: '최근 관련 뉴스 · 당일 원인 미확정', DISCLOSURE: '관련 공시 · 주가 영향 미확정'};
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function load() {
    if (!dataPromise) dataPromise = Promise.all([
      fetch(`leader-mapping/news_latest.json?v=${Date.now()}`, {cache: 'no-store'}),
      fetch(`leader-mapping/validation_latest.json?v=${Date.now()}`, {cache: 'no-store'})
    ]).then(async responses => {
      if (responses.some(r => !r.ok)) throw new Error('News unavailable');
      return Promise.all(responses.map(r => r.json()));
    });
    return dataPromise;
  }
  function validArticle(a, data, targets) {
    const published = Date.parse(a.published_at), cutoff = Date.parse(data.news_cutoff);
    let url;
    try { url = new URL(a.url); } catch (_) { return false; }
    return url.protocol === 'https:' && !url.username && !url.password && a.body_reviewed === true &&
      targets.includes(a.stock) && labels[a.relationship] && Number.isFinite(published) &&
      published <= cutoff && published >= cutoff - 7 * 86400000 &&
      /^\d{4}-\d{2}-\d{2}$/.test(a.event_date) && a.event_date <= data.trade_date &&
      (a.relationship !== 'REPORTED_DRIVER' || (a.event_date === data.trade_date && a.published_at.slice(0, 10) === data.trade_date)) &&
      ['title', 'publisher', 'summary', 'theme', 'stock'].every(k => typeof a[k] === 'string' && a[k].length > 0 && a[k].length <= 500);
  }
  async function render(host, context) {
    host.querySelector('.leader-sector-news')?.remove();
    const box = el('section', '', 'leader-sector-news');
    box.setAttribute('aria-label', '선택한 섹터의 관련 뉴스');
    box.append(el('h4', '주도주 관련 뉴스·재료'));
    const body = el('div', '관련 뉴스 확인 중…');
    box.append(body); host.append(box);
    try {
      const [data, audit] = await load();
      if (!box.isConnected) return;
      const day = context.tradeDate.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
      if (data.schema_version !== 1 || data.lookback_days !== 7 || data.trade_date !== day || audit.trade_date !== context.tradeDate ||
          data.source_sha256 !== audit.source_sha256 || !Array.isArray(data.sectors)) throw new Error('Date/source mismatch');
      const matches = data.sectors.filter(e => e.market === context.market && e.sector === context.sector);
      if (matches.length !== 1 || JSON.stringify(matches[0].targets) !== JSON.stringify(context.targets)) throw new Error('Sector mismatch');
      const entry = matches[0];
      if (!['REVIEWED', 'NOT_VERIFIED'].includes(entry.status) || !Array.isArray(entry.articles) ||
          (entry.status === 'NOT_VERIFIED' && entry.articles.length)) throw new Error('Review pending');
      body.replaceChildren();
      body.append(el('p', `자료 ${day} · 뉴스 확인 ${data.reviewed_at.slice(0, 16).replace('T', ' ')} KST`, 'leader-news-meta'));
      body.append(el('p', entry.note, 'leader-news-note'));
      if (entry.status === 'NOT_VERIFIED') {
        body.append(el('p', '관련 재료 확인 불가 · 확인 범위에서 근거가 충분한 기사를 찾지 못했습니다.', 'leader-news-empty'));
        return;
      }
      const articles = entry.articles.filter(a => validArticle(a, data, context.targets)).slice(0, 3);
      if (!articles.length || articles.length !== entry.articles.length) throw new Error('Invalid article');
      for (const article of articles) {
        const card = el('article', '', 'leader-news-item');
        card.append(el('small', labels[article.relationship], 'leader-news-badge'));
        card.append(el('strong', `${article.stock} · ${article.theme}`));
        const link = el('a', article.title);
        link.href = article.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        card.append(link);
        card.append(el('small', `${article.publisher} · ${article.published_at.slice(0, 16).replace('T', ' ')} KST · 사건 기준 ${article.event_date}`, 'leader-news-meta'));
        if (Date.parse(article.published_at) > Date.parse(audit.source_time_kst)) {
          card.append(el('small', '장중 맵 생성 이후 보도 · 당시 상승 원인으로 소급하지 않음', 'leader-news-meta'));
        }
        card.append(el('p', article.summary));
        body.append(card);
      }
      body.append(el('small', '뉴스는 관련 종목의 재료 설명이며 섹터 전체의 상승 원인을 확정하지 않습니다. 기존 순위·점수와 별도입니다.', 'leader-news-meta'));
    } catch (_) {
      if (box.isConnected) body.replaceChildren(el('p', '이 기준일·종목 구성에 맞는 뉴스 검증이 완료되지 않았습니다. 이전 날짜 뉴스는 표시하지 않습니다.', 'leader-news-empty'));
    }
  }
  window.LeaderSectorNews = {render};
  if (typeof renderDailySectorDetail === 'function') renderDailySectorDetail();
})();
