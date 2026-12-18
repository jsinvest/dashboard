/* Public deployment time is separate from the date of each dataset. */
(() => {
  'use strict';
  const script = document.currentScript;
  const root = new URL('../', script.src);
  if (new URLSearchParams(location.search).get('embedded') === '1' && window.parent !== window) return;
  const API = 'https://api.github.com/repos/jsinvest/dashboard/actions/runs';
  const sources = {
    cash: ['cash-management/latest.json', d => d.as_of],
    'etf-weights': ['etf-weights/latest.json', d => d.end_date],
    'daily-report': ['daily-reports/latest.json', d => d.latest_date],
    leaders: ['leader-mapping/validation_latest.json', d => {
      const primary = document.getElementById('trDate')?.dataset.day;
      return primary ? '토스 분류 ' + dateText(primary) + ' · 기존 55개 업종 ' + dateText(d.trade_date) : d.trade_date;
    }],
    market: ['market-analysis/analysis_latest.json', d => d.as_of],
    supply: ['supply-zone/latest.json', d => d.as_of],
    report: ['report_data.json', d => d.meta.last_source_checked_through || d.meta.last_merge_through],
    'cta-trend': ['cta-trend/status.json', d => `코스피 ${d.markets.kospi.last_session} · 나스닥100 ${d.markets.nasdaq.last_session} (완료 주)`],
    news: ['news/index.json', d => d.reports.map(r => r.cutoff).sort().at(-1)]
  };
  const dateText = value => /^\d{8}$/.test(String(value))
    ? String(value).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : String(value || '확인 불가');
  const kst = value => {
    const d = new Date(value);
    if (!Number.isFinite(d.getTime())) throw new Error('Invalid deployment time');
    return new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit'}).format(d) + ' KST';
  };
  const get = async url => {
    const response = await fetch(url, {cache: 'no-store', signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  };
  const style = document.createElement('style');
  style.textContent = '.publication-status{box-sizing:border-box;display:block;width:100%;padding:9px 12px;margin:0 0 12px;border:1px solid #687b8e66;border-radius:8px;background:#8395aa12;color:inherit;font:12px/1.7 system-ui,sans-serif;overflow-wrap:anywhere}.publication-status b{font-weight:700}.publication-status .source-date{display:block;opacity:.85}.publication-status a{color:inherit}';
  document.head.append(style);
  const standalone = script.dataset.publicationMenu;
  const main = document.querySelector('.main') || document.querySelector('main') || document.body;
  const global = document.createElement('div');
  global.className = 'publication-status'; global.id = 'publication-status';
  global.textContent = '대시보드 최종 업로드: 공개 배포 확인 중';
  main.prepend(global);
  const stamps = [];
  const sourceLoads = new Map();
  let uploadText = '화면 업로드: 확인 중';
  function mount(element, key) {
    if ([...element.children].some(child => child.dataset.publicationPanel === key)) return;
    const box = document.createElement('div'); box.className = 'publication-status'; box.dataset.publicationPanel = key;
    const upload = document.createElement('span'); upload.textContent = uploadText;
    const source = document.createElement('span'); source.className = 'source-date';
    box.append(upload, source);
    if (standalone) global.after(box); else element.prepend(box);
    stamps.push(upload);
    if (sources[key]) {
      const [path, read] = sources[key];
      source.textContent = '자료 기준일: 확인 중';
      if (!sourceLoads.has(path)) sourceLoads.set(path, get(new URL(path, root)).then(r => r.json()));
      sourceLoads.get(path).then(d => {source.textContent = '자료 기준일: ' + dateText(read(d));})
        .catch(() => {source.textContent = '자료 기준일: 확인 불가 · 아래 원본의 기준일을 확인하세요.';});
    } else {
      source.textContent = /-live$/.test(key)
        ? '실시간 수신 시각은 연결 화면에서 별도로 확인하세요. 화면 업로드 시각은 수신 시각이 아닙니다.'
        : '외부 차트·참고표의 자료 기준일은 각 항목에 표시된 날짜를 따릅니다.';
    }
  }
  if (standalone) mount(main, standalone);
  else {
    const sync = () => document.querySelectorAll('[data-tab-panel]').forEach(element => mount(element, element.dataset.tabPanel));
    sync();
    new MutationObserver(sync).observe(document.body, {childList: true, subtree: true});
  }
  (async () => {
    try {
      const revision = (await (await get(new URL('publication-status/build.txt', root))).text()).trim();
      if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Local preview or unknown build');
      const cacheKey = 'dashboard-pages-publication-v1:' + revision;
      let data;
      try { data = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch (_) {}
      if (!data || data.sha !== revision || !data.completed_at) {
        // Anonymous filtered listings can return an empty list even when the
        // matching Pages run exists. Read recent public runs and match the
        // deployed SHA, Pages workflow and success together on the client.
        const runs = await (await get(`${API}?per_page=100&publication_check=${Date.now()}`)).json();
        const run = runs.workflow_runs.find(r => r.head_sha === revision && r.conclusion === 'success' &&
          r.path === 'dynamic/pages/pages-build-deployment');
        if (!run) throw new Error('Deployment completion not yet confirmed');
        data = {sha: revision, completed_at: run.updated_at, url: run.html_url};
        try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch (_) {}
      }
      const time = kst(data.completed_at);
      global.textContent = `대시보드 최종 업로드: ${time}`;
      const note = document.createElement('span'); note.className = 'source-date';
      note.textContent = '공개 배포 완료 시각입니다. 각 자료의 기준일은 아래에 따로 표시합니다.';
      global.append(note); global.dataset.revision = revision;
      uploadText = `화면 업로드: ${time}`;
      stamps.forEach(e => {e.textContent = uploadText;});
    } catch (_) {
      global.textContent = '대시보드 최종 업로드: 확인 불가';
      uploadText = '화면 업로드: 확인 불가 · 자료 기준일과 구분하세요.';
      stamps.forEach(e => {e.textContent = uploadText;});
    }
  })();
})();
