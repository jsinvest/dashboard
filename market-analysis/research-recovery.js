/* Read-only research status. No forecasting, allocation, collection or orders. */
(() => {
  'use strict';
  const names = ['index_direction_research_latest.json', 'squeeze_signal_latest.json', 'research_public_validation.json'];
  const alias = 'index_direction_research.json';
  const date = value => { const result = String(value).replaceAll('-', ''); if (!/^\d{8}$/.test(result)) throw Error('date'); return result; };
  const require = condition => { if (!condition) throw Error('validation'); };
  const hash = async raw => [...new Uint8Array(await crypto.subtle.digest('SHA-256', raw))].map(n => n.toString(16).padStart(2, '0')).join('');
  async function load() {
    const host = document.querySelector('#marketSourceDetails > .market-source-body');
    if (!host || document.getElementById('researchRecoveryStatus')) return;
    const details = document.createElement('details'); details.id = 'researchRecoveryStatus';
    const summary = document.createElement('summary'); summary.textContent = '지수 방향 연구 · 검증 대기';
    const body = document.createElement('div'); body.style.cssText = 'font-size:12px;line-height:1.7;padding:10px;overflow-wrap:anywhere';
    body.textContent = '연구 자료의 기준일과 원천 검증을 확인하고 있어요.';
    details.append(summary, body); host.append(details);
    try {
      const files = await Promise.all(names.map(async name => {
        const url = new URL('market-analysis/' + name, document.baseURI);
        require(url.origin === location.origin);
        const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
        require(response.ok); const raw = await response.arrayBuffer();
        return { name, raw, data: JSON.parse(new TextDecoder().decode(raw).replace(/^\uFEFF/, '')) };
      }));
      const [model, squeeze, validation] = files.map(file => file.data);
      const actual = await Promise.all(files.slice(0, 2).map(file => hash(file.raw)));
      const expected = date(validation.expected_trade_date), snapshot = date(model.trade_date);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replaceAll('-', '');
      require(expected <= today && snapshot <= expected && date(validation.trade_date) === snapshot);
      require(validation.status === 'VERIFIED_RESEARCH_EXPORT' && validation.research_status === 'RESEARCH_ONLY');
      require(validation.source_hashes_match === true && validation.current_squeeze_source_hashes_match === true);
      require(Number.isInteger(validation.source_count_verified) && validation.source_count_verified > 0 && Number.isInteger(validation.squeeze_source_count_verified) && validation.squeeze_source_count_verified > 0);
      require(validation.can_use_for_decision === false && validation.can_use_for_order === false && validation.current_signal_usable === false);
      require(model.research_status === 'RESEARCH_ONLY' && squeeze.status === 'OK_RESEARCH_ONLY' && squeeze.usage_policy.current_status === 'RESEARCH_ONLY');
      const output = validation.output_sha256;
      require(Object.keys(output).sort().join('|') === [names[0], names[1], alias].sort().join('|'));
      // Both model aliases are exported from identical transformed bytes.
      require(output[names[0]] === actual[0] && output[alias] === actual[0] && output[names[1]] === actual[1]);
      require(date(squeeze.trade_date) === expected && date(validation.current_squeeze_trade_date) === expected);
      require(model.publication_validation.source_hashes_match === true && model.publication_validation.current_signal_usable === false);
      require(model.publication_validation.can_use_for_decision === false && model.publication_validation.can_use_for_order === false);
      require(date(model.publication_validation.trade_date) === snapshot && date(model.publication_validation.expected_trade_date) === expected);
      require(squeeze.publication_validation.source_hashes_match === true && date(squeeze.publication_validation.trade_date) === expected);
      require(squeeze.publication_validation.can_use_for_decision === false && squeeze.publication_validation.can_use_for_order === false);
      require(Object.keys(squeeze.latest_signals).sort().join('|') === 'KOSDAQ|KOSPI');
      for (const signal of Object.values(squeeze.latest_signals)) require(date(signal.trade_date) === expected && date(String(signal.last_completed_bar).slice(0, 10)) === expected && signal.source_quality === 'OK' && ['UP', 'DOWN', 'NEUTRAL'].includes(signal.direction) && typeof signal.squeeze_release_within_last_3_bars === 'boolean');
      const missing = validation.missing_current_required_sources;
      require(Array.isArray(missing) && missing.every(name => typeof name === 'string' && !/[\\/:]/.test(name)));
      require(snapshot === expected || (validation.current_combined_research_status === 'WAITING_SOURCE' && missing.length > 0));
      const signal = squeeze.latest_signals.KOSPI, audit = model.f202609_adx_regime_research_audit;
      const prior = snapshot < expected;
      const missingLabels = missing.map(name => name.startsWith('breadth_board_') ? '시장 폭' :
        name.startsWith('kospi_adr_compare_') ? 'KOSPI ADR' : name.startsWith('kosdaq_adr_compare_') ? 'KOSDAQ ADR' :
        name.startsWith('fear_greed_') ? '공포탐욕' : '추가 원천');
      require(!prior || model.publication_validation.status === 'WAITING_SOURCE');
      summary.textContent = `지수 방향 연구 · ${snapshot} 스냅샷 / ${expected} ${prior ? '원천 대기' : '연구 전용'}`;
      const lines = [
        `종합 연구 기준일 ${snapshot} · ${prior ? expected + ' 자료 대기' : '연구 전용'} · 현재 방향 판단에 사용하지 않아요.`,
        missing.length ? '부족한 원천: ' + missingLabels.join(' · ') : '당일 자료 확인과 연구 모델 승격은 별도예요.',
        `독립 Squeeze ${expected}: KOSPI ${signal.direction === 'NEUTRAL' ? '중립' : signal.direction} · 마지막 3개 완료봉 내 해제 ${signal.squeeze_release_within_last_3_bars ? '있음' : '없음'}.`,
        `ADX 탐색 ${audit.f202609_overall.hits}/${audit.f202609_overall.n} · 과거 독립 KOSPI200 검증 ${audit.kospi200_precontract_validation.hits}/${audit.kospi200_precontract_validation.n} 실패 · RESEARCH_ONLY.`,
        model.publication_validation.note,
        '현재 Squeeze와 이전 종합 연구를 합산하지 않으며 자동 추천·현금/종목 비중·주문에 연결하지 않아요.'
      ];
      body.replaceChildren(...lines.map(text => { const paragraph = document.createElement('p'); paragraph.textContent = text; return paragraph; }));
    } catch (_) {
      summary.textContent = '지수 방향 연구 · 검증 대기';
      body.textContent = '자료의 날짜·원천·공개 파일 해시를 확인하지 못했어요. 연구 결과를 현재 판단이나 자동 추천·비중·주문에 사용하지 않아요.';
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load, { once: true }); else load();
})();
