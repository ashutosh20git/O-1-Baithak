import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak.commands import parse  # noqa: E402

GUESTS = [{'id': 'a', 'name': 'Riya Sharma'}, {'id': 'b', 'name': 'Nitin Sharma'}]


def updates(text):
    return parse(text, GUESTS).get('guestUpdates')


def test_chat_messages_about_coming_become_rsvp_updates_for_review():
    assert updates('Riya Sharma is not coming') == [{'guestId': 'a', 'rsvp': 'declined'}]
    assert updates('Riya Sharma cannot make it, sorry') == [{'guestId': 'a', 'rsvp': 'declined'}]
    assert updates('Riya Sharma nahi aa payegi') == [{'guestId': 'a', 'rsvp': 'declined'}]
    assert updates('रिया शर्मा नहीं आ पाएगी') == [{'guestId': 'a', 'rsvp': 'declined'}]
    assert updates('Nitin Sharma will come') == [{'guestId': 'b', 'rsvp': 'confirmed'}]
    assert updates('Nitin Sharma aa rahe hain') == [{'guestId': 'b', 'rsvp': 'confirmed'}]


def test_seating_instructions_are_not_read_as_rsvps():
    out = parse('Keep Riya Sharma and Nitin Sharma together', GUESTS)
    assert 'guestUpdates' not in out and out['rules'][0]['type'] == 'together'
