"""Attach independently validated new-high prices to an existing dated leader map.

This consumer never promotes the leader producer's missing validation, changes
scores, or treats an older available session as the current session.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
from publication_privacy import transform_text, leaks


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def verify(integration, published):
    data = read_json(integration / 'latest.json')
    validation = read_json(integration / 'validation_latest.json')
    audit = read_json(published)
    date = data['trade_date']
    if not re.fullmatch(r'\d{8}', date):
        raise ValueError('Invalid trade date')
    if not (audit['status'] == 'INTRADAY_CONTENT_VALIDATED'
            and date == audit['trade_date'] == validation['trade_date'] == data['new_high_date']):
        raise ValueError('Published leader/new-high dates do not match')
    if not (validation['status'] == 'OK' and validation['process_exit_code'] == 0
            and validation['original_files_unchanged'] is True
            and data['new_high_usable'] is True
            and data['new_high_validation']['usable'] is True
            and data['new_high_validation']['declared_status'] == 'OK'):
        raise ValueError('New-high calculation is not independently validated')
    if digest(integration / 'latest.json') != validation['latest_sha256']:
        raise ValueError('Integrated result hash mismatch')
    if digest(integration / 'report.html') != validation['report_sha256']:
        raise ValueError('Integrated report hash mismatch')
    if not data['input_hashes'] or any(digest(p) != h for p, h in data['input_hashes'].items()):
        raise ValueError('Integrated source hash mismatch')
    lv = data['leader_validation']
    if not (lv['content_status'] == 'OK' and not lv['unaccounted']
            and lv['sha256'] == audit['source_sha256']
            and lv['rows'] == audit['rows'] and lv['excluded'] == audit['excluded']):
        raise ValueError('Published leader source does not match the integrated source')
    stocks = data['stocks']
    if not stocks or len(stocks) != validation['stock_count']:
        raise ValueError('Integrated stock count mismatch')
    if (validation['score_adjustments'] != 0 or any(s['score_adjustment'] != 0 for s in stocks)
            or validation['duplicate_stock_keys'] != 0
            or len(stocks) != len({(s['market'], s['code']) for s in stocks})):
        raise ValueError('Scores or duplicate stock keys changed')
    # A validated price layer is allowed while leader producer provenance remains
    # unavailable; its combined status is intentionally preserved, never upgraded.
    if lv['can_cross_check'] is not True and any(s['cross_check']['status'] != '자료 불일치' for s in stocks):
        raise ValueError('Unverified leader cross-check was promoted')
    return data, validation, audit


def attach(integration, published, input_path, output_path):
    data, validation, audit = verify(integration, published)
    text = input_path.read_text(encoding='utf-8')
    date = data['trade_date']
    iso = f'{date[:4]}-{date[4:6]}-{date[6:]}'
    if f'시장 기준일 {iso}' not in text:
        raise ValueError('Dashboard displayed date does not match the published audit')
    marker = '<div class="daily-sector-detail" id="dailySectorDetail"></div>'
    if text.count(marker) != 1 or 'id="leaderNewHighAuxiliary"' in text:
        raise ValueError('Dashboard attachment point is missing or already attached')
    section = f'''<details id="leaderNewHighAuxiliary" style="margin:16px 0;border:1px solid var(--border);border-radius:10px;padding:12px">
<summary style="cursor:pointer">신고가 보조 확인 · {iso} 완료 일봉 · 가격 원천 검증</summary>
<p style="color:var(--text-muted);font-size:12px">확보한 마지막 검증일은 {iso}입니다. 주도주 장중 점수와 신고가 완료 일봉의 시점이 달라요. 주도주 생성기 증빙 미확보로 합의·충돌 판정은 보류하며 점수·추천·현금비중에는 반영하지 않아요.</p>
<iframe id="leaderNewHighAuxiliaryFrame" title="신고가 가격 보조자료" loading="lazy" src="leader-mapping/new-high-report.html" style="width:100%;height:1050px;border:0"></iframe>
</details>'''
    section += '''<script>
document.addEventListener('DOMContentLoaded',()=>{
 const original=window.selectDailySector;
 if(typeof original!=='function')return;
 window.selectDailySector=function(key,market){
  const result=original.apply(this,arguments);
  const sector=document.querySelector('#dailySectorDetail .daily-sector-detail-head b')?.textContent.split(' · 섹터')[0];
  if(sector)document.getElementById('leaderNewHighAuxiliaryFrame')?.contentWindow.postMessage({type:'leader-sector',market,sector},location.origin);
  return result;
 };
});
</script>'''
    result = text.replace(marker, marker + section)
    # Attachment must leave every original byte intact outside this one block.
    if result.replace(section, '', 1) != text:
        raise ValueError('Unrelated dashboard content changed')
    output_path.parent.mkdir(parents=True, exist_ok=True)
    destination = output_path.parent / 'leader-mapping'
    destination.mkdir(exist_ok=True)
    report = integration / 'report.html'
    original_report = report.read_bytes()
    public_report = transform_text('new-high-report.html', original_report)
    # Git's text export uses LF; hash those actual published bytes.
    public_report = public_report.replace(b'\r\n', b'\n')
    if leaks('new-high-report.html', public_report):
        raise ValueError('Published report contains a private source path')
    (destination / 'new-high-report.html').write_bytes(public_report)
    record = {'status': 'NEW_HIGH_PRICE_ONLY_VALIDATED', 'trade_date': date,
              'new_high_usable': True, 'combined_data_status': validation['data_status'],
              'leader_cross_check_usable': data['leader_validation']['can_cross_check'],
              'leader_source_sha256': audit['source_sha256'],
              'integration_sha256': validation['latest_sha256'],
              'source_report_sha256': digest(report),
              'report_sha256': hashlib.sha256(public_report).hexdigest(),
              'privacy_transform_performed': public_report != original_report,
              'source_validation_scope': 'Producer proof describes the unchanged private original; report_sha256 describes the public export.',
              'score_adjustments': 0,
              'published_leader_validation_sha256': digest(published),
              'baseline_index_sha256': digest(input_path),
              'limitations': data['issues'], 'research_status': 'RESEARCH_ONLY'}
    output_path.write_text(result, encoding='utf-8', newline='\n')
    record['index_sha256'] = digest(output_path)
    (destination / 'new-high-validation.json').write_text(
        json.dumps(record, ensure_ascii=False, indent=2), encoding='utf-8')
    return record


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--integration-dir', type=Path, required=True)
    parser.add_argument('--published-validation', type=Path, required=True)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(attach(args.integration_dir, args.published_validation, args.input, args.output), ensure_ascii=False))
