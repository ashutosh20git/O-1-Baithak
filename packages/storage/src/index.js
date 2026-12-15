import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

export function createStorage({ region, endpoint, forcePathStyle }) {
  const client = new S3Client({ region, endpoint, forcePathStyle });
  return {
    prepareUpload({ bucket, key, sizeBytes, contentType }) {
      return createPresignedPost(client, {
        Bucket: bucket, Key: key, Expires: 300,
        Conditions: [['content-length-range', sizeBytes, sizeBytes]],
        Fields: {
          'Content-Type': contentType,
          'Content-Disposition': 'attachment',
          'x-amz-server-side-encryption': 'AES256'
        }
      });
    },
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
