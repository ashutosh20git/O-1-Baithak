import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from venue_options import compare

def test_planner_confirmed_heater_option_is_evaluated_without_changing_original():
    plan = {'guests':[{'id':'g','name':'Dadi','rsvp':'confirmed','warmRequired':True}], 'tables':[{'id':'t','chairs':[{'id':'c','warm':True}]}], 'approved':{'g':'c'}, 'rules':[]}
    options = [{'label':'Heater failed', 'chairOverrides':[{'chairId':'c','warm':False}]}, {'label':'Confirmed spare heater', 'chairOverrides':[{'chairId':'c','warm':True}]}]
    result = compare(plan, options)
    assert result['options'][0]['label'] == 'Confirmed spare heater'
    assert result['options'][0]['tableMoves'] == 0
    assert result['options'][1]['status'] == 'infeasible'
    assert plan['tables'][0]['chairs'][0]['warm'] is True

def test_heater_failure_compares_actual_movement():
    plan = {'guests':[{'id':'a','name':'A','rsvp':'confirmed','warmRequired':True}, {'id':'b','name':'B','rsvp':'confirmed','warmRequired':True}], 'tables':[{'id':'t1','chairs':[{'id':'1','warm':True},{'id':'2','warm':True}]},{'id':'t2','chairs':[{'id':'3','warm':True},{'id':'4','warm':True}]}], 'approved':{'a':'1','b':'2'}, 'rules':[]}
    options = [{'label':'Heater failed', 'chairOverrides':[{'chairId':'1','warm':False},{'chairId':'2','warm':False}]}, {'label':'Confirmed spare heater', 'chairOverrides':[{'chairId':'1','warm':True},{'chairId':'2','warm':True}]}]
    results = compare(plan, options)['options']
    assert [(r['label'],r['tableMoves']) for r in results] == [('Confirmed spare heater',0), ('Heater failed',2)]
