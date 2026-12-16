"""Package event handlers with the same policy and chart checks used by the app."""
from pathlib import Path
from shutil import copyfile

if __name__ == '__main__':
    root = Path(__file__).resolve().parents[2]
    out = root / '.aws-sam' / 'shared'
    out.mkdir(parents=True, exist_ok=True)
    for source in ('infrastructure/drafts/events.py', 'infrastructure/drafts/permissions.py',
                   'config/rbac.json', 'services/solver/seating_rules.py'):
        copyfile(root / source, out / Path(source).name)
