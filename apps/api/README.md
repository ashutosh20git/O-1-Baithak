# Document ingestion API

`POST /api/documents` accepts one `multipart/form-data` field named `file`, stores the document in S3 and returns an opaque storage key. Supported extensions are PDF, DOC, DOCX, XLS, XLSX, XLSM, CSV, TSV, TXT and JSON, up to **25 MiB per document**. The Python import service reads supported files separately; legacy binary DOC and XLS extraction is not implemented.

On AWS, for files over 4 MiB the authenticated client first sends JSON `{ "action": "prepare", "fileName": "list.csv", "sizeBytes": 5242880 }` to this endpoint. The response contains a short-lived S3 POST policy bound to the current user's generated key and exact byte count. Submit its fields and then the file to the returned URL, then import using the opaque key. The importer checks content on read. Local uploads use multipart for all sizes.

The extension and basic container signature are checked, but these checks do not prove the file is valid, safe, or the claimed Word/Excel subtype. Treat stored documents as untrusted; macro-enabled files are not executed or scanned. The API stores objects with server-side encryption and an attachment disposition. Original filenames are returned to the caller but are not used as S3 keys.

## Local Floci

Requires Node.js 22.13 or newer and a running Floci S3 endpoint on port 4566. From this directory:

```powershell
npm.cmd install
Copy-Item .env.example .env
```

Create the local bucket `baithak-documents-local` in Floci if it does not exist. For example, in a separate PowerShell session, use dummy local credentials and an explicit endpoint:

```powershell
$env:AWS_ACCESS_KEY_ID='test'
$env:AWS_SECRET_ACCESS_KEY='test'
$env:AWS_DEFAULT_REGION='us-east-1'
aws --endpoint-url http://127.0.0.1:4566 s3api create-bucket --bucket baithak-documents-local
npm.cmd start
```

Upload a document:

```powershell
curl.exe -X POST -F "file=@C:\path\to\guest-list.pdf" http://127.0.0.1:4000/api/documents
```

On success, the API responds with HTTP 201 and JSON containing `key`, `fileName`, `contentType`, `sizeBytes` and `status`. It does not return a public URL. Files are written beneath `documents/YYYY/MM/` with random names.

Run `npm.cmd test` for unit tests. To include a temporary S3 bucket test against Floci, run `$env:RUN_FLOCI_TESTS='1'; npm.cmd test`. To additionally test the already-running local API against `baithak-documents-local`, set `$env:RUN_LIVE_HTTP='1'` before the same command. Test objects and the temporary test bucket are removed by those tests.

## AWS deployment

`infrastructure/template.yaml` defines a private encrypted S3 bucket and an API Gateway HTTP API backed by Lambda. Install dependencies and use `sam build` to package it, then configure the exact frontend origin and deploy in your AWS account. In AWS, use the Lambda execution role's temporary credentials; do not deploy the local `.env` or dummy Floci credentials. Set `S3_BUCKET` and `ALLOWED_ORIGIN`; leave `S3_ENDPOINT` unset for AWS.

The hosted API requires a valid Cognito access token. The local development endpoint has no authentication and should remain on loopback. The 4 MiB cutoff for inline uploads leaves room for API Gateway base64 encoding. Larger hosted uploads use the signed form described above.
