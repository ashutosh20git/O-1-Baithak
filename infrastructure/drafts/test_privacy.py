"""Ledger H12, H13, G01, E16: role projections never carry private data at any depth.

Every private value below contains the marker SECRET. Each role and report audience must
receive none of them, while still receiving the operational fields it needs.
"""
import copy
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from permissions import AUDIENCES, apply_family, projection  # noqa: E402

ROLES = ('owner', 'planner', 'family_editor', 'coordinator', 'venue_viewer')


def room():
    return [dict(id='t1', name='Table 1', notes='SECRET table note', chairs=[
        dict(id='c1', label='1', warm=True, notes='SECRET chair'), dict(id='c2', label='2'),
        dict(id='c3', label='3'), dict(id='c4', label='4')]),
            dict(id='t2', name='Table 2', chairs=[dict(id='c5', label='1'), dict(id='c6', label='2')])]


def guests(meal):
    return [
        dict(id='g1', name='Ria', rsvp='confirmed', meal=meal, side='bride', relation='cousin', age=31,
             notes='SECRET planner note', portalToken='SECRET-token-1', phone='SECRET phone',
             privateNotes={'deep': ['SECRET nested']}, dietary={'unexpected': 'SECRET dict'},
             interests=['cricket'], conflicts=[{'with': 'g2', 'why': 'SECRET feud'}]),
        dict(id='g2', name='Arjun', rsvp='confirmed', meal='veg', notes='SECRET 2', portalToken='SECRET-token-2'),
        dict(id='g3', name='Meera', rsvp='confirmed', meal='jain', role='grandparent'),
    ]


def plan():
    approved = dict(id='p', revision=3, name='Approved dinner', guests=guests('salad'), tables=room(),
                    assignments={'g1': 'c1', 'g2': 'c5', 'g3': 'c3'}, rules=[], amenities=[],
                    venue=dict(name='Hall', widthMetres=10, heightMetres=8),
                    chat={'turns': [{'text': 'SECRET approved chat'}]}, notes='SECRET approved notes')
    draft = dict(copy.deepcopy(approved), revision=5, name='Draft dinner', guests=guests('rice'),
                 assignments={'g1': 'c4', 'g2': 'c5', 'g3': 'c3'})
    draft['guests'][2].update(attendance='present', present=True, attendanceUpdatedAt=99)
    draft['guests'].append(dict(id='g4', name='Walk-in', rsvp='confirmed', attendance='present', present=True))
    draft.update(
        approvedSnapshot=approved, approvedRevision=3, approved=dict(approved['assignments']),
        rules=[dict(id='r1', type='separate', guests=['g1'], others=['g2'], mandatory=True,
                    text='Keep sides apart', reason='SECRET rule reason', status='applied')],
        groups=['Bride side'], chat={'turns': [{'text': 'SECRET chat turn'}],
                                     'document': {'guests': [{'name': 'SECRET doc row'}]}},
        pendingReview={'proposal': 'SECRET proposal'}, documents=[{'name': 'SECRET doc'}],
        history=[{'text': 'SECRET history'}], activity=[{'text': 'SECRET activity'}],
        references=[{'excerpt': 'SECRET reference'}], neighborPreferences=[
            {'guestId': 'g1', 'neighborGuestId': 'g2', 'weight': -1, 'reason': 'SECRET pref'}],
        portal={'secret': 'SECRET portal secret', 'key': 'k'}, graph={'nodes': ['SECRET graph']},
        notes='SECRET plan notes')
    return draft


def leaks(value):
    return 'SECRET' in json.dumps(value, ensure_ascii=False)


@pytest.mark.parametrize('role', ROLES)
def test_no_private_value_reaches_restricted_roles(role):
    view = projection(plan(), role)
    if role in ('owner', 'planner'):
        assert view['notes'] == 'SECRET plan notes'  # Editors see the whole plan.
        return
    assert not leaks(view), role
    for key in ('chat', 'pendingReview', 'documents', 'history', 'activity', 'references',
                'portal', 'graph', 'neighborPreferences', 'notes', 'approvedSnapshot'):
        assert key not in view


@pytest.mark.parametrize('role', ROLES)
def test_every_allowed_report_audience_is_private(role):
    for audience in AUDIENCES[role]:
        if audience == 'planner':
            continue  # Planner reports are only for roles with private notes.
        view = projection(plan(), role, audience)
        assert not leaks(view), (role, audience)
        # Reports always come from the approved revision.
        assert view['revision'] == 3 and view['name'] == 'Approved dinner'
        if audience == 'guest':
            assert all(set(g) <= {'id', 'name', 'type', 'seat'} for g in view['guests'])


def test_coordinator_reads_the_approved_chart_with_live_attendance():
    view = projection(plan(), 'coordinator')
    assert view['seatingSource'] == 'approved' and view['revision'] == 3
    assert view['assignments']['g1'] == 'c1'  # Not the draft's c4.
    meera = next(g for g in view['guests'] if g['id'] == 'g3')
    assert meera['present'] is True and meera['attendance'] == 'present'
    walk_in = next(g for g in view['guests'] if g['id'] == 'g4')
    assert walk_in['seat'] is None and walk_in['present'] is True
    assert 'rules' not in view


def test_coordinator_without_approval_sees_a_labelled_draft():
    draft = plan()
    for key in ('approvedSnapshot', 'approvedRevision', 'approved'):
        draft.pop(key)
    assert projection(draft, 'coordinator')['seatingSource'] == 'draft'


def test_family_editor_sees_both_sides_and_keeps_hidden_rule_fields():
    source = plan()
    view = projection(source, 'family_editor')
    rule = view['rules'][0]
    assert rule['guests'] == ['g1'] and rule['others'] == ['g2']
    assert view['guests'][0]['side'] == 'bride' and view['guests'][0]['age'] == 31
    # Saving the projection back must keep both sides and the planner's private reason.
    apply_family(source, {'rules': view['rules'], 'guests': [
        {k: v for k, v in g.items() if k not in ('seat', 'interests', 'favorites')} for g in view['guests']]})
    saved = source['rules'][0]
    assert saved['others'] == ['g2'] and saved['reason'] == 'SECRET rule reason'
    assert source['guests'][0]['notes'] == 'SECRET planner note'  # Private guest data survives.
    assert source['guests'][0]['portalToken'] == 'SECRET-token-1'


def test_family_editor_cannot_widen_access_through_a_patch():
    for patch in ({'notes': 'x'}, {'portal': {}}, {'approvedSnapshot': {}}, {'chat': {}}):
        with pytest.raises(ValueError):
            apply_family(plan(), patch)
    with pytest.raises(ValueError):
        apply_family(plan(), {'guests': [{'id': 'g1', 'name': 'Ria', 'rsvp': 'confirmed', 'age': 'old'}]})
