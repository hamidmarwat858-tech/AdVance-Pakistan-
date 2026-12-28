import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db, type StoredDoc } from '../db/store.ts';
import { generateToken, hashToken } from './crypto.ts';
import { type DeveloperAdminRole, type ErpModuleKey, type UserRole } from '../config.ts';

export const ACCESS_TOKEN_TTL_MIN = 30;
export const REFRESH_TOKEN_TTL_DAYS = 14;
export const DEV_REFRESH_COOKIE = 'edv_dev_rt';
export const SCHOOL_REFRESH_COOKIE = 'edv_sch_rt';

export interface SessionRecord extends StoredDoc {
  id: string; // equals tokenHash for O(1) primary-key lookup
  tokenHash: string;
  refreshTokenHash: string;
  tokenScope: 'developer' | 'school';
  userId: string;
  role: UserRole;
  adminRole?: DeveloperAdminRole;
  schoolId?: string;
  name: string;
  email: string;
  permissions: string[];
  linkedStudentIds: string[];
  assignedClasses: string[];
  expiresAt: string;
  refreshExpiresAt: string;
  revoked?: boolean;
}

export interface AuthenticatedRequest extends Request {
  auth?: {
    sessionId: string;
    userId: string;
    role: UserRole;
    adminRole?: DeveloperAdminRole;
    schoolId?: string;
    name: string;
    email: string;
    permissions: string[];
    linkedStudentIds: string[];
    assignedClasses: string[];
  };
}

interface RateLimitDoc extends StoredDoc {
  id: string;
  count: number;
  resetAt: number;
}

const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

// Persistent DB-backed rate limiter (shared across restarts & MongoDB replicas)
export async function checkRateLimit(
  key: string,
  maxAttempts = MAX_ATTEMPTS
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const bucketId = hashToken(key);
  const now = Date.now();
  const entry = await db.getById<RateLimitDoc>('rate_limits', bucketId);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= maxAttempts) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function recordRateLimitFailure(
  key: string,
  windowMs = WINDOW_MS
): Promise<void> {
  const bucketId = hashToken(key);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const entry = await db.getById<RateLimitDoc>('rate_limits', bucketId);
  if (!entry || entry.resetAt <= now) {
    await db.insert<RateLimitDoc>('rate_limits', {
      id: bucketId,
      count: 1,
      resetAt: now + windowMs,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  } else {
    await db.update<RateLimitDoc>('rate_limits', bucketId, {
      count: entry.count + 1,
      updatedAt: nowIso,
    });
  }
}

export async function clearRateLimit(key: string): Promise<void> {
  const bucketId = hashToken(key);
  await db.deleteById('rate_limits', bucketId);
}

// Parse cookie header cleanly without external dependencies
export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function setRefreshCookie(req: Request, res: Response, scope: 'developer' | 'school', token: string) {
  const name = scope === 'developer' ? DEV_REFRESH_COOKIE : SCHOOL_REFRESH_COOKIE;
  const maxAge = REFRESH_TOKEN_TTL_DAYS * 86400;
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  const flags = [`${name}=${encodeURIComponent(token)}`, `Path=/api/auth`, `HttpOnly`, `Max-Age=${maxAge}`];
  if (isHttps) {
    flags.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    flags.push('SameSite=Lax');
  }
  res.append('Set-Cookie', flags.join('; '));
}

export function clearRefreshCookie(req: Request, res: Response, scope: 'developer' | 'school') {
  const name = scope === 'developer' ? DEV_REFRESH_COOKIE : SCHOOL_REFRESH_COOKIE;
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  const flags = [`${name}=`, `Path=/api/auth`, `HttpOnly`, `Max-Age=0`];
  if (isHttps) {
    flags.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    flags.push('SameSite=Lax');
  }
  res.append('Set-Cookie', flags.join('; '));
}

export function verifyCsrfHeaderOrOrigin(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'EdVanceSPA') return true;
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function createSession(params: {
  userId: string;
  role: UserRole;
  adminRole?: DeveloperAdminRole;
  schoolId?: string;
  name: string;
  email: string;
  permissions?: string[];
  linkedStudentIds?: string[];
  assignedClasses?: string[];
}): Promise<{ token: string; refreshToken: string; expiresAt: string; session: SessionRecord }> {
  const token = generateToken(32);
  const refreshToken = generateToken(36);
  const tokenHash = hashToken(token);
  const refreshTokenHash = hashToken(refreshToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_MIN * 60 * 1000).toISOString();
  const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 86400 * 1000).toISOString();

  const session: SessionRecord = {
    id: tokenHash, // Primary-key lookup for O(1) authentication
    tokenHash,
    refreshTokenHash,
    tokenScope: params.role === 'DEVELOPER' ? 'developer' : 'school',
    userId: params.userId,
    role: params.role,
    adminRole: params.adminRole || (params.role === 'DEVELOPER' ? 'SUPER_ADMIN' : undefined),
    schoolId: params.schoolId,
    name: params.name,
    email: params.email,
    permissions: params.permissions || [],
    linkedStudentIds: params.linkedStudentIds || [],
    assignedClasses: params.assignedClasses || [],
    expiresAt,
    refreshExpiresAt,
    revoked: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  await db.insert('sessions', session);
  return { token, refreshToken, expiresAt, session };
}

export async function revokeSchoolSessions(schoolId: string): Promise<void> {
  const all = await db.listBySchool<SessionRecord>('sessions', schoolId);
  for (const s of all) {
    if (!s.revoked) {
      await db.update<SessionRecord>('sessions', s.id, { revoked: true });
    }
  }
}

export async function revokeUserSessions(userId: string): Promise<void> {
  const all = await db.listAll<SessionRecord>('sessions');
  for (const s of all) {
    if (s.userId === userId && !s.revoked) {
      await db.update<SessionRecord>('sessions', s.id, { revoked: true });
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export async function authenticateRequest(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const tokenHash = hashToken(token);
  // O(1) primary-key lookup (no full table scan!)
  const found = await db.getById<SessionRecord>('sessions', tokenHash);
  if (!found || found.revoked) {
    res.status(401).json({ error: 'Invalid or revoked session.' });
    return;
  }
  if (new Date(found.expiresAt).getTime() <= Date.now()) {
    res.status(401).json({ error: 'Access token expired.', code: 'TOKEN_EXPIRED' });
    return;
  }
  req.auth = {
    sessionId: found.id,
    userId: found.userId,
    role: found.role,
    adminRole: found.adminRole || (found.role === 'DEVELOPER' ? 'SUPER_ADMIN' : undefined),
    schoolId: found.schoolId,
    name: found.name,
    email: found.email,
    permissions: found.permissions || [],
    linkedStudentIds: found.linkedStudentIds || [],
    assignedClasses: found.assignedClasses || [],
  };
  next();
}

export async function requireDeveloper(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  await authenticateRequest(req, res, () => {
    if (!req.auth || req.auth.role !== 'DEVELOPER') {
      res.status(403).json({ error: 'Developer console access denied.' });
      return;
    }
    next();
  });
}

export function requireDeveloperRole(allowed: DeveloperAdminRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth || req.auth.role !== 'DEVELOPER') {
      res.status(403).json({ error: 'Developer console access denied.' });
      return;
    }
    const role: DeveloperAdminRole = req.auth.adminRole || 'SUPER_ADMIN';
    if (!allowed.includes(role)) {
      res.status(403).json({ error: `Requires Developer role: ${allowed.join(' or ')}.` });
      return;
    }
    next();
  };
}

export async function requireSchoolUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  await authenticateRequest(req, res, async () => {
    if (!req.auth || req.auth.role === 'DEVELOPER' || !req.auth.schoolId) {
      res.status(403).json({ error: 'School tenant access required.' });
      return;
    }
    const school = await db.getById<StoredDoc>('schools', req.auth.schoolId);
    if (!school) {
      res.status(403).json({ error: 'School account not found.' });
      return;
    }
    if ((school.status === 'suspended' || school.status === 'archived') && req.method !== 'GET') {
      res.status(403).json({
        error:
          school.status === 'archived'
            ? 'School account is archived and read-only. Historical records remain safely preserved.'
            : 'School account is suspended due to pending subscription dues. Data is safely preserved.',
        code: school.status === 'archived' ? 'SCHOOL_ARCHIVED' : 'SCHOOL_SUSPENDED',
      });
      return;
    }
    next();
  });
}

export function requireRoles(allowed: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth || !allowed.includes(req.auth.role)) {
      res.status(403).json({ error: 'Insufficient role permissions for this action.' });
      return;
    }
    next();
  };
}

export function requireModule(moduleKey: ErpModuleKey) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth?.schoolId) {
      res.status(403).json({ error: 'School context missing.' });
      return;
    }
    const school = await db.getById<StoredDoc & { enabledModules?: string[] }>(
      'schools',
      req.auth.schoolId
    );
    const enabled = Array.isArray(school?.enabledModules) ? school.enabledModules : [];
    if (!enabled.includes(moduleKey)) {
      res.status(403).json({
        error: `The "${moduleKey}" module is currently disabled for this school by the platform administrator.`,
      });
      return;
    }
    next();
  };
}

export async function logAudit(entry: {
  actorRole: UserRole | 'SYSTEM' | 'PUBLIC';
  actorId: string;
  actorName: string;
  schoolId?: string;
  action: string;
  target?: string;
  details?: string;
  ip?: string;
}) {
  const now = new Date().toISOString();
  await db.insert('audit_logs', {
    id: crypto.randomUUID(),
    schoolId: entry.schoolId || 'platform',
    actorRole: entry.actorRole,
    actorId: entry.actorId,
    actorName: entry.actorName,
    action: entry.action,
    target: entry.target || '',
    details: entry.details || '',
    ip: entry.ip || '',
    createdAt: now,
    updatedAt: now,
  });
}
