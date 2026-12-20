"""Environment validation: every variable a deployed Python handler requires is defined for that function.

Starting from the handler named in infrastructure/template.yaml, the check follows calls inside the module
and collects os.environ['X'] reads (which raise when unset). os.environ.get(...) reads have defaults and
are reported separately. Static analysis of the source; nothing is deployed or invoked.
"""
import ast
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SYSTEM = '/usr/bin/python3'


@pytest.fixture(scope='module')
def template():
    probe = subprocess.run([SYSTEM, '-c', 'import yaml'], capture_output=True) if shutil.which(SYSTEM) else None
    if probe is None or probe.returncode:
        pytest.skip('Reading the template needs an interpreter with PyYAML; none is installed here.')
    out = subprocess.run([SYSTEM, str(ROOT / 'qa' / 'scripts' / 'template_json.py'), str(ROOT / 'infrastructure' / 'template.yaml')],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def reads(path, entry):
    """Required and optional environment reads reachable from function `entry` within one module."""
    tree = ast.parse(path.read_text())
    functions = {n.name: n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
    required, optional, seen, todo = set(), set(), set(), [entry]
    environ = lambda n: isinstance(n, ast.Attribute) and n.attr == 'environ'  # noqa: E731
    while todo:
        name = todo.pop()
        if name in seen or name not in functions:
            continue
        seen.add(name)
        for node in ast.walk(functions[name]):
            if isinstance(node, ast.Subscript) and environ(node.value) and isinstance(node.slice, ast.Constant):
                required.add(node.slice.value)
            elif (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == 'get'
                  and environ(node.func.value) and node.args and isinstance(node.args[0], ast.Constant)):
                optional.add(node.args[0].value)
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                todo.append(node.func.id)
    return required, optional


def python_handlers(template):
    env0 = template.get('Globals', {}).get('Function', {}).get('Environment', {}).get('Variables', {})
    for name, resource in template['Resources'].items():
        props = resource['Properties']
        if resource['Type'] != 'AWS::Serverless::Function':
            continue
        handler = props.get('Handler') or (props.get('ImageConfig', {}).get('Command') or [None])[0]
        code = props.get('CodeUri')
        if props.get('PackageType') == 'Image' or props.get('ImageUri'):
            base = ROOT / 'services' / 'solver'
            handler = handler or 'lambda_handler.handler'
        elif code and not code.startswith('../.aws-sam'):
            base = (ROOT / 'infrastructure' / code).resolve()
        else:
            continue  # Node functions are built into .aws-sam; see the Node check below
        module, function = handler.rsplit('.', 1)
        yield name, base / (module + '.py'), function, {**env0, **props.get('Environment', {}).get('Variables', {})}


def test_every_required_variable_is_defined_for_its_function(template):
    checked, missing = [], []
    for name, path, function, env in python_handlers(template):
        required, _ = reads(path, function)
        checked.append(name)
        missing += [f'{name} needs {var}' for var in sorted(required - set(env))]
    assert len(checked) >= 6
    assert missing == []


def test_the_check_finds_a_missing_variable():
    # The analysis itself: a handler that reads an unset variable through a helper is caught.
    sample = ROOT / 'qa' / 'results' / 'config-sample.py'
    sample.parent.mkdir(exist_ok=True)
    sample.write_text("import os\ndef helper():\n    return os.environ['NEEDED']\n"
                      "def handler(e, c):\n    os.environ.get('OPTIONAL')\n    return helper()\n")
    assert reads(sample, 'handler') == ({'NEEDED'}, {'OPTIONAL'})
    sample.unlink()


def test_node_functions_read_only_what_they_are_given(template):
    import re
    sources = {'IngestionFunction': ['apps/api/lambda.js', 'apps/api/server.js', 'apps/api/portal.js'],
               'PortalFunction': ['apps/api/portal-lambda.js', 'apps/api/portal.js']}
    env0 = template.get('Globals', {}).get('Function', {}).get('Environment', {}).get('Variables', {})
    for name, files in sources.items():
        env = {**env0, **template['Resources'][name]['Properties'].get('Environment', {}).get('Variables', {})}
        for f in files:
            path = ROOT / f
            if not path.exists():
                continue
            # A read with a fallback ("process.env.X || ...", "?? ...") is optional.
            text = path.read_text()
            required = {m.group(1) for m in re.finditer(r'process\.env\.([A-Z_]+)\b(?!\s*(?:\|\||\?\?))', text)}
            optional_ok = {'NODE_ENV', 'PORT', 'AWS_REGION', 'AWS_LAMBDA_FUNCTION_NAME'}
            assert required - set(env) - optional_ok == set(), (name, f, required - set(env))
