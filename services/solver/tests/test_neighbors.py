import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from neighbors import audit

def test_row_finds_mutual_swap_and_obeys_pins():
    plan = {'guests':[{'id':g} for g in 'ABCD'], 'tables':[{'id':'t','topology':'path','chairs':[{'id':g} for g in '1234']}], 'approved':dict(zip('ABCD', '1234')), 'rules':[], 'neighborPreferences':[{'guestId':'B','neighborGuestId':'D','value':1},{'guestId':'C','neighborGuestId':'A','value':1}]}
    result = audit(plan)
    assert result['status'] == 'complete'
    assert any(set(s['guests']) == {'B','C'} for s in result['mutualSwaps'])
    plan['guests'][1]['pin'] = '2'
    assert not any(set(s['guests']) == {'B','C'} for s in audit(plan)['mutualSwaps'])

def test_no_preferences_is_unknown():
    assert audit({'guests':[],'tables':[]})['status'] == 'insufficient_evidence'
