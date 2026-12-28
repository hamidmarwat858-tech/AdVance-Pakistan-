import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  INTEGRATION_STATUS,
  MAX_UPLOAD_BYTES,
  REQUIRE_CLOUD_STORAGE,
  S3_CONFIG,
  UPLOADS_DIR,
} from '../config.ts';

let s3Client: S3Client | null = null;

function getS3Client(): S3Client | null {
  if (!INTEGRATION_STATUS.cloudStorageConfigured) return null;
  if (!s3Client) {
    s3Client = new S3Client({
      region: S3_CONFIG.region || 'auto',
      endpoint: S3_CONFIG.endpoint || undefined,
      forcePathStyle: S3_CONFIG.forcePathStyle,
      credentials: {
        accessKeyId: S3_CONFIG.accessKeyId,
        secretAccessKey: S3_CONFIG.secretAccessKey,
      },
    });
  }
  return s3Client;
}

function assertStoragePolicy() {
  if (REQUIRE_CLOUD_STORAGE && !INTEGRATION_STATUS.cloudStorageConfigured) {
    throw new Error('Cloud object storage (S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY) is required in this environment.');
  }
}

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export interface DetectedImageType {
  ext: 'png' | 'jpg' | 'webp';
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
}

export function detectImageMagicBytes(buffer: Buffer): DetectedImageType | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export interface SavedObjectMeta {
  filePath: string;
  fileName: string;
  mime: string;
  size: number;
  sha256: string;
  storageDriver: 'local' | 's3';
}

async function uploadBufferToS3(key: string, buffer: Buffer, mime: string): Promise<void> {
  const client = getS3Client();
  if (!client) throw new Error('S3 client not configured.');
  await client.send(
    new PutObjectCommand({
      Bucket: S3_CONFIG.bucket,
      Key: key,
      Body: buffer,
      ContentType: mime,
      ACL: 'private',
    })
  );
}

export async function saveImageObject(
  schoolId: string,
  buffer: Buffer,
  prefix: string,
  visibility: 'public' | 'private' = 'private'
): Promise<SavedObjectMeta> {
  assertStoragePolicy();
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds 5 MB maximum upload limit.');
  }
  const detected = detectImageMagicBytes(buffer);
  if (!detected) {
    throw new Error('Only valid PNG, JPEG, or WebP images are accepted.');
  }
  const safeSchoolFolder = schoolId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeSchoolFolder) throw new Error('Invalid school identifier for file storage.');
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'doc';
  const fileName = `${safePrefix}-${crypto.randomUUID()}.${detected.ext}`;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const client = getS3Client();
  if (client) {
    const scopePrefix = visibility === 'private' ? S3_CONFIG.privatePrefix : 'public/';
    const key = `${scopePrefix.replace(/^\/+/, '').replace(/\/?$/, '/')}${safeSchoolFolder}/${fileName}`;
    await uploadBufferToS3(key, buffer, detected.mime);
    return { filePath: key, fileName, mime: detected.mime, size: buffer.length, sha256, storageDriver: 's3' };
  }

  const saved = savePrivateImage(schoolId, buffer, prefix);
  return { ...saved, storageDriver: 'local' };
}

export async function savePdfObject(
  schoolId: string,
  buffer: Buffer,
  prefix = 'agreement'
): Promise<SavedObjectMeta> {
  assertStoragePolicy();
  const safeSchoolFolder = schoolId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'agreement';
  const fileName = `${safePrefix}-${crypto.randomUUID()}.pdf`;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const client = getS3Client();
  if (client) {
    const key = `${S3_CONFIG.privatePrefix.replace(/^\/+/, '').replace(/\/?$/, '/')}${safeSchoolFolder}/${fileName}`;
    await uploadBufferToS3(key, buffer, 'application/pdf');
    return { filePath: key, fileName, mime: 'application/pdf', size: buffer.length, sha256, storageDriver: 's3' };
  }

  const saved = savePdfFile(schoolId, buffer, prefix);
  return { ...saved, mime: 'application/pdf', storageDriver: 'local' };
}

export async function readObjectBuffer(filePath: string, storageDriver: 'local' | 's3' = 'local'): Promise<Buffer | null> {
  if (!filePath) return null;
  if (storageDriver === 's3') {
    const client = getS3Client();
    if (!client) return null;
    try {
      const resp = await client.send(
        new GetObjectCommand({ Bucket: S3_CONFIG.bucket, Key: filePath })
      );
      if (!resp.Body) return null;
      const bytes = await resp.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch {
      return null;
    }
  }
  return readStoredFile(filePath);
}

export async function createSignedPrivateUrl(
  filePath: string,
  storageDriver: 'local' | 's3' = 'local',
  expiresInSec = 300
): Promise<string | null> {
  if (storageDriver !== 's3') return null;
  const client = getS3Client();
  if (!client) return null;
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: S3_CONFIG.bucket, Key: filePath }),
    { expiresIn: expiresInSec }
  );
}

export async function deleteObject(filePath: string, storageDriver: 'local' | 's3' = 'local'): Promise<boolean> {
  if (!filePath) return false;
  if (storageDriver === 's3') {
    const client = getS3Client();
    if (!client) return false;
    try {
      await client.send(new DeleteObjectCommand({ Bucket: S3_CONFIG.bucket, Key: filePath }));
      return true;
    } catch {
      return false;
    }
  }
  return deleteStoredFile(filePath);
}

// Synchronous local-disk helpers retained for development & tests
export function savePrivateImage(
  schoolId: string,
  buffer: Buffer,
  prefix: string
): { filePath: string; fileName: string; mime: string; size: number; sha256: string } {
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds 5 MB maximum upload limit.');
  }
  const detected = detectImageMagicBytes(buffer);
  if (!detected) {
    throw new Error('Only valid PNG, JPEG, or WebP images are accepted.');
  }
  const safeSchoolFolder = schoolId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeSchoolFolder) throw new Error('Invalid school identifier for file storage.');
  const baseDir = path.resolve(UPLOADS_DIR);
  const schoolDir = path.resolve(baseDir, safeSchoolFolder);
  if (!schoolDir.startsWith(baseDir + path.sep)) throw new Error('Storage path validation failed.');
  ensureDir(schoolDir);

  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'doc';
  const fileName = `${safePrefix}-${crypto.randomUUID()}.${detected.ext}`;
  const fullPath = path.resolve(schoolDir, fileName);
  if (!fullPath.startsWith(schoolDir + path.sep)) throw new Error('Storage filename validation failed.');
  fs.writeFileSync(fullPath, buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    filePath: path.relative(baseDir, fullPath),
    fileName,
    mime: detected.mime,
    size: buffer.length,
    sha256,
  };
}

export function savePdfFile(schoolId: string, buffer: Buffer, prefix = 'agreement'): {
  filePath: string;
  fileName: string;
  size: number;
  sha256: string;
} {
  const safeSchoolFolder = schoolId.replace(/[^a-zA-Z0-9_-]/g, '');
  const baseDir = path.resolve(UPLOADS_DIR);
  const schoolDir = path.resolve(baseDir, safeSchoolFolder);
  if (!schoolDir.startsWith(baseDir + path.sep)) throw new Error('Storage path validation failed.');
  ensureDir(schoolDir);
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'agreement';
  const fileName = `${safePrefix}-${crypto.randomUUID()}.pdf`;
  const fullPath = path.resolve(schoolDir, fileName);
  if (!fullPath.startsWith(schoolDir + path.sep)) throw new Error('Storage filename validation failed.');
  fs.writeFileSync(fullPath, buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    filePath: path.relative(baseDir, fullPath),
    fileName,
    size: buffer.length,
    sha256,
  };
}

export function readStoredFile(relativePath: string): Buffer | null {
  if (!relativePath) return null;
  const baseDir = path.resolve(UPLOADS_DIR);
  const resolved = path.resolve(baseDir, relativePath);
  if (!resolved.startsWith(baseDir + path.sep)) throw new Error('Attempted path traversal blocked.');
  if (!fs.existsSync(resolved)) return null;
  return fs.readFileSync(resolved);
}

export function deleteStoredFile(relativePath: string): boolean {
  if (!relativePath) return false;
  const baseDir = path.resolve(UPLOADS_DIR);
  const resolved = path.resolve(baseDir, relativePath);
  if (!resolved.startsWith(baseDir + path.sep)) throw new Error('Attempted path traversal blocked.');
  if (!fs.existsSync(resolved)) return false;
  fs.unlinkSync(resolved);
  return true;
}

export function cleanupOrphanLocalFiles(referencedRelPaths: Set<string>): { scanned: number; removed: number } {
  const baseDir = path.resolve(UPLOADS_DIR);
  if (!fs.existsSync(baseDir)) return { scanned: 0, removed: 0 };
  let scanned = 0;
  let removed = 0;
  const minAgeMs = 10 * 60 * 1000; // skip freshly written files (<10 min)
  const now = Date.now();

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        scanned += 1;
        const rel = path.relative(baseDir, full);
        const stat = fs.statSync(full);
        if (!referencedRelPaths.has(rel) && now - stat.mtimeMs > minAgeMs) {
          fs.unlinkSync(full);
          removed += 1;
        }
      }
    }
  };
  walk(baseDir);
  return { scanned, removed };
}
