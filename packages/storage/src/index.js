import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

export function createStorage({ region, endpoint, forcePathStyle }) {
  const client = new S3Client({ region, endpoint, forcePathStyle });
  return {
    async uploadFile({ bucket, key, bytes, contentType }) {
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
        ContentDisposition: 'attachment',
        ServerSideEncryption: 'AES256'
      }));
    }
  };
}
