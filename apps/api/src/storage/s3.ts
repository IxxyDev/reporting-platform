import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "../config.js";

const creds = { accessKeyId: config.s3.accessKey, secretAccessKey: config.s3.secretKey };

// Writes happen inside the compose network via the internal endpoint.
const s3Internal = new S3Client({
  endpoint: config.s3.endpoint,
  region: config.s3.region,
  forcePathStyle: config.s3.forcePathStyle,
  credentials: creds,
});

// Presigned URLs must target the browser-reachable endpoint. The signature
// covers the hostname, so we can't just rewrite the URL after signing —
// we sign against a client configured for the public endpoint instead.
const s3Public = new S3Client({
  endpoint: config.s3.publicEndpoint,
  region: config.s3.region,
  forcePathStyle: config.s3.forcePathStyle,
  credentials: creds,
});

export async function putArtifact(key: string, body: Buffer, contentType: string): Promise<void> {
  await s3Internal.send(new PutObjectCommand({
    Bucket: config.s3.bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
  }));
}

export async function presignGet(key: string, expiresSeconds = 300): Promise<string> {
  const cmd = new GetObjectCommand({ Bucket: config.s3.bucket, Key: key });
  return getSignedUrl(s3Public, cmd, { expiresIn: expiresSeconds });
}
