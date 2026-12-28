import crypto from 'node:crypto';

export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(plain, salt, keyBuf.length);
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateSchoolCode(schoolName: string, existingCodes: Set<string>): string {
  const cleaned = schoolName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 4) || 'SCH';

  for (let i = 0; i < 50; i++) {
    const num = crypto.randomInt(1000, 9999);
    const candidate = `EDV-${cleaned}-${num}`;
    if (!existingCodes.has(candidate)) return candidate;
  }
  return `EDV-${cleaned}-${Date.now().toString().slice(-6)}`;
}

export function generateEightDigitPin(): string {
  return crypto.randomInt(10000000, 99999999).toString();
}

export function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function slugifySchool(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return base || `school-${crypto.randomInt(100, 999)}`;
}

export function sanitizeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function isValidSafeUrl(input: string): boolean {
  if (!input) return true;
  if (input.startsWith('/api/public/media/')) return true;
  try {
    const u = new URL(input);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}
