"""A small Amazon States Language interpreter for offline tests. Test harness only, never product code.

Covers what the seating workflow uses: Task, Fail, Succeed and Pass states; Parameters with ".$" paths
(including "$$" context paths); OutputPath and ResultPath (including null); Retry with ErrorEquals,
MaxAttempts, IntervalSeconds and BackoffRate (waits are recorded, not slept); and Catch.
"""
import copy


class TaskError(Exception):
    """A task failure carrying the error name Step Functions would see."""

    def __init__(self, error, cause=''):
        super().__init__(cause or error)
        self.error, self.cause = error, cause


def _get(path, data, context):
    if path == '$':
        return data
    root, rest = (context, path[3:]) if path.startswith('$$.') else (data, path[2:])
    for part in rest.split('.'):
        root = root[part]
    return root


def _params(template, data, context):
    if isinstance(template, dict):
        return {(k[:-2] if k.endswith('.$') else k): (_get(v, data, context) if k.endswith('.$') else _params(v, data, context))
                for k, v in template.items()}
    if isinstance(template, list):
        return [_params(v, data, context) for v in template]
    return template


def _put(path, data, value):
    if path is None:
        return data
    if path == '$':
        return value
    data = copy.deepcopy(data)
    node, parts = data, path[2:].split('.')
    for part in parts[:-1]:
        node = node.setdefault(part, {})
    node[parts[-1]] = value
    return data


def _matches(names, error):
    return error in names or ('States.ALL' in names) or (error.startswith('States.') and 'States.TaskFailed' in names)


def run(definition, data, tasks, execution='exec-1'):
    """tasks maps a Resource to a callable(parameters). Returns (status, output_or_error, trace)."""
    context = {'Execution': {'Id': execution}}
    trace, state = [], definition['StartAt']
    while True:
        spec = definition['States'][state]
        kind = spec['Type']
        if kind == 'Fail':
            trace.append((state, 'fail'))
            return 'FAILED', {'Error': spec.get('Error'), 'Cause': spec.get('Cause')}, trace
        if kind == 'Succeed':
            trace.append((state, 'succeed'))
            return 'SUCCEEDED', data, trace
        if kind == 'Pass':
            data = _put(spec.get('ResultPath', '$'), data, spec.get('Result', data))
        elif kind == 'Task':
            params = _params(spec.get('Parameters', data), data, context)
            attempts = {i: 0 for i, _ in enumerate(spec.get('Retry', []))}
            while True:
                try:
                    result = tasks[spec['Resource']](params)
                    trace.append((state, 'ok'))
                    break
                except TaskError as exc:
                    trace.append((state, exc.error))
                    retrier = next((i for i, r in enumerate(spec.get('Retry', [])) if _matches(r['ErrorEquals'], exc.error)), None)
                    if retrier is not None:
                        rule = spec['Retry'][retrier]
                        if attempts[retrier] < rule.get('MaxAttempts', 3):
                            wait = rule.get('IntervalSeconds', 1) * rule.get('BackoffRate', 2.0) ** attempts[retrier]
                            attempts[retrier] += 1
                            trace.append((state, f'wait {wait:g}s'))
                            continue
                    catcher = next((c for c in spec.get('Catch', []) if _matches(c['ErrorEquals'], exc.error)), None)
                    if catcher is None:
                        return 'FAILED', {'Error': exc.error, 'Cause': exc.cause}, trace
                    data = _put(catcher.get('ResultPath', '$'), data, {'Error': exc.error, 'Cause': exc.cause})
                    state = catcher['Next']
                    break
            if trace[-1][1] != 'ok':  # caught: go to the catcher's next state
                continue
            data = _put(spec.get('ResultPath', '$'), data, result)
            if spec.get('OutputPath'):
                data = _get(spec['OutputPath'], data, context)
        else:
            raise NotImplementedError(kind)
        if spec.get('End'):
            return 'SUCCEEDED', data, trace
        state = spec['Next']
