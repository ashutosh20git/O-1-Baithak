# AWS and Floci

The SAM template defines a document upload Lambda, import Lambda, optional Bedrock interpretation Lambda, private encrypted S3 bucket, and a Step Functions worker for seating. The workflow worker consumes an opaque S3 plan reference and writes an S3 proposal, so guest data does not travel in the state-machine input or output. The frontend currently calls the local Python solver directly; a cloud API to persist plans, start executions, retrieve candidates and authorize access is still required. The template and cloud workflow have not been deployed or verified on AWS.

Run `sam build --template-file infrastructure/template.yaml --use-container` from the repository root. The ingestion build uses the root Makefile, Node.js 22 and npm to install the API workspace from the root lockfile and copy its runtime packages into the Lambda artifact. Local builds without a container require GNU Make.

SAM builds of OR-Tools must target a compatible Linux Lambda runtime; use a container build and test the resulting artifact. Optional Bedrock interpretation needs an enabled model or inference-profile ARN, suitable IAM permissions (including underlying model permissions where applicable), region and account configuration. No live Bedrock model is configured by default. Restrict and protect all public API endpoints before placing real guest data in a shared deployment.

To check the local Floci instance on port 4566, run `powershell -ExecutionPolicy Bypass -File infrastructure/test-floci.ps1` from the project root. The script creates and executes a uniquely named local Step Functions connectivity test. It uses dummy credentials, refuses non-local endpoints and leaves the test state machine in Floci for inspection. This is a connectivity check, not a seating solver.
