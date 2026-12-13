import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from social import score

def test_no_interests_remains_unknown():
    plan = {'guests':[{'id':'a','rsvp':'confirmed'},{'id':'b','rsvp':'confirmed'}], 'tables':[{'id':'t','chairs':[{'id':'1'},{'id':'2'}]}], 'approved':{'a':'1','b':'2'}}
    result = score(plan)
    assert result['socialScore'] is None
    assert result['guestFit']['a']['status'] == 'insufficient_evidence'

def test_shared_tags_produce_evidence_and_missing_profile_is_unknown():
    plan = {'guests':[{'id':'a','interests':['cricket','music']},{'id':'b','interests':['cricket']},{'id':'c'}], 'tables':[{'id':'t','chairs':[{'id':'1'},{'id':'2'},{'id':'3'}]}], 'approved':{'a':'1','b':'2','c':'3'}}
    result = score(plan)
    assert result['guestFit']['a']['sharedTags'] == ['cricket']
    assert result['guestFit']['a']['closestGuestId'] == 'b'
    assert result['guestFit']['c']['fit'] is None
