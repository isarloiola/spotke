import { createHash, createHmac } from 'node:crypto';

export interface PresignedUploadResult {
  mode: 'r2-presigned' | 'local-pilot';
  uploadUrl: string;
  objectKey: string;
  expiresInSeconds: number;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Gera URL pré-assinada S3-compatible (SigV4) para upload direto no Cloudflare R2
 * sem trafegar binários de até 150 MB pelas funções serverless da API.
 */
export function createR2PresignedPutUrl(params: {
  objectKey: string;
  contentType: string;
  expiresInSeconds?: number;
  now?: Date;
}): PresignedUploadResult {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketRaw = process.env.R2_BUCKET_RAW ?? 'spotke-raw-uploads';
  const expiresIn = params.expiresInSeconds ?? 900;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return {
      mode: 'local-pilot',
      uploadUrl: `/api/v1/tracks/local-upload?key=${encodeURIComponent(params.objectKey)}`,
      objectKey: params.objectKey,
      expiresInSeconds: expiresIn,
    };
  }

  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${bucketRaw}/${params.objectKey.split('/').map(encodeRfc3986).join('/')}`;

  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresIn)],
    ['X-Amz-SignedHeaders', 'content-type;host'],
  ];

  const canonicalQuery = queryParams
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalHeaders = `content-type:${params.contentType}\nhost:${host}\n`;
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    'content-type;host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, 'auto');
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  return {
    mode: 'r2-presigned',
    uploadUrl: `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`,
    objectKey: params.objectKey,
    expiresInSeconds: expiresIn,
  };
}
