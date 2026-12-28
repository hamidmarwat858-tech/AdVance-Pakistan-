import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, getDatabaseStatus, type StoredDoc } from '../db/store.ts';
import {
  DEVELOPER_ENV_EMAIL,
  DEVELOPER_ENV_PASSWORD,
  INTEGRATION_STATUS,
  type UserRole,
} from '../config.ts';
import { generateToken, hashSecret, hashToken, verifySecret } from '../security/crypto.ts';
import {
  ACCESS_TOKEN_TTL_MIN,
  authenticateRequest,
  checkRateLimit,
  clearRateLimit,
  clearRefreshCookie,
  createSession,
  DEV_REFRESH_COOKIE,
  logAudit,
  parseCookies,
  recordRateLimitFailure,
  REFRESH_TOKEN_TTL_DAYS,
  requireDeveloper,
  revokeUserSessions,
  SCHOOL_REFRESH_COOKIE,
  setRefreshCookie,
  verifyCsrfHeaderOrOrigin,
  type AuthenticatedRequest,
  type SessionRecord,
} from '../security/auth.ts';

interface DevAccount extends StoredDoc {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
}

interface SchoolRecord extends StoredDoc {
  id: string;
  schoolCode: string;
  name: string;
  slug: string;
  pinHash: string;
  status: string;
  enabledModules: string[];
  logoMediaId?: string;
}

interface SchoolUser extends StoredDoc {
  id: string;
  schoolId: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  permissions: string[];
  active: boolean;
  linkedStudentIds?: string[];
  assignedClasses?: string[];
}

export const authRouter = Router();

authRouter.get('/system/status', async (_req, res) => {
  const devAccounts = await db.listAll<DevAccount>('developer_accounts');
  const envConfigured = Boolean(DEVELOPER_ENV_PASSWORD);
  const setupRequired = !envConfigured && devAccounts.length === 0;
  res.json({
    setupRequired,
    developerAuthSource: envConfigured ? 'environment' : devAccounts.length > 0 ? 'database' : 'unclaimed',
    database: getDatabaseStatus(),
    integrations: {
      ...INTEGRATION_STATUS,
      cloudStorageConfigured: Boolean(
        process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
      ),
    },
  });
});

const devSetupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(10).max(128),
});

authRouter.post('/auth/developer/setup', async (req, res) => {
  if (DEVELOPER_ENV_PASSWORD) {
    res.status(409).json({
      error: 'Developer credentials are managed via environment variables. Setup is locked.',
    });
    return;
  }
  const existing = await db.listAll<DevAccount>('developer_accounts');
  if (existing.length > 0) {
    res.status(409).json({ error: 'Developer account is already initialized. Please sign in.' });
    return;
  }
  const parsed = devSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid name, email, and password (minimum 10 characters).' });
    return;
  }
  const now = new Date().toISOString();
  const account: DevAccount = {
    id: crypto.randomUUID(),
    name: parsed.data.name,
    email: parsed.data.email.toLowerCase(),
    passwordHash: hashSecret(parsed.data.password),
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('developer_accounts', account);

  const { token, refreshToken, expiresAt } = await createSession({
    userId: account.id,
    role: 'DEVELOPER',
    name: account.name,
    email: account.email,
    permissions: ['*'],
  });
  setRefreshCookie(req, res, 'developer', refreshToken);

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: account.id,
    actorName: account.name,
    action: 'DEVELOPER_BOOTSTRAP_CLAIMED',
    details: `Initial Developer account initialized for ${account.email}`,
    ip: req.ip,
  });

  res.status(201).json({
    token,
    expiresAt,
    user: { id: account.id, name: account.name, email: account.email, role: 'DEVELOPER' },
  });
});

const devLoginSchema = z.object({
  email: z.string().trim().email().max(150),
  password: z.string().min(1).max(128),
});

authRouter.post('/auth/developer/login', async (req, res) => {
  const parsed = devLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const rateKey = `dev:${req.ip}:${email}`;
  const rate = await checkRateLimit(rateKey);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Too many failed sign-in attempts. Retry in ${rate.retryAfterSec} seconds.`,
    });
    return;
  }

  let matchedUser: { id: string; name: string; email: string } | null = null;

  if (DEVELOPER_ENV_PASSWORD) {
    const emailMatches = !DEVELOPER_ENV_EMAIL || email === DEVELOPER_ENV_EMAIL;
    const passBufA = Buffer.from(parsed.data.password);
    const passBufB = Buffer.from(DEVELOPER_ENV_PASSWORD);
    const passMatches =
      passBufA.length === passBufB.length && crypto.timingSafeEqual(passBufA, passBufB);
    if (emailMatches && passMatches) {
      matchedUser = { id: 'env-developer', name: 'Platform Developer', email };
    }
  } else {
    const accounts = await db.listAll<DevAccount>('developer_accounts');
    const found = accounts.find((a) => a.email === email);
    if (found && verifySecret(parsed.data.password, found.passwordHash)) {
      matchedUser = { id: found.id, name: found.name, email: found.email };
    }
  }

  if (!matchedUser) {
    await recordRateLimitFailure(rateKey);
    await logAudit({
      actorRole: 'SYSTEM',
      actorId: 'unknown',
      actorName: email,
      action: 'DEVELOPER_LOGIN_FAILED',
      details: 'Invalid developer credentials',
      ip: req.ip,
    });
    res.status(401).json({ error: 'Invalid developer email or password.' });
    return;
  }

  await clearRateLimit(rateKey);
  const { token, refreshToken, expiresAt } = await createSession({
    userId: matchedUser.id,
    role: 'DEVELOPER',
    name: matchedUser.name,
    email: matchedUser.email,
    permissions: ['*'],
  });
  setRefreshCookie(req, res, 'developer', refreshToken);

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: matchedUser.id,
    actorName: matchedUser.name,
    action: 'DEVELOPER_LOGIN',
    ip: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: { ...matchedUser, role: 'DEVELOPER' },
  });
});

// Developer password change (for DB-managed Developer account; revokes all existing sessions)
const changePassSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(10).max(128),
});

authRouter.post('/auth/developer/change-password', requireDeveloper, async (req: AuthenticatedRequest, res) => {
  if (DEVELOPER_ENV_PASSWORD) {
    res.status(400).json({
      error: 'Developer password is set via DEVELOPER_ADMIN_PASSWORD in environment secrets. Update it there.',
    });
    return;
  }
  const parsed = changePassSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide current password and a new password (min. 10 characters).' });
    return;
  }
  const account = await db.getById<DevAccount>('developer_accounts', req.auth!.userId);
  if (!account || !verifySecret(parsed.data.currentPassword, account.passwordHash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  await db.update<DevAccount>('developer_accounts', account.id, {
    passwordHash: hashSecret(parsed.data.newPassword),
  });
  await revokeUserSessions(account.id);

  // Issue a fresh session for the current browser
  const { token, refreshToken, expiresAt } = await createSession({
    userId: account.id,
    role: 'DEVELOPER',
    name: account.name,
    email: account.email,
    permissions: ['*'],
  });
  setRefreshCookie(req, res, 'developer', refreshToken);

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: account.id,
    actorName: account.name,
    action: 'DEVELOPER_PASSWORD_CHANGED',
    details: 'Previous sessions revoked.',
    ip: req.ip,
  });

  res.json({ ok: true, token, expiresAt });
});

const schoolPinLoginSchema = z.object({
  schoolCode: z.string().trim().min(4).max(32),
  pin: z.string().trim().regex(/^\d{8}$/, 'PIN must be exactly 8 digits.'),
});

authRouter.post('/auth/school/pin-login', async (req, res) => {
  const parsed = schoolPinLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid School Code and 8-digit PIN.' });
    return;
  }
  const schoolCode = parsed.data.schoolCode.toUpperCase();
  const rateKey = `pin:${req.ip}:${schoolCode}`;
  const rate = await checkRateLimit(rateKey);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Too many failed attempts. Try again in ${rate.retryAfterSec} seconds.`,
    });
    return;
  }

  const schools = await db.listAll<SchoolRecord>('schools');
  const school = schools.find((s) => s.schoolCode.toUpperCase() === schoolCode);
  if (!school || !verifySecret(parsed.data.pin, school.pinHash)) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid School Code or 8-digit PIN.' });
    return;
  }

  await clearRateLimit(rateKey);
  const { token, refreshToken, expiresAt } = await createSession({
    userId: `admin:${school.id}`,
    role: 'SCHOOL_ADMIN',
    schoolId: school.id,
    name: `${school.name} Admin`,
    email: String(school.email || ''),
    permissions: ['*'],
    linkedStudentIds: [],
    assignedClasses: [],
  });
  setRefreshCookie(req, res, 'school', refreshToken);

  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: `admin:${school.id}`,
    actorName: `${school.name} Admin`,
    schoolId: school.id,
    action: 'SCHOOL_ADMIN_PIN_LOGIN',
    ip: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: {
      id: `admin:${school.id}`,
      name: `${school.name} Admin`,
      email: String(school.email || ''),
      role: 'SCHOOL_ADMIN',
      schoolId: school.id,
      schoolName: school.name,
      schoolCode: school.schoolCode,
      schoolSlug: school.slug,
      schoolStatus: school.status,
      enabledModules: school.enabledModules || [],
      permissions: ['*'],
      linkedStudentIds: [],
      assignedClasses: [],
    },
  });
});

const portalLoginSchema = z.object({
  schoolCode: z.string().trim().min(4).max(32),
  email: z.string().trim().email().max(150),
  password: z.string().min(1).max(128),
  role: z.enum(['SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT']).optional(),
});

authRouter.post('/auth/school/login', async (req, res) => {
  const parsed = portalLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'School Code, email, and password are required.' });
    return;
  }
  const schoolCode = parsed.data.schoolCode.toUpperCase();
  const email = parsed.data.email.toLowerCase();
  const rateKey = `portal:${req.ip}:${schoolCode}:${email}`;
  const rate = await checkRateLimit(rateKey);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Too many failed sign-in attempts. Retry in ${rate.retryAfterSec} seconds.`,
    });
    return;
  }

  const schools = await db.listAll<SchoolRecord>('schools');
  const school = schools.find((s) => s.schoolCode.toUpperCase() === schoolCode);
  if (!school) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid school credentials.' });
    return;
  }

  const users = await db.listBySchool<SchoolUser>('school_users', school.id);
  const user = users.find((u) => u.email.toLowerCase() === email && u.active !== false);
  if (!user || !verifySecret(parsed.data.password, user.passwordHash)) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid email or password for this school.' });
    return;
  }
  if (parsed.data.role && user.role !== parsed.data.role) {
    await recordRateLimitFailure(rateKey);
    res.status(403).json({ error: `Account does not belong to the ${parsed.data.role} portal.` });
    return;
  }

  await clearRateLimit(rateKey);
  const linkedStudentIds = Array.isArray(user.linkedStudentIds) ? user.linkedStudentIds : [];
  const assignedClasses = Array.isArray(user.assignedClasses) ? user.assignedClasses : [];
  const { token, refreshToken, expiresAt } = await createSession({
    userId: user.id,
    role: user.role,
    schoolId: school.id,
    name: user.name,
    email: user.email,
    permissions: user.permissions || [],
    linkedStudentIds,
    assignedClasses,
  });
  setRefreshCookie(req, res, 'school', refreshToken);

  await logAudit({
    actorRole: user.role,
    actorId: user.id,
    actorName: user.name,
    schoolId: school.id,
    action: 'SCHOOL_USER_LOGIN',
    details: `Portal role: ${user.role}`,
    ip: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      schoolId: school.id,
      schoolName: school.name,
      schoolCode: school.schoolCode,
      schoolSlug: school.slug,
      schoolStatus: school.status,
      enabledModules: school.enabledModules || [],
      permissions: user.permissions || [],
      linkedStudentIds,
      assignedClasses,
    },
  });
});

// CSRF-protected rotating refresh token endpoint so browser reload keeps users logged in safely
authRouter.post('/auth/refresh', async (req, res) => {
  if (!verifyCsrfHeaderOrOrigin(req)) {
    res.status(403).json({ error: 'Invalid request origin for session refresh.' });
    return;
  }
  const scope = req.body?.scope === 'developer' ? 'developer' : 'school';
  const cookies = parseCookies(req);
  const rawRefresh = cookies[scope === 'developer' ? DEV_REFRESH_COOKIE : SCHOOL_REFRESH_COOKIE];
  if (!rawRefresh) {
    res.status(401).json({ error: 'No active refresh session.' });
    return;
  }
  const refreshHash = hashToken(rawRefresh);
  const existing = await db.findOneField<SessionRecord>('sessions', 'refreshTokenHash', refreshHash);
  if (!existing || existing.revoked || existing.tokenScope !== scope) {
    clearRefreshCookie(req, res, scope);
    res.status(401).json({ error: 'Refresh session revoked or invalid.' });
    return;
  }
  if (new Date(existing.refreshExpiresAt).getTime() <= Date.now()) {
    await db.deleteById('sessions', existing.id);
    clearRefreshCookie(req, res, scope);
    res.status(401).json({ error: 'Refresh session expired. Please sign in again.' });
    return;
  }

  // Re-check latest school/user state before minting rotated token
  let freshSchool: SchoolRecord | null = null;
  let linkedStudentIds = existing.linkedStudentIds || [];
  let assignedClasses = existing.assignedClasses || [];
  if (scope === 'school' && existing.schoolId) {
    freshSchool = await db.getById<SchoolRecord>('schools', existing.schoolId);
    if (!freshSchool) {
      await db.deleteById('sessions', existing.id);
      clearRefreshCookie(req, res, scope);
      res.status(401).json({ error: 'School no longer exists.' });
      return;
    }
    if (!existing.userId.startsWith('admin:')) {
      const dbUser = await db.getById<SchoolUser>('school_users', existing.userId, existing.schoolId);
      if (!dbUser || dbUser.active === false) {
        await db.deleteById('sessions', existing.id);
        clearRefreshCookie(req, res, scope);
        res.status(401).json({ error: 'User account disabled.' });
        return;
      }
      linkedStudentIds = Array.isArray(dbUser.linkedStudentIds) ? dbUser.linkedStudentIds : [];
      assignedClasses = Array.isArray(dbUser.assignedClasses) ? dbUser.assignedClasses : [];
    }
  }

  // Rotate BOTH access token and refresh token; remove previous session record
  const newToken = generateToken(32);
  const newRefresh = generateToken(36);
  const newTokenHash = hashToken(newToken);
  const newRefreshHash = hashToken(newRefresh);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_MIN * 60 * 1000).toISOString();
  const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 86400 * 1000).toISOString();

  await db.deleteById('sessions', existing.id);
  await db.insert<SessionRecord>('sessions', {
    ...existing,
    id: newTokenHash,
    tokenHash: newTokenHash,
    refreshTokenHash: newRefreshHash,
    linkedStudentIds,
    assignedClasses,
    expiresAt,
    refreshExpiresAt,
    revoked: false,
    updatedAt: now.toISOString(),
  });
  setRefreshCookie(req, res, scope, newRefresh);

  if (scope === 'developer') {
    res.json({
      token: newToken,
      expiresAt,
      user: {
        id: existing.userId,
        name: existing.name,
        email: existing.email,
        role: 'DEVELOPER',
      },
    });
    return;
  }

  res.json({
    token: newToken,
    expiresAt,
    user: {
      id: existing.userId,
      name: existing.name,
      email: existing.email,
      role: existing.role,
      schoolId: existing.schoolId,
      schoolName: freshSchool?.name || '',
      schoolCode: freshSchool?.schoolCode || '',
      schoolSlug: freshSchool?.slug || '',
      schoolStatus: freshSchool?.status || 'active',
      enabledModules: freshSchool?.enabledModules || [],
      permissions: existing.permissions || [],
      linkedStudentIds,
      assignedClasses,
    },
  });
});

authRouter.get('/auth/me', authenticateRequest, async (req: AuthenticatedRequest, res) => {
  if (!req.auth) {
    res.status(401).json({ error: 'Unauthenticated' });
    return;
  }
  if (req.auth.role === 'DEVELOPER') {
    res.json({
      user: {
        id: req.auth.userId,
        name: req.auth.name,
        email: req.auth.email,
        role: 'DEVELOPER',
      },
    });
    return;
  }
  const school = req.auth.schoolId
    ? await db.getById<SchoolRecord>('schools', req.auth.schoolId)
    : null;
  res.json({
    user: {
      id: req.auth.userId,
      name: req.auth.name,
      email: req.auth.email,
      role: req.auth.role,
      schoolId: req.auth.schoolId,
      schoolName: school?.name || '',
      schoolCode: school?.schoolCode || '',
      schoolSlug: school?.slug || '',
      schoolStatus: school?.status || 'active',
      enabledModules: school?.enabledModules || [],
      permissions: req.auth.permissions || [],
      linkedStudentIds: req.auth.linkedStudentIds || [],
      assignedClasses: req.auth.assignedClasses || [],
    },
  });
});

authRouter.post('/auth/logout', authenticateRequest, async (req: AuthenticatedRequest, res) => {
  if (req.auth) {
    await db.deleteById('sessions', req.auth.sessionId);
    const scope = req.auth.role === 'DEVELOPER' ? 'developer' : 'school';
    clearRefreshCookie(req, res, scope);
    await logAudit({
      actorRole: req.auth.role,
      actorId: req.auth.userId,
      actorName: req.auth.name,
      schoolId: req.auth.schoolId,
      action: 'LOGOUT',
      ip: req.ip,
    });
  }
  res.json({ ok: true });
});
