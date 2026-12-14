"""Read or update Baithak's non-secret model routing using an AWS CLI profile."""
import argparse
import json
import re
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--profile', default='baithak')
parser.add_argument('--account', required=True)
parser.add_argument('--region', default='us-east-1')
parser.add_argument('--provider', choices=['gemini', 'bedrock'])
parser.add_argument('--primary')
parser.add_argument('--fallback')
args = parser.parse_args()


def aws(*command):
    return json.loads(subprocess.check_output(
        ['aws', *command, '--region', args.region, '--profile', args.profile, '--no-cli-pager', '--output', 'json']))


if aws('sts', 'get-caller-identity')['Account'] != args.account:
    parser.error('AWS account mismatch')
name = '/baithak/ai/routing'
current = aws('ssm', 'get-parameter', '--name', name)['Parameter']
print('Current version', current['Version'], current['Value'])
if args.primary or args.provider or args.fallback:
    if not args.primary or not args.provider:
        parser.error('Specify both --provider and --primary')
    pattern = r'gemini-[a-z0-9.-]+' if args.provider == 'gemini' else r'amazon\.nova-(lite|pro)-v1:0'
    if args.primary == args.fallback or any(not re.fullmatch(pattern, model)
                                           for model in (args.primary, args.fallback) if model):
        parser.error('Use distinct model IDs from the selected provider')
    value = json.dumps(dict(provider=args.provider, primary=args.primary, fallback=args.fallback))
    result = aws('ssm', 'put-parameter', '--name', name, '--value', value, '--type', 'String', '--overwrite')
    print('New version', result['Version'], value)
