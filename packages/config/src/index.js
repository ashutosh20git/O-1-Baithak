export function loadConfig(env = process.env) {
  if (!env.S3_BUCKET) throw new Error('S3_BUCKET is required');
  const port = Number(env.PORT || 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535');
  return { bucket: env.S3_BUCKET, port, region: env.AWS_REGION || 'us-east-1', endpoint: env.S3_ENDPOINT || undefined, forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true', allowedOrigin: env.ALLOWED_ORIGIN || 'http://localhost:3000' };
}
