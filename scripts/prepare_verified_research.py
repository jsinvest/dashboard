"""Export verified research independently of optional overseas context. No collection."""
import argparse
import copy
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
from zoneinfo import ZoneInfo

from publication_privacy import source_alias, transform_text, leaks

MODEL = 'index_direction_research_latest.json'
ALIAS = 'index_direction_research.json'
SQUEEZE = 'squeeze_signal_latest.json'
VALIDATION = 'research_public_validation.json'


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON key: ' + key)
        result[key] = value
    return result


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'), object_pairs_hook=unique)


def date(value):
    value = str(value).replace('-', '')
    if not re.fullmatch(r'\d{8}', value):
        raise ValueError('Invalid trade date')
    datetime.strptime(value, '%Y%m%d')
    return value


def verify_sources(sources, cutoff):
    if not isinstance(sources, dict) or not sources:
        raise ValueError('Missing source hashes')
    identities = set()
    for filename, expected in sources.items():
        path = Path(filename)
        identity = str(path.resolve()).replace('\\', '/').casefold()
        if identity in identities:
            raise ValueError('Duplicate source path')
        identities.add(identity)
        if any(d > cutoff for d in re.findall(r'(?<!\d)(20\d{6})(?!\d)', path.name)):
            raise ValueError('Future-dated source: ' + path.name)
        if not isinstance(expected, str) or not re.fullmatch(r'[0-9a-f]{64}', expected) or not path.is_file() or sha(path) != expected:
            raise ValueError('Source SHA256 mismatch: ' + path.name)
    return len(identities)


def required_sources(source, expected):
    return [source / '시장판정' / f'breadth_board_{expected}.csv',
            source / 'ADR판정' / f'kospi_adr_compare_{expected}.csv',
            source / 'ADR판정' / f'kosdaq_adr_compare_{expected}.csv',
            source / 'results' / expected / 'fear_greed' / f'fear_greed_6m_timeseries_{expected}.csv']


def encoded(name, value):
    raw = (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()
    public = transform_text(name, raw)
    if leaks(name, public):
        raise ValueError('Private path leaked in public export')
    return public


def prepare(repo, source, expected, allow_prior_snapshot=False):
    expected = date(expected)
    if expected > datetime.now(ZoneInfo('Asia/Seoul')).strftime('%Y%m%d'):
        raise ValueError('Future expected trade date')
    folder = source / 'output/index_direction_model'
    model_path, squeeze_path = folder / MODEL, folder / SQUEEZE
    validation_path = folder / 'validation_latest.json'
    original = {str(p): sha(p) for p in (model_path, squeeze_path, validation_path)}
    model, squeeze, upstream = read(model_path), read(squeeze_path), read(validation_path)
    snapshot = date(model['trade_date'])
    if snapshot > expected or date(squeeze['trade_date']) != expected:
        raise ValueError('Future model or mismatched current Squeeze date')
    if model.get('research_status') != 'RESEARCH_ONLY' or squeeze.get('status') != 'OK_RESEARCH_ONLY':
        raise ValueError('Research-only status required')
    if squeeze.get('usage_policy', {}).get('current_status') != 'RESEARCH_ONLY':
        raise ValueError('Squeeze research-only policy required')
    if not (upstream.get('status') == 'OK_RESEARCH_ONLY' and upstream.get('research_status') == 'RESEARCH_ONLY'
            and upstream.get('can_use_for_decision') is False and upstream.get('source_hashes_match') is True
            and date(upstream['trade_date']) == snapshot and upstream['analysis_sha256'] == original[str(model_path)]):
        raise ValueError('Research producer validation mismatch')
    count = verify_sources(model['data_quality']['source_files'], snapshot)
    if count != upstream['source_count_verified']:
        raise ValueError('Producer source count mismatch')
    squeeze_count = verify_sources(squeeze['files']['sources'], expected)
    csv = Path(squeeze['files']['daily_signal_csv'])
    if not csv.is_file() or sha(csv) != squeeze['files']['daily_signal_csv_sha256']:
        raise ValueError('Squeeze daily signal CSV hash mismatch')
    if set(squeeze['latest_signals']) != {'KOSPI', 'KOSDAQ'}:
        raise ValueError('Both current Squeeze markets required')
    for signal in squeeze['latest_signals'].values():
        if (date(signal['trade_date']) != expected or signal.get('source_quality') != 'OK'
                or date(str(signal.get('last_completed_bar', ''))[:10]) != expected
                or signal.get('direction') not in {'UP', 'DOWN', 'NEUTRAL'}
                or not isinstance(signal.get('squeeze_release_within_last_3_bars'), bool)):
            raise ValueError('Squeeze source quality/date mismatch')
    missing = [p.name for p in required_sources(source, expected) if not p.is_file()]
    prior = snapshot < expected
    if prior and not allow_prior_snapshot:
        raise ValueError('Prior snapshot requires --allow-prior-snapshot')
    if prior and not missing:
        raise ValueError('All current sources exist: recompute current research, do not export an old snapshot')
    status = 'WAITING_SOURCE' if prior else 'RESEARCH_ONLY'
    scope = {'trade_date': snapshot, 'expected_trade_date': expected,
             'snapshot_kind': 'DATED_SNAPSHOT_WITH_MIXED_INPUT_TIMES',
             'status': status, 'current_signal_usable': False,
             'source_hashes_match': True, 'source_count_verified': count,
             'missing_current_required_sources': missing,
             'can_use_for_decision': False, 'can_use_for_order': False,
             'note': '일부 입력은 당시 수집시각의 스냅샷이며 기준일 일치가 장마감 확정을 뜻하지 않아요. 시장 원자료와 저녁 지수의 실제 수집 시점이 다른 연구 스냅샷이며, 장중·장외 여부는 각 원본과 실행 로그를 함께 확인해야 해요.',
             'automatic_effect': 'NONE; 연구 결과를 자동 추천·비중·주문에 연결하지 않음'}
    public_model = copy.deepcopy(model)
    public_model['publication_validation'] = scope
    public_squeeze = copy.deepcopy(squeeze)
    public_squeeze['publication_validation'] = {'trade_date': expected, 'source_hashes_match': True,
        'source_count_verified': squeeze_count, 'can_use_for_decision': False, 'can_use_for_order': False,
        'scope': '독립 검증된 현재 Squeeze 연구 보조자료; 이전 종합 연구와 합산하지 않음'}
    exports = {MODEL: encoded(MODEL, public_model), ALIAS: encoded(ALIAS, public_model),
               SQUEEZE: encoded(SQUEEZE, public_squeeze)}
    validation = {**scope, 'schema_version': 1, 'status': 'VERIFIED_RESEARCH_EXPORT',
        'current_combined_research_status': status,
        'research_status': 'RESEARCH_ONLY', 'current_squeeze_trade_date': expected,
        'current_squeeze_source_hashes_match': True, 'squeeze_source_count_verified': squeeze_count,
        'source_original_sha256': {source_alias(p): h for p, h in original.items()},
        'source_validation_scope': 'Hashes of private originals were checked before privacy transformation.',
        'export_validation_scope': 'output_sha256 describes the exact three privacy-transformed public data files.',
        'output_sha256': {name: hashlib.sha256(raw).hexdigest() for name, raw in exports.items()}}
    exports[VALIDATION] = encoded(VALIDATION, validation)
    if any(sha(p) != h for p, h in original.items()):
        raise ValueError('Producer outputs changed during export')
    # Verify all declared originals again before writing any public output.
    verify_sources(model['data_quality']['source_files'], snapshot)
    verify_sources(squeeze['files']['sources'], expected)
    if sha(csv) != squeeze['files']['daily_signal_csv_sha256']:
        raise ValueError('Squeeze daily signal CSV changed during export')
    out = repo / 'market-analysis'
    out.mkdir(parents=True, exist_ok=True)
    for name, raw in exports.items():
        (out / name).write_bytes(raw)
    return validation


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo-root', type=Path, required=True)
    parser.add_argument('--source-root', type=Path, required=True)
    parser.add_argument('--expected-trade-date', required=True)
    parser.add_argument('--allow-prior-snapshot', action='store_true')
    args = parser.parse_args()
    result = prepare(args.repo_root, args.source_root, args.expected_trade_date, args.allow_prior_snapshot)
    print(json.dumps({'status': result['status'], 'trade_date': result['trade_date'],
        'expected_trade_date': result['expected_trade_date'], 'missing_current_required_sources': result['missing_current_required_sources'],
        'output_sha256': result['output_sha256']}, ensure_ascii=False))
