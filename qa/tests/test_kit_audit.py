"""qa/baseline-366.json, which the verifier reports against, must equal the kit's audit-366.json."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CODES = {'PRESENT': 'P', 'PARTIAL': 'L', 'MISSING': 'M', 'NOT APPLICABLE': 'X', 'UNVERIFIED': 'U'}


def test_baseline_matches_the_original_366_check_audit():
    audit = json.loads((ROOT / 'qa' / 'fixtures' / 'kit' / 'audit-366.json').read_text())
    ours = json.loads((ROOT / 'qa' / 'baseline-366.json').read_text())
    assert [(x['id'], x['module'], x['check'], CODES[x['baseline']]) for x in audit] == \
        [(x['id'], x['module'], x['name'], x['baseline']) for x in ours]
    assert len(audit) == 366 and len({x['id'] for x in audit}) == 366
