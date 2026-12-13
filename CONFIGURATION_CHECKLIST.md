# Baithak configuration checklist

## Local development

- [ ] Use Node.js 22.13+, npm, Python 3.10+, and a running Floci instance on port 4566. The AWS CLI is useful for bucket setup. Install pytest separately to run the Python tests.
- [ ] Run the setup commands in [README.md](README.md). Keep the existing `apps/api/.env` if present. [The local example](apps/api/.env.example) contains dummy credentials for Floci only.
- [ ] Keep the Node API and Python solver pointed at the same bucket. The solver reads the process environment independently of the Node API.
- [ ] Open http://localhost:3000 using that exact origin. Allow microphone access in a supported browser for voice input. Typed input works without it.
- [ ] For a local smoke test, try the practice plan, then upload a synthetic guest list, preview it, generate and approve seating, and export CSV. Use the same browser and origin for stored drafts.

| Setting | Local value | Where it is read |
|---|---|---|
| PORT | 4000 | API |
| SOLVER_PORT | 5000 | Python server |
| ALLOWED_ORIGIN | http://localhost:3000 | Both servers |
| AWS_REGION | us-east-1 | Both servers |
| S3_BUCKET | baithak-documents-local | Both servers |
| S3_ENDPOINT | http://127.0.0.1:4566 | Both servers |
| S3_FORCE_PATH_STYLE | true | API |
| AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY | test, test | Floci only |
| NEXT_PUBLIC_INGESTION_URL | http://localhost:4000/api/documents | Web, full upload URL |
| NEXT_PUBLIC_SOLVER_URL | http://localhost:5000 | Web, base URL without trailing slash |

The web defaults need no file. Use `apps/web/.env.local` for local overrides. Rebuild after changing public URLs. Keep secrets out of all `NEXT_PUBLIC_*` values.

## Owner setup for a hosted version

- [ ] Choose the AWS account, region, budget alert, deployment identity and repository branch. Use temporary credentials for deployment and Lambda execution roles at runtime. Keep local credentials and endpoint overrides out of production.
- [ ] Install AWS SAM CLI for the existing [template](infrastructure/template.yaml). Use Docker for a Linux container build. See [build instructions](infrastructure/README.md). GNU Make is required for the ingestion build environment.
- [ ] Connect the repository to Amplify Hosting. Set `appRoot` and `AMPLIFY_MONOREPO_APP_ROOT` to `apps/web`. Use root build path `/`, install with `npm ci`, build with `npm run build -w @baithak/web`, and use `apps/web/.next` as the root-relative artifact directory. A custom domain is optional.
- [ ] Set SAM parameter `AllowedOrigin` to the exact HTTPS frontend origin without a trailing slash. Update it if the domain changes. The stack defines a private S3 bucket, so a separate pre-created production bucket is unnecessary.
- [ ] Set Amplify's `NEXT_PUBLIC_INGESTION_URL` to the stack's `IngestionUrl`. Set `NEXT_PUBLIC_SOLVER_URL` to the HTTPS base of the completed solver API, including any stage prefix, without a trailing slash. Rebuild the frontend.
- [ ] Choose who may access guest lists and how long uploaded files and proposals should be retained. Use synthetic data until the access controls and retention rules are implemented and tested.

## Optional AI interpretation

- [ ] Select an Amazon Bedrock model or inference profile supporting Converse in the intended region. Complete any provider access requirements, confirm invocation works, and grant the runtime role `bedrock:InvokeModel` for the selected resources. Inference profiles may require additional model permissions.
- [ ] Supply the ARN as SAM parameter `BedrockModelArn`. The template sets `BEDROCK_MODEL_ID` for the optional Lambda. Leave `BEDROCK_ENDPOINT` unset for the standard AWS endpoint.
- [ ] For local development, keep Bedrock disabled unless using a properly authenticated provider. The local solver installs dummy Floci credentials by default and shares the AWS credential chain across S3 and Bedrock. Setting a model ID alone will not enable real AWS inference. Separate these credential paths before mixing real Bedrock with Floci.
- [ ] Confirm that planners may send requirements and guest and table identifiers, names and families to the configured model. Test with synthetic names first.

## Engineering work before public use

- [ ] Expose and test POST routes `/api/solve`, `/api/social`, `/api/neighbor-audit`, and `/api/venue-options` with HTTPS and CORS. Preserve the current response contracts. Test the existing document, import and optional interpretation routes.
- [ ] If using the Step Functions worker, connect plan storage, execution start, proposal retrieval and review to the frontend. The current frontend calls the solver directly.
- [ ] Implement access controls, upload protection, rate limits, retention, and monitoring before accepting private guest data. The current RBAC JSON is inactive and there is no sign-in.
- [ ] Add server-side plan storage if users must reopen plans across devices or collaborate. Current planner drafts use browser storage.
- [ ] Validate the SAM build and deployed integration in a test environment, including Lambda timeouts and the 400-guest repair. See [implementation status](IMPLEMENTATION_STATUS.md) for wider product gaps.

## References

Follow the [Amplify monorepo guide](https://docs.aws.amazon.com/amplify/latest/userguide/monorepo-configuration.html), [Next.js environment guide](https://nextjs.org/docs/app/guides/environment-variables), [Lambda permissions guide](https://docs.aws.amazon.com/lambda/latest/dg/lambda-permissions.html), and [Bedrock model access guide](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html).
