# AWS and Floci

The SAM template defines an invite-only Cognito pool and authenticated HTTP routes for document upload, import, solve, social scoring, neighbor audit, venue options and optional Bedrock interpretation. Upload and import derive the S3 prefix from the signed-in user's subject. The hosted planner calls the solver synchronously. The separate Step Functions worker consumes an S3 plan reference and writes an S3 proposal. The planner does not yet start executions or retrieve those proposals. Local development continues to use Floci without Cognito.

## Hosted deployment

### Guest and staff links

Deploy the API before publishing the static site. The build uses `NEXT_PUBLIC_PORTAL_URL` from the stack's `SolverUrl`. Local development uses the Next.js proxy instead. Publishing and inbox reads require a planner session and the wedding secret. Guests and staff can open their individual links without signing in. Anyone with a link can use it, so keep invitation URLs, QR codes, staff links and photo URLs private.

The portal Lambda stores a compressed snapshot and replies in `portal/<key>/record.gz` and photos in `portal/<key>/photos/` in the private document bucket. Conditional writes protect concurrent replies. Include these objects in retention and deletion procedures. Large snapshots and inboxes must fit the synchronous Lambda payload limit, including JSON encoding and the API envelope.

### Guest graphs and model usage

On a successful import the import function writes an encrypted JSON graph under `graphs/<subject>/<graphKey>.json` in the existing document bucket. The API derives the subject from the authenticated request and only accepts a 32-character hexadecimal key. Local Floci uses `graphs/local/` and has no user isolation. Apply any retention or erasure policy to both source documents and graphs. Uploads and graphs persist when the user closes the tab. A graph write at import and graph reads during chat add storage and request costs.

Both interpretation paths check scope before invoking a provider. Roster queries and common edits return immediately. For advanced requests the hosted API uses a conditional counter in the existing jobs table to allow up to 12 jobs per account per calendar minute, shared by chat and manual suggestions. Local development shares one in-process allowance. This limits request frequency, not total spend. Fallback attempts can add cost. The hosted worker receives a selected roster for chat, and has no graph read permission. The manual planner still sends its explicitly reviewed roster.

### Switching the hosted model

The hosted planner reads the provider and model IDs through its authenticated API before asking for confirmation. The API reads the SSM String `/baithak/ai/routing` again before queuing a job. Each job keeps those settings. No rebuild is needed to change the next request. Only the interpretation worker reads the SSM SecureString `/baithak/ai/gemini-key`. Never put credentials in the routing parameter or frontend.

Run these commands from the repository root. The first shows the active configuration. The second sets or restores the tested default. Replace the primary ID to try another compatible Gemini text model after verifying access with synthetic data.

```powershell
python infrastructure/switch-model.py --account 387362989463
python infrastructure/switch-model.py --account 387362989463 --provider gemini --primary gemini-4-hydrogen --fallback gemini-3.5-flash-lite
```

After verifying regional Bedrock access to Nova Pro and Nova Lite, the equivalent command is below. Omit the fallback if only Pro works. The switch changes all users' subsequent requests and does not grant model access.

```powershell
python infrastructure/switch-model.py --account 387362989463 --provider bedrock --primary amazon.nova-pro-v1:0 --fallback amazon.nova-lite-v1:0
```

The planner asks before sending instructions, guest identifiers, names, families, table identifiers and table names. The worker tries the fallback within the same provider if the first call fails or returns unreadable output. Suggestions require review. Results expire after 15 minutes and DynamoDB TTL removes them asynchronously. A timeout or failed call can still incur charges. For local Gemini testing set `GEMINI_MODEL_ID` and `GEMINI_API_KEY` in the solver process and `NEXT_PUBLIC_AI_PROVIDER=gemini` in the frontend build. Local calls use one model synchronously.

### AWS resources

The Sharing panel uses `/api/events`. DynamoDB tracks membership, versions and history. Compressed plan snapshots live in S3. A conditional version check rejects conflicting saves. Owners and planners can reopen pending proposals. Family or attendance edits invalidate pending seating. Venue staff see the approved chart only. A one-use ticket connects the WebSocket, with periodic refresh as a fallback. Local drafts stay on the device until shared. The older single-draft API is separate.

Pass `-QlooKeyParameter` with the path of a SecureString to enable optional favourite matching. The local solver accepts `QLOO_API_KEY`. Manual tags, seating and swap audits work without a Qloo key.

The hosting prerequisites are defined in `infrastructure/hosting.yaml`. Deploy it as a separate stack called `baithak-hosting` with the same profile and region. Use its ArtifactBucket, Repository and AmplifyAppId outputs below. The API error and workflow failure alarms are visible in CloudWatch. Alert delivery requires a separate notification destination.

Use AWS CLI v2, Docker with Linux containers, Node 22, npm and Python from the repository root. Run npm ci first. Provision a dedicated private artifact bucket, ECR repository and manual Amplify WEB app with a branch in the target account and region. Use an authenticated deployment profile. The following command uploads artifacts, creates or updates the baithak stack and publishes the static site. AWS usage can incur charges.

```powershell
powershell -NoProfile -File infrastructure/deploy.ps1 -Account <account-id> -Region <region> -ProfileName <profile> -ArtifactBucket <bucket> -Repository <ecr-name> -AmplifyAppId <app-id> -Branch main
```

The script packages the staged Lambda functions and builds a Linux amd64 solver image. It uses CloudFormation's SAM transform. SAM CLI and Make are unnecessary for this path. The script sets the public API and Cognito build variables from the stack outputs. The optional BedrockModelArn argument needs model access in the target region. Inference profiles can require additional underlying model permissions. Invite users through Cognito after deployment. Test login, logout, anonymous rejection, cross-user isolation, upload, import and the practice solve with synthetic data before using real guest information. Review retention, alarms and budget alerts separately.

To check the local Floci instance on port 4566, run `powershell -ExecutionPolicy Bypass -File infrastructure/test-floci.ps1` from the project root. The script creates and executes a uniquely named local Step Functions connectivity test. It uses dummy credentials, refuses non-local endpoints and leaves the test state machine in Floci for inspection. This is a connectivity check, not a seating solver.
