param(
  [Parameter(Mandatory)][ValidatePattern('^\d{12}$')][string]$Account,
  [Parameter(Mandatory)][string]$Region,
  [Parameter(Mandatory)][string]$ProfileName,
  [Parameter(Mandatory)][string]$ArtifactBucket,
  [Parameter(Mandatory)][string]$Repository,
  [Parameter(Mandatory)][string]$AmplifyAppId,
  [string]$Branch = 'main',
  [string]$BedrockModelArn,
  [ValidatePattern('^/[a-zA-Z0-9_./-]+$')][string]$QlooKeyParameter,
  [string]$LocalImage,
  [string]$PublishedImage,
  [switch]$WebOnly
)
$ErrorActionPreference = 'Stop'
function Invoke-BaithakAws {
  $result = & aws @args --region $Region --profile $ProfileName --no-cli-pager --output json
  if ($LASTEXITCODE) { throw "AWS command failed for $($args[0]) $($args[1])" }
  if ($result) { $result | ConvertFrom-Json }
}
function Assert-BaithakSuccess {
  if ($LASTEXITCODE) { throw "Build or deployment failed with exit code $LASTEXITCODE" }
}
Push-Location "$PSScriptRoot/.."
try {
  $identity = Invoke-BaithakAws sts get-caller-identity
  if ($identity.Account -ne $Account) { throw 'Unexpected AWS account' }
  $app = (Invoke-BaithakAws amplify get-app --app-id $AmplifyAppId).app
  if ($app.repository -or $app.platform -ne 'WEB') { throw 'Expected a manually deployed static Amplify app' }
  $null = Invoke-BaithakAws amplify get-branch --app-id $AmplifyAppId --branch-name $Branch
  $origin = "https://$Branch.$($app.defaultDomain)"
  $null = Invoke-BaithakAws s3api head-bucket --bucket $ArtifactBucket --expected-bucket-owner $Account
  $repo = (Invoke-BaithakAws ecr describe-repositories --repository-names $Repository).repositories[0].repositoryUri
  $registry = $repo.Split('/')[0]
  $tag = [guid]::NewGuid().ToString('N')
  if (!$WebOnly) {
  $image = "${repo}:$tag"
  node infrastructure/build-ingestion.mjs .aws-sam/ingestion
  Assert-BaithakSuccess
  python infrastructure/drafts/build.py
  Assert-BaithakSuccess
  if ($PublishedImage) {
    if (!$PublishedImage.StartsWith("${repo}:")) { throw 'Unexpected repository' }
    $image = $PublishedImage
  } else {
  if ($LocalImage) { docker tag $LocalImage $image }
  else { docker build --platform linux/amd64 --provenance=false -t $image -f infrastructure/solver.Dockerfile services/solver }
  Assert-BaithakSuccess
  aws ecr get-login-password --region $Region --profile $ProfileName | docker login --username AWS --password-stdin $registry
  Assert-BaithakSuccess
  try {
    docker push $image
    Assert-BaithakSuccess
  } finally { docker logout $registry }
  }
  $cli = @('--region',$Region,'--profile',$ProfileName,'--no-cli-pager')
  aws cloudformation package @cli --template-file infrastructure/template.yaml --s3-bucket $ArtifactBucket --s3-prefix baithak --output-template-file .aws-sam/cloud.yaml
  Assert-BaithakSuccess
  $parameters = @("AllowedOrigin=$origin","SolverImage=$image")
  if ($BedrockModelArn) { $parameters += "BedrockModelArn=$BedrockModelArn" }
  if ($QlooKeyParameter) { $parameters += "QlooKeyParameter=$QlooKeyParameter" }
  aws cloudformation deploy @cli --template-file .aws-sam/cloud.yaml --stack-name baithak --capabilities CAPABILITY_IAM --parameter-overrides @parameters --no-fail-on-empty-changeset
  Assert-BaithakSuccess
  }
  $values = @{}
  (Invoke-BaithakAws cloudformation describe-stacks --stack-name baithak).Stacks[0].Outputs | ForEach-Object {
    $values[$_.OutputKey] = $_.OutputValue
  }
  foreach ($key in 'Issuer','ClientId','LoginDomain','IngestionUrl','SolverUrl') {
    if (!$values[$key]) { throw "Missing stack output $key" }
  }
  $env:BAITHAK_STATIC = '1'
  $env:NEXT_PUBLIC_COGNITO_ISSUER = $values.Issuer
  $env:NEXT_PUBLIC_COGNITO_CLIENT = $values.ClientId
  $env:NEXT_PUBLIC_COGNITO_DOMAIN = $values.LoginDomain
  $env:NEXT_PUBLIC_INGESTION_URL = $values.IngestionUrl
  $env:NEXT_PUBLIC_SOLVER_URL = $values.SolverUrl
  $env:NEXT_PUBLIC_PORTAL_URL = $values.SolverUrl
  npm.cmd run build -w @baithak/web
  Assert-BaithakSuccess
  $zip = ".aws-sam/$tag.zip"
  python -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', 'apps/web/out')" ".aws-sam/$tag"
  Assert-BaithakSuccess
  $job = Invoke-BaithakAws amplify create-deployment --app-id $AmplifyAppId --branch-name $Branch
  Invoke-RestMethod -Method Put -Uri $job.zipUploadUrl -InFile $zip -ContentType 'application/zip' | Out-Null
  $null = Invoke-BaithakAws amplify start-deployment --app-id $AmplifyAppId --branch-name $Branch --job-id $job.jobId
  do {
    Start-Sleep -Seconds 10
    $status = (Invoke-BaithakAws amplify get-job --app-id $AmplifyAppId --branch-name $Branch --job-id $job.jobId).job.summary.status
  } while ($status -in 'PENDING','PROVISIONING','RUNNING','CREATED')
  if ($status -ne 'SUCCEED') { throw "Amplify job ended in $status" }
  Write-Output "Hosted at $origin with user pool $($values.PoolId)"
} finally { Pop-Location }
