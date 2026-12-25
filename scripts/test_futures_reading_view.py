import copy,json,tempfile,unittest
from pathlib import Path
from build_futures_reading_view import prepare,stage,safe_text,verify_files

ROOT=Path(__file__).resolve().parent.parent

class ReadingTests(unittest.TestCase):
    def setUp(self):
        self.h=json.loads((ROOT/'supply-zone/futures_price_history_F202703_20261224.json').read_text(encoding='utf-8'))
        self.ed={'as_of':self.h['as_of'],'futures_contract':self.h['contract'],'contract_code':self.h['code'],'current_price':self.h['bars'][-1]['close'],'generated_at':'2026-12-24T17:09:58.887779+09:00','data_validation':{'ready_for_editorial_review':True}}
    def test_missing_judgement_is_neutral_without_old_levels(self):
        a=prepare(self.ed,self.h);self.assertEqual(a['direction']['priority'],'withhold');self.assertEqual(a['levels'],[]);self.assertNotIn('778.35',a['direction']['summary'])
    def test_date_change_rejects_stale_history(self):
        ed=copy.deepcopy(self.ed);ed['as_of']='2026-12-28'
        with self.assertRaises(AssertionError):prepare(ed,self.h)
    def test_contract_change_rejects_other_contract(self):
        ed=copy.deepcopy(self.ed);ed['futures_contract']='F202706'
        with self.assertRaises(AssertionError):prepare(ed,self.h)
    def test_other_actual_source_date_keeps_no_direction(self):
        ed=copy.deepcopy(self.ed);h=copy.deepcopy(self.h);h['bars']=h['bars'][:-1];h['as_of']=ed['as_of']=h['bars'][-1]['date'];ed['current_price']=h['bars'][-1]['close']
        a=prepare(ed,h);self.assertEqual(a['as_of'],'2026-12-23');self.assertEqual(a['regular']['price'],790.2);self.assertEqual(a['levels'],[]);self.assertEqual(a['direction']['priority'],'withhold')
    def test_private_text_rejected_but_https_allowed(self):
        safe_text({'url':'https://example.com/'})
        for text in ['X:/fixture/file.json','X:\\fixture\\file.json','file:///private','https://api.telegram.org/botsecret']:
            with self.assertRaises(ValueError):safe_text(text)
    def test_output_manifest_hash_and_old_output_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            m=stage(self.ed,self.h,tmp);self.assertTrue(verify_files(m,self.ed,tmp));p=Path(tmp)/m['html']['file'];raw=p.read_bytes();stage(self.ed,self.h,tmp);self.assertEqual(p.read_bytes(),raw)
            p.write_bytes(raw+b' ')
            with self.assertRaises(AssertionError):verify_files(m,self.ed,tmp)
    def test_missing_bar_does_not_become_zero(self):
        h=copy.deepcopy(self.h);h['bars'][-1]['volume']=0
        with self.assertRaises(AssertionError):prepare(self.ed,h)
    def test_decimal_range_is_exact(self):
        a=prepare(self.ed,self.h);self.assertEqual(a['chart']['range_mean_display'],'24.09');self.assertEqual(a['chart']['range_count'],10)
    def test_new_judgement_can_change_priority(self):
        a=prepare(self.ed,self.h);a.pop('chart');a.pop('regular');a['direction']={'priority':'upper_test','label':'상단 재시험 우선','summary':'검증용 대안 입력'};a['period'].update(start='2026-12-28',end='2026-12-28')
        self.assertEqual(prepare(self.ed,self.h,a)['direction']['priority'],'upper_test')
    def test_conflicting_oi_is_excluded_from_direction(self):
        a=prepare(self.ed,self.h);a.pop('chart');a.pop('regular');a['options']={'expiries':[{'date':'2026-12-28','underlying':'KOSPI200_CASH','received_at':'test fixture','rows':[{'strike':800,'call':{'oi':12,'delta':12,'daily_volume':4,'status':'RETURNED_UNVERIFIED'},'put':{'oi':None,'status':'MISSING'}}]}]}
        result=prepare(self.ed,self.h,a)['options']['expiries'][0]['rows'][0];self.assertEqual(result['call']['status'],'EXCLUDED_CONFLICT');self.assertFalse(result['call']['usable_for_direction']);self.assertIsNone(result['put']['oi'])

if __name__=='__main__':unittest.main()
