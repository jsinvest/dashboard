"""Regression checks for general report ingestion and fail-closed source coverage."""
import unittest
from collect_hankyung_daily import parse, verify_coverage
from update_report_dashboard import rebuild_summary, dedupe_key

URL='https://consensus.hankyung.com/analysis/list?skinType=business&sdate=2026-12-11&edate=2026-12-11&now_page=1'
def source(price='110,000',code='000100'):
    return f'''<input name="sdate" value="2026-12-11"><input name="edate" value="2026-12-11">
    <table><thead><tr><th>작성일 적정가격 투자의견 제공출처</th></tr></thead><tbody><tr>
    <td>2026-12-11</td><td><a href="/analysis/downpdf?report_idx=1">유한양행({code}) 일반 리포트</a></td>
    <td>{price}</td><td>Buy</td><td>작성자</td><td>증권사</td><td></td><td></td><td></td>
    </tr></tbody></table><div class="paging"><span>1</span></div>'''

class RefreshTests(unittest.TestCase):
    def test_general_report_needs_no_upgrade(self):
        rows,_=parse(source(),'2026-12-11','business',URL)
        self.assertEqual(rows[0]['price'],110000)
        self.assertEqual(rows[0]['status'],'기업 리포트')
        self.assertEqual(rows[0]['validation_issue'],'')

    def test_only_listed_hover_summary_is_used(self):
        html=source().replace('</a>', '</a><div class="layerPop"><ul><li>첫째 내용</li><li>둘째 &amp; 내용</li></ul></div>')
        rows,_=parse(html,'2026-12-11','business',URL)
        self.assertEqual(rows[0]['summary'],'첫째 내용 · 둘째 & 내용')
        empty,_=parse(source(),'2026-12-11','business',URL)
        self.assertEqual(empty[0]['summary'],'한경 컨센서스 목록 내용 미제공')

    def test_missing_price_is_not_zero_or_a_signal(self):
        rows,_=parse(source('0'),'2026-12-11','business',URL)
        self.assertIsNone(rows[0]['price'])
        self.assertEqual(rows[0]['status'],'기업 리포트')

    def test_non_numeric_code_is_explicitly_held(self):
        rows,_=parse(source('0','0017J0'),'2026-12-11','business',URL)
        self.assertTrue(rows[0]['validation_issue'])

    def test_bad_date_and_page_fail(self):
        for html in [source().replace('2026-12-11','2026-12-10'),source().replace('<span>1','<span>2')]:
            with self.assertRaises(ValueError):parse(html,'2026-12-11','business',URL)

    def test_empty_or_malformed_response_is_not_zero_reports(self):
        with self.assertRaises(ValueError):parse('<html>maintenance</html>','2026-12-11','business',URL)

    def test_missing_general_source_fails_gate(self):
        with self.assertRaises(ValueError):verify_coverage([],['2026-12-11'],['2026-12-11','2026-12-11'])

    def test_lower_and_missing_target_refresh_latest_without_erasing_high(self):
        old={'날짜':'2026-11-11','종목코드':'000100','종목명':'유한양행','목표주가':120000,'제목':'이전','기관':'증권사'}
        new={**old,'날짜':'2026-12-11','목표주가':110000,'제목':'신규'}
        summary=rebuild_summary([old,new])[0]
        self.assertEqual((summary['최고목표주가'],summary['최근날짜'],summary['최근목표주가']),(120000,'2026-12-11',110000))
        new['목표주가']=None
        self.assertIsNone(rebuild_summary([old,new])[0]['최근목표주가'])
        self.assertEqual(len({dedupe_key(old),dedupe_key(new),dedupe_key(new)}),2)

if __name__=='__main__':unittest.main()
