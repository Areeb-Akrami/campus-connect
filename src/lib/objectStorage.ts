import fs from 'fs';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { deleteStorageObjectRecord, upsertStorageObjectRecord } from './neonDb.ts';

export interface ObjectStorageStatus {
  configured: boolean;
  provider: 's3' | 'local';
  bucket: string;
  endpointConfigured: boolean;
  region: string;
}

let cachedClient: S3Client | null = null;

export function getS3Bucket(): string {
  return (process.env.S3_BUCKET || 'assets').trim() || 'assets';
}

export function isS3Configured(): boolean {
  const hasKey = Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
  const hasLocation = Boolean(process.env.AWS_ENDPOINT_URL || process.env.AWS_REGION);
  return hasKey && hasLocation;
}

export function getS3Client(): S3Client | null {
  if (!isS3Configured()) return null;
  if (!cachedClient) {
    cachedClient = new S3Client({ forcePathStyle: true });
  }
  return cachedClient;
}

export function getObjectStorageStatus(): ObjectStorageStatus {
  return {
    configured: isS3Configured(),
    provider: isS3Configured() ? 's3' : 'local',
    bucket: getS3Bucket(),
    endpointConfigured: Boolean(process.env.AWS_ENDPOINT_URL),
    region: process.env.AWS_REGION || 'us-east-1',
  };
}

export async function putObjectAsset(params: {
  key: string;
  body: Buffer | Uint8Array | string | fs.ReadStream;
  contentType: string;
  localPath?: string;
}): Promise<{ provider: 's3' | 'local'; bucket: string; key: string; signedUrl: string | null }> {
  const bucket = getS3Bucket();
  const byteLength =
    params.body instanceof fs.ReadStream ? (await fs.promises.stat(params.localPath!)).size : typeof params.body === 'string' ? Buffer.byteLength(params.body, 'utf8') : params.body.byteLength;
  const s3 = getS3Client();

  if (s3) {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: params.key,
        Body: params.body,
        ContentLength: byteLength,
        ContentType: params.contentType,
      })
    );
    await upsertStorageObjectRecord({
      objectKey: params.key,
      bucket,
      contentType: params.contentType,
      sizeBytes: byteLength,
      provider: 's3',
      localPath: params.localPath || null,
    });
    const signedUrl = await getObjectSignedUrl({ key: params.key, expiresIn: 3600 });
    return { provider: 's3', bucket, key: params.key, signedUrl };
  }

  if(params.body instanceof fs.ReadStream)params.body.destroy();
  await upsertStorageObjectRecord({
    objectKey: params.key,
    bucket,
    contentType: params.contentType,
    sizeBytes: byteLength,
    provider: 'local',
    localPath: params.localPath || null,
  });
  return { provider: 'local', bucket, key: params.key, signedUrl: null };
}

export async function getObjectSignedUrl(params: {
  key: string;
  expiresIn?: number;
  responseContentType?: string;
  responseContentDisposition?: string;
}): Promise<string | null> {
  const s3 = getS3Client();
  if (!s3) return null;
  const bucket = getS3Bucket();
  return getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: bucket,
      Key: params.key,
      ...(params.responseContentType ? { ResponseContentType: params.responseContentType } : {}),
      ...(params.responseContentDisposition
        ? { ResponseContentDisposition: params.responseContentDisposition }
        : {}),
    }),
    { expiresIn: params.expiresIn ?? 3600 }
  );
}

export async function objectExistsInS3(key: string): Promise<boolean> {
  const s3 = getS3Client();
  if (!s3) return false;
  try {
    await s3.send(new HeadObjectCommand({ Bucket: getS3Bucket(), Key: key }));
    return true;
  } catch {
    return false;
  }
}

export async function getObjectBuffer(params: {
  key: string;
  localPath?: string;
}): Promise<Buffer | null> {
  if (params.localPath && fs.existsSync(params.localPath)) {
    return fs.readFileSync(params.localPath);
  }
  const s3 = getS3Client();
  if (!s3) return null;
  try {
    const out = await s3.send(new GetObjectCommand({ Bucket: getS3Bucket(), Key: params.key }));
    if (!out.Body) return null;
    const bytes = await out.Body.transformToByteArray();
    return Buffer.from(bytes);
  } catch {
    return null;
  }
}

export async function deleteObjectAsset(params: {
  key: string;
  localPath?: string;
}): Promise<void> {
  const s3 = getS3Client();
  if (s3) {
    await s3.send(new DeleteObjectCommand({ Bucket: getS3Bucket(), Key: params.key })).catch(() => undefined);
  }
  await deleteStorageObjectRecord(params.key);
}
