"""Apply narrowly identified broker-PDF corrections after preserving raw list rows."""
import json
from collections import Counter
from pathlib import Path

from update_report_dashboard import dedupe_key, rebuild_summary

MANIFEST = Path(__file__).with_name('hankyung_verified_corrections.json')


def _same(row, item, daily=False):
    names = (('date', 'code', 'name', 'broker', 'title', 'author') if daily else
             ('날짜', '종목코드', '종목명', '기관', '제목'))
    values = ('date', 'code', 'name', 'broker', 'title', 'author') if daily else (
        'date', 'code', 'name', 'broker', 'title')
    return all(' '.join(str(row.get(k, '')).split()) == ' '.join(str(item[v]).split())
               for k, v in zip(names, values))


def apply_verified_corrections(db, sig, daily):
    """Mutate only the two audited identities; fail on unexpected source values."""
    items = json.loads(MANIFEST.read_text('utf-8'))['corrections']
    assert {(x['date'], x['code']) for x in items} == {
        ('2026-12-30', '356860'), ('2026-12-30', '073240')}
    day = daily['days']['2026-12-30']
    day.setdefault('non_directional_reports', [])
    before_details = list(db['details'])
    before_up = list(sig['up'])
    before_down = list(sig['down'])
    before_daily = list(day['reports']) + list(day['held_reports']) + list(day['non_directional_reports'])
    outcomes = []
    for item in items:
        code = item['code']
        matched_daily = [r for r in before_daily if _same(r, item, True)]
        assert matched_daily, f'Correction identity missing: {code}'
        for r in matched_daily:
            assert (r['price'], r['status']) in {
                (item['listed']['price'], item['listed']['status']),
                (item['verified']['price'], item['verified']['status'])}, f'Unexpected listed value: {code}'
        details = [r for r in db['details'] if _same(r, item)]
        if code == '356860':
            assert details and all(r['목표주가'] in (None, 56000) for r in details)
        else:
            assert len(details) == 1 and details[0]['목표주가'] == 8000
        assert not [r for r in sig['up'] + sig['down'] if _same(r, item) and
                    r['목표주가'] not in (item['listed']['price'], item['verified']['price'])]
        if code == '356860':
            # The business-list null target is superseded by the verified PDF.
            template = next((r for r in details if r['목표주가'] == 56000), details[0]).copy()
            template.update(목표주가=56000, 출처='메리츠증권 원문 확인', 원문URL=item['broker_pdf'])
            db['details'] = [r for r in db['details'] if not _same(r, item)] + [template]
            sig['up'] = [r for r in sig['up'] if not _same(r, item)] + [{**template,
                '구분': '목표주가 상향', '방향': 'UP', '목표주가변동률_pct': item['verified']['change_pct']}]
            sig['down'] = [r for r in sig['down'] if not _same(r, item)]
            template_daily = matched_daily[0].copy()
            template_daily.update(price=56000, previous_price=47000, status='목표주가 상향',
                source=item['broker_pdf'], comparison_verified=True, change_pct=item['verified']['change_pct'], validation_issue='')
        else:
            # The earlier 2026-10-30 cut remains untouched; this report says maintain.
            sig['down'] = [r for r in sig['down'] if not _same(r, item)]
            template_daily = matched_daily[0].copy()
            template_daily.update(price=8000, previous_price=8000, status='목표주가 유지',
                source=item['broker_pdf'], comparison_verified=True, validation_issue='')
        day['reports'] = [r for r in day['reports'] if not _same(r, item, True)]
        day['held_reports'] = [r for r in day['held_reports'] if not _same(r, item, True)]
        day['non_directional_reports'] = [r for r in day['non_directional_reports'] if not _same(r, item, True)]
        if code == '356860':
            day['reports'].append(template_daily)
        else:
            day['non_directional_reports'].append(template_daily)
        outcomes.append({'date': item['date'], 'code': code, 'status': template_daily['status'],
                         'price': template_daily['price'], 'broker_pdf_sha256': item['broker_pdf_sha256']})
    day.update(up=sum(r['status'] == '목표주가 상향' for r in day['reports']),
               down=sum(r['status'] == '목표주가 하향' for r in day['reports']),
               source_count=len(day['reports']) + len(day['held_reports']) + len(day['non_directional_reports']))
    db['summary'] = rebuild_summary(db['details'])
    db['meta'].update(detail_count=len(db['details']), summary_count=len(db['summary']))
    sig['meta'].update(up_signal_count=len(sig['up']), down_signal_count=len(sig['down']),
                       explicit_target_cut_count=sum(r['구분'] == '목표주가 하향' for r in sig['down']))
    for direction in ('up', 'down'):
        sig['meta'][direction + '_category_counts'] = dict(Counter(r['구분'] for r in sig[direction]))
    for row in before_details:
        if not (_same(row, items[0]) and row['목표주가'] is None):
            assert row in db['details'], 'Unrelated detail removed'
    for before, after in ((before_up, sig['up']), (before_down, sig['down'])):
        for row in before:
            if not (_same(row, items[0]) or _same(row, items[1])):
                assert row in after, 'Unrelated signal removed'
    for row in before_daily:
        if not any(_same(row, item, True) for item in items):
            assert row in day['reports'] + day['held_reports'] + day['non_directional_reports'], 'Unrelated daily row removed'
    assert len(db['details']) == len({dedupe_key(r) for r in db['details']})
    assert len(sig['up']) == len({dedupe_key(r) + (r['구분'],) for r in sig['up']})
    assert len(sig['down']) == len({dedupe_key(r) + (r['구분'],) for r in sig['down']})
    assert [r['목표주가'] for r in db['details'] if _same(r, items[0])] == [56000]
    assert len([r for r in sig['up'] if _same(r, items[0])]) == 1
    assert not [r for r in sig['down'] if any(_same(r, item) for item in items)]
    assert len([r for r in day['reports'] if _same(r, items[0], True)]) == 1
    assert len([r for r in day['non_directional_reports'] if _same(r, items[1], True)]) == 1
    return outcomes
