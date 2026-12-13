param([string]$Endpoint = 'http://127.0.0.1:4566', [string]$Region = 'us-east-1')
$ErrorActionPreference = 'Stop'
if ($Endpoint -notin @('http://127.0.0.1:4566', 'http://localhost:4566')) { throw 'This smoke test only targets the local Floci endpoint on port 4566.' }
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) { throw 'Install AWS CLI v2 first.' }
$env:AWS_ACCESS_KEY_ID = 'test'
$env:AWS_SECRET_ACCESS_KEY = 'test'
$env:AWS_EC2_METADATA_DISABLED = 'true'
$env:AWS_DEFAULT_REGION = $Region
$name = 'shaadi-connectivity-' + [Guid]::NewGuid().ToString('N').Substring(0, 12)
$definition = 'file://' + (Join-Path $PSScriptRoot 'floci-workflow.json').Replace('\', '/')
$created = aws --endpoint-url $Endpoint --region $Region stepfunctions create-state-machine --name $name --definition $definition --role-arn "arn:aws:iam::000000000000:role/floci-placeholder" --type STANDARD --output json --no-cli-pager | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $created.stateMachineArn) { throw 'Could not create the local Step Functions smoke test.' }
$started = aws --endpoint-url $Endpoint --region $Region stepfunctions start-execution --state-machine-arn $created.stateMachineArn --input '{}' --output json --no-cli-pager | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $started.executionArn) { throw 'Could not start the local smoke test.' }
for ($i = 0; $i -lt 20; $i++) {
  $execution = aws --endpoint-url $Endpoint --region $Region stepfunctions describe-execution --execution-arn $started.executionArn --output json --no-cli-pager | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the local smoke test.' }
  if ($execution.status -eq 'SUCCEEDED') {
    Write-Host "Floci Step Functions execution succeeded: $($execution.executionArn)"
    Write-Host "Output: $($execution.output)"
    exit 0
  }
  if ($execution.status -ne 'RUNNING') { throw "Local smoke test failed: $($execution.status)" }
  Start-Sleep -Milliseconds 500
}
throw 'Local smoke test did not finish within the timeout.'
