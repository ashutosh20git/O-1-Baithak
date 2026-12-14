# Amazon Bedrock account access review

**Subject** Account verification for Amazon Nova Pro and Bedrock inference in us-east-1

Our authenticated wedding seating application needs a multilingual model to propose seating rules, flag ambiguous names and handle conflicting instructions. A human reviews the suggestions. We would like access to Amazon Nova Pro for evaluation in us-east-1.

The Bedrock Converse API returned `ValidationException: Operation not allowed` for `amazon.nova-lite-v1:0` using both the AWS CLI and a Lambda execution role with bedrock:InvokeModel permission for that model. The US inference profile `us.amazon.nova-lite-v1:0` returned the same error from the CLI. Tests used synthetic data.

GetFoundationModelAvailability reports AVAILABLE for the region, agreement and entitlement, and NOT_AUTHORIZED for authorization. Service Quotas shows zero requests per minute for both on-demand and cross-region inference for Amazon Nova Lite. Both request limits are marked non-adjustable.

Nova Pro (amazon.nova-pro-v1:0) also returned Operation not allowed. All 142 inference requests-per-minute quotas we checked in this region were zero. Please review whether an account verification restriction applies and enable standard on-demand Bedrock access for Nova Pro and Nova Lite if eligible. What further verification is required? We are not requesting provisioned throughput or a paid support upgrade.
