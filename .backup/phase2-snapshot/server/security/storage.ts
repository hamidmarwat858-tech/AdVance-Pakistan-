import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { UPLOADS_DIR, MAX_UPLOAD_BYTES } from '../config.ts';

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
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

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
  if (!safeSchoolFolder) {
    throw new Error('Invalid school identifier for file storage.');
  }
  const baseDir = path.resolve(UPLOADS_DIR);
  const schoolDir = path.resolve(baseDir, safeSchoolFolder);
  if (!schoolDir.startsWith(baseDir + path.sep)) {
    throw new Error('Storage path validation failed.');
  }
  ensureDir(schoolDir);

  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'doc';
  const fileName = `${safePrefix}-${crypto.randomUUID()}.${detected.ext}`;
  const fullPath = path.resolve(schoolDir, fileName);
  if (!fullPath.startsWith(schoolDir + path.sep)) {
    throw new Error('Storage filename validation failed.');
  }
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
  if (!schoolDir.startsWith(baseDir + path.sep)) {
    throw new Error('Storage path validation failed.');
  }
  ensureDir(schoolDir);
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'agreement';
  const fileName = `${safePrefix}-${crypto.randomUUID()}.pdf`;
  const fullPath = path.resolve(schoolDir, fileName);
  if (!fullPath.startsWith(schoolDir + path.sep)) {
    throw new Error('Storage filename validation failed.');
  }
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
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Attempted path traversal blocked.');
  }
  if (!fs.existsSync(resolved)) return null;
  return fs.readFileSync(resolved);
}

export function deleteStoredFile(relativePath: string): boolean {
  if (!relativePath) return false;
  const baseDir = path.resolve(UPLOADS_DIR);
  const resolved = path.resolve(baseDir, relativePath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Attempted path traversal blocked.');
  }
  if (!fs.existsSync(resolved)) return false;
  fs.unlinkSync(resolved);
  return true;
}
