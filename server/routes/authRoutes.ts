import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, getDatabaseStatus, type StoredDoc } from '../db/store.ts';
import {
  DEVELOPER_ENV_EMAIL,
  DEVELOPER_ENV_PASSWORD,
  INTEGRATION_STATUS,
  type DeveloperAdminRole,
  type UserRole,
} from '../config.ts';
import { generateToken, hashSecret, hashToken, verifySecret } from '../security/crypto.ts';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  verifyTotpCode,
} from '../security/totp.ts';
import { dispatchEmailMessage } from '../services/notifications.ts';
import { getQueueStatus } from '../services/queue.ts';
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
  adminRole?: DeveloperAdminRole;
  active?: boolean;
  totpEnabled?: boolean;
  totpSecretEnc?: string;
  totpPendingSecretEnc?: string;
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
  activationStatus?: 'pending_activation' | 'active' | 'pin_expired' | 'pin_revoked';
  adminUserId?: string;
  adminUsername?: string;
  adminEmail?: string;
  pinExpiresAt?: string;
  pinRevoked?: boolean;
  pinActivatedAt?: string;
  mustChangePinOrPassword?: boolean;
}

interface SchoolUser extends StoredDoc {
  id: string;
  schoolId: string;
  name: string;
  username?: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  permissions: string[];
  active: boolean;
  isPrimaryAdmin?: boolean;
  mustChangePassword?: boolean;
  activatedAt?: string;
  linkedStudentIds?: string[];
  assignedClasses?: string[];
}

interface PasswordResetDoc extends StoredDoc {
  id: string; // SHA-256 hash of raw token
  scope: 'developer' | 'school';
  userId: string;
  schoolId?: string;
  email: string;
  expiresAt: string;
  usedAt?: string;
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
    queue: getQueueStatus(),
    integrations: {
      ...INTEGRATION_STATUS,
      emailConfigured: INTEGRATION_STATUS.smtpConfigured || INTEGRATION_STATUS.emailHttpConfigured,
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
    adminRole: 'SUPER_ADMIN',
    active: true,
    totpEnabled: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('developer_accounts', account);

  const { token, refreshToken, expiresAt } = await createSession({
    userId: account.id,
    role: 'DEVELOPER',
    adminRole: 'SUPER_ADMIN',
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
    details: `Initial SUPER_ADMIN account initialized for ${account.email}`,
    ip: req.ip,
  });

  res.status(201).json({
    token,
    expiresAt,
    user: {
      id: account.id,
      name: account.name,
      email: account.email,
      role: 'DEVELOPER',
      adminRole: 'SUPER_ADMIN',
      totpEnabled: false,
    },
  });
});

const devLoginSchema = z.object({
  email: z.string().trim().email().max(150),
  password: z.string().min(1).max(128),
  totpCode: z.string().trim().max(12).optional(),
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

  let matchedUser: {
    id: string;
    name: string;
    email: string;
    adminRole: DeveloperAdminRole;
    totpEnabled: boolean;
    totpSecretEnc?: string;
  } | null = null;

  if (DEVELOPER_ENV_PASSWORD) {
    const emailMatches = !DEVELOPER_ENV_EMAIL || email === DEVELOPER_ENV_EMAIL;
    const passBufA = Buffer.from(parsed.data.password);
    const passBufB = Buffer.from(DEVELOPER_ENV_PASSWORD);
    const passMatches =
      passBufA.length === passBufB.length && crypto.timingSafeEqual(passBufA, passBufB);
    if (emailMatches && passMatches) {
      matchedUser = {
        id: 'env-developer',
        name: 'Platform Developer',
        email,
        adminRole: 'SUPER_ADMIN',
        totpEnabled: false,
      };
    }
  } else {
    const accounts = await db.listAll<DevAccount>('developer_accounts');
    const found = accounts.find((a) => a.email === email && a.active !== false);
    if (found && verifySecret(parsed.data.password, found.passwordHash)) {
      matchedUser = {
        id: found.id,
        name: found.name,
        email: found.email,
        adminRole: found.adminRole || 'SUPER_ADMIN',
        totpEnabled: Boolean(found.totpEnabled && found.totpSecretEnc),
        totpSecretEnc: found.totpSecretEnc,
      };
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

  // Enforce TOTP 2FA if enabled for this Developer account
  if (matchedUser.totpEnabled && matchedUser.totpSecretEnc) {
    const code = (parsed.data.totpCode || '').replace(/\s+/g, '');
    if (!code) {
      res.status(401).json({
        error: 'Two-factor authenticator code required.',
        requires2fa: true,
      });
      return;
    }
    const secret = decryptTotpSecret(matchedUser.totpSecretEnc);
    if (!verifyTotpCode(secret, code)) {
      await recordRateLimitFailure(rateKey);
      await logAudit({
        actorRole: 'SYSTEM',
        actorId: matchedUser.id,
        actorName: matchedUser.email,
        action: 'DEVELOPER_2FA_FAILED',
        ip: req.ip,
      });
      res.status(401).json({
        error: 'Invalid or expired authenticator code.',
        requires2fa: true,
      });
      return;
    }
  }

  await clearRateLimit(rateKey);
  const { token, refreshToken, expiresAt } = await createSession({
    userId: matchedUser.id,
    role: 'DEVELOPER',
    adminRole: matchedUser.adminRole,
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
    details: `Role: ${matchedUser.adminRole}, 2FA: ${matchedUser.totpEnabled ? 'enabled' : 'off'}`,
    ip: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: {
      id: matchedUser.id,
      name: matchedUser.name,
      email: matchedUser.email,
      role: 'DEVELOPER',
      adminRole: matchedUser.adminRole,
      totpEnabled: matchedUser.totpEnabled,
    },
  });
});

// ======================== DEVELOPER TOTP 2FA ========================
authRouter.post('/auth/developer/2fa/setup', requireDeveloper, async (req: AuthenticatedRequest, res) => {
  if (req.auth!.userId === 'env-developer') {
    res.status(400).json({ error: '2FA is only supported on database-managed Developer accounts.' });
    return;
  }
  const account = await db.getById<DevAccount>('developer_accounts', req.auth!.userId);
  if (!account) {
    res.status(404).json({ error: 'Developer account not found.' });
    return;
  }
  const secret = generateTotpSecret();
  const otpauthUri = buildOtpAuthUri(account.email, secret, 'EdVance Pakistan');
  await db.update<DevAccount>('developer_accounts', account.id, {
    totpPendingSecretEnc: encryptTotpSecret(secret),
  });
  res.json({ secret, otpauthUri });
});

authRouter.post('/auth/developer/2fa/verify-enable', requireDeveloper, async (req: AuthenticatedRequest, res) => {
  const code = String(req.body?.code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) {
    res.status(400).json({ error: 'Enter the 6-digit code from your authenticator app.' });
    return;
  }
  const account = await db.getById<DevAccount>('developer_accounts', req.auth!.userId);
  if (!account || !account.totpPendingSecretEnc) {
    res.status(400).json({ error: 'Start 2FA setup first before verifying a code.' });
    return;
  }
  const secret = decryptTotpSecret(account.totpPendingSecretEnc);
  if (!verifyTotpCode(secret, code)) {
    res.status(400).json({ error: 'Verification code is invalid or expired.' });
    return;
  }
  await db.update<DevAccount>('developer_accounts', account.id, {
    totpEnabled: true,
    totpSecretEnc: account.totpPendingSecretEnc,
    totpPendingSecretEnc: '',
  });
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: account.id,
    actorName: account.name,
    action: 'DEVELOPER_2FA_ENABLED',
    ip: req.ip,
  });
  res.json({ ok: true, totpEnabled: true });
});

authRouter.post('/auth/developer/2fa/disable', requireDeveloper, async (req: AuthenticatedRequest, res) => {
  const password = String(req.body?.password || '');
  const code = String(req.body?.code || '').replace(/\s+/g, '');
  const account = await db.getById<DevAccount>('developer_accounts', req.auth!.userId);
  if (!account || !verifySecret(password, account.passwordHash)) {
    res.status(401).json({ error: 'Current password is required to disable 2FA.' });
    return;
  }
  if (account.totpEnabled && account.totpSecretEnc) {
    const secret = decryptTotpSecret(account.totpSecretEnc);
    if (!verifyTotpCode(secret, code)) {
      res.status(401).json({ error: 'Valid 6-digit authenticator code is required to disable 2FA.' });
      return;
    }
  }
  await db.update<DevAccount>('developer_accounts', account.id, {
    totpEnabled: false,
    totpSecretEnc: '',
    totpPendingSecretEnc: '',
  });
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: account.id,
    actorName: account.name,
    action: 'DEVELOPER_2FA_DISABLED',
    ip: req.ip,
  });
  res.json({ ok: true, totpEnabled: false });
});

// ======================== DEVELOPER PASSWORD CHANGE ========================
const changePassSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(10).max(128),
});

authRouter.post('/auth/developer/change-password', requireDeveloper, async (req: AuthenticatedRequest, res) => {
  if (DEVELOPER_ENV_PASSWORD && req.auth!.userId === 'env-developer') {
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

  const { token, refreshToken, expiresAt } = await createSession({
    userId: account.id,
    role: 'DEVELOPER',
    adminRole: account.adminRole || 'SUPER_ADMIN',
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

// ======================== FORGOT / RESET PASSWORD (DEV & SCHOOL) ========================
const forgotSchema = z.object({
  email: z.string().trim().email().max(150),
  schoolCode: z.string().trim().min(4).max(32).optional(),
});

const resetSchema = z.object({
  token: z.string().trim().min(16).max(200),
  newPassword: z.string().min(8).max(128),
});

async function issuePasswordReset(params: {
  scope: 'developer' | 'school';
  userId: string;
  schoolId?: string;
  email: string;
  name: string;
  originUrl?: string;
}) {
  const rawToken = generateToken(24);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();

  await db.insert<PasswordResetDoc>('password_resets', {
    id: tokenHash,
    scope: params.scope,
    userId: params.userId,
    schoolId: params.schoolId,
    email: params.email,
    expiresAt,
    usedAt: '',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  const base = params.originUrl || process.env.APP_URL || 'http://localhost:3000';
  const emailRes = await dispatchEmailMessage({
    to: params.email,
    subject: 'EdVance Pakistan — Password Reset Code',
    text:
      `Hello ${params.name},\n\n` +
      `A password reset was requested for your ${params.scope === 'developer' ? 'Developer Console' : 'School ERP'} account.\n` +
      `Single-use reset token (valid for 30 minutes):\n\n${rawToken}\n\n` +
      `Open ${base} and enter this token on the Reset Password form.\nIf you did not request this, you can safely ignore this email.`,
  });

  return { emailStatus: emailRes.status, emailDetail: emailRes.detail };
}

authRouter.post('/auth/developer/forgot-password', async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const rateKey = `fp-dev:${req.ip}:${email}`;
  const rate = await checkRateLimit(rateKey, 5);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ error: `Too many reset requests. Retry in ${rate.retryAfterSec}s.` });
    return;
  }
  await recordRateLimitFailure(rateKey, 15 * 60 * 1000);

  let emailDelivered = false;
  let mailConfigured = INTEGRATION_STATUS.smtpConfigured || INTEGRATION_STATUS.emailHttpConfigured;
  if (!DEVELOPER_ENV_PASSWORD) {
    const accounts = await db.listAll<DevAccount>('developer_accounts');
    const found = accounts.find((a) => a.email === email && a.active !== false);
    if (found) {
      const dispatch = await issuePasswordReset({
        scope: 'developer',
        userId: found.id,
        email: found.email,
        name: found.name,
        originUrl: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
      });
      emailDelivered = dispatch.emailStatus === 'sent';
      await logAudit({
        actorRole: 'SYSTEM',
        actorId: found.id,
        actorName: found.email,
        action: 'DEVELOPER_PASSWORD_RESET_REQUESTED',
        details: `Email status: ${dispatch.emailStatus}`,
        ip: req.ip,
      });
    }
  }
  res.json({
    ok: true,
    mailConfigured,
    emailDelivered,
    message: mailConfigured
      ? 'If a matching active Developer account exists, a single-use reset token has been emailed (valid 30 minutes).'
      : 'Password reset token flow is active, but SMTP/Email API is not configured yet. Configure SMTP_* or EMAIL_HTTP_API_* secrets to send reset emails.',
  });
});

authRouter.post('/auth/developer/reset-password', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.newPassword.length < 10) {
    res.status(400).json({ error: 'Provide a valid reset token and a new password (min. 10 characters).' });
    return;
  }
  const tokenHash = hashToken(parsed.data.token);
  const record = await db.getById<PasswordResetDoc>('password_resets', tokenHash);
  if (!record || record.scope !== 'developer' || record.usedAt) {
    res.status(400).json({ error: 'Invalid or already used reset token.' });
    return;
  }
  if (new Date(record.expiresAt).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Reset token has expired. Request a new one.' });
    return;
  }
  const account = await db.getById<DevAccount>('developer_accounts', record.userId);
  if (!account || account.active === false) {
    res.status(404).json({ error: 'Account not found or inactive.' });
    return;
  }
  await db.update<PasswordResetDoc>('password_resets', record.id, { usedAt: new Date().toISOString() });
  await db.update<DevAccount>('developer_accounts', account.id, {
    passwordHash: hashSecret(parsed.data.newPassword),
  });
  await revokeUserSessions(account.id);
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: account.id,
    actorName: account.name,
    action: 'DEVELOPER_PASSWORD_RESET_COMPLETED',
    details: 'Previous sessions revoked.',
    ip: req.ip,
  });
  res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
});

const schoolForgotSchema = z.object({
  schoolCode: z.string().trim().min(4).max(32),
  identifier: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().min(2).max(150).optional(),
});

authRouter.post('/auth/school/forgot-password', async (req, res) => {
  const parsed = schoolForgotSchema.safeParse(req.body);
  const loginId = (
    parsed.success ? parsed.data.identifier || parsed.data.email || '' : ''
  )
    .trim()
    .toLowerCase();
  if (!parsed.success || !loginId) {
    res.status(400).json({ error: 'Enter your School Code and registered username or email.' });
    return;
  }
  const schoolCode = parsed.data.schoolCode.toUpperCase();
  const rateKey = `fp-sch:${req.ip}:${schoolCode}:${loginId}`;
  const rate = await checkRateLimit(rateKey, 5);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ error: `Too many reset requests. Retry in ${rate.retryAfterSec}s.` });
    return;
  }
  await recordRateLimitFailure(rateKey, 15 * 60 * 1000);

  const mailConfigured = INTEGRATION_STATUS.smtpConfigured || INTEGRATION_STATUS.emailHttpConfigured;
  const schools = await db.listAll<SchoolRecord>('schools');
  const school = schools.find((s) => s.schoolCode.toUpperCase() === schoolCode);
  let emailDelivered = false;
  if (school && school.status !== 'archived' && school.status !== 'suspended') {
    const users = await db.listBySchool<SchoolUser>('school_users', school.id);
    const found = users.find((u) => matchesSchoolUserIdentifier(u, loginId) && u.active !== false);
    if (found && found.email) {
      const dispatch = await issuePasswordReset({
        scope: 'school',
        userId: found.id,
        schoolId: school.id,
        email: found.email,
        name: found.name,
        originUrl: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
      });
      emailDelivered = dispatch.emailStatus === 'sent';
      await logAudit({
        actorRole: 'SYSTEM',
        actorId: found.id,
        actorName: found.email,
        schoolId: school.id,
        action: 'SCHOOL_USER_PASSWORD_RESET_REQUESTED',
        details: `Email status: ${dispatch.emailStatus}`,
        ip: req.ip,
      });
    }
  }
  res.json({
    ok: true,
    mailConfigured,
    emailDelivered,
    message: mailConfigured
      ? 'If a matching active school account exists, a single-use reset token has been sent to its registered email (valid 30 minutes).'
      : 'SMTP/Email API is not configured. Ask your School Admin to reset your password or configure SMTP_* secrets.',
  });
});

authRouter.post('/auth/school/reset-password', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid reset token and a new password (min. 8 characters).' });
    return;
  }
  const tokenHash = hashToken(parsed.data.token);
  const record = await db.getById<PasswordResetDoc>('password_resets', tokenHash);
  if (!record || record.scope !== 'school' || !record.schoolId || record.usedAt) {
    res.status(400).json({ error: 'Invalid or already used reset token.' });
    return;
  }
  if (new Date(record.expiresAt).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Reset token has expired. Request a new one.' });
    return;
  }
  const user = await db.getById<SchoolUser>('school_users', record.userId, record.schoolId);
  if (!user || user.active === false) {
    res.status(404).json({ error: 'School user account not found or disabled.' });
    return;
  }
  await db.update<PasswordResetDoc>('password_resets', record.id, { usedAt: new Date().toISOString() });
  await db.update<SchoolUser>('school_users', user.id, {
    passwordHash: hashSecret(parsed.data.newPassword),
  }, record.schoolId);
  await revokeUserSessions(user.id);
  await logAudit({
    actorRole: user.role,
    actorId: user.id,
    actorName: user.name,
    schoolId: record.schoolId,
    action: 'SCHOOL_USER_PASSWORD_RESET_COMPLETED',
    details: 'Previous sessions revoked.',
    ip: req.ip,
  });
  res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
});

// ======================== SCHOOL PIN, ACTIVATION & PORTAL LOGIN ========================
const schoolPinLoginSchema = z.object({
  schoolCode: z.string().trim().min(4).max(32),
  identifier: z.string().trim().min(2).max(150).optional(),
  pin: z.string().trim().regex(/^\d{8}$/, 'PIN must be exactly 8 digits.'),
});

function matchesSchoolUserIdentifier(u: SchoolUser, identifier: string): boolean {
  const needle = identifier.trim().toLowerCase();
  if (!needle) return false;
  return (
    u.email.toLowerCase() === needle ||
    Boolean(u.username && u.username.toLowerCase() === needle)
  );
}

authRouter.post('/auth/school/activate', async (req, res) => {
  const schema = z.object({
    schoolCode: z.string().trim().min(4).max(32),
    identifier: z.string().trim().min(2).max(150),
    pin: z.string().trim().regex(/^\d{8}$/, 'Activation PIN must be exactly 8 digits.'),
    newPassword: z.string().min(10, 'New password must be at least 10 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Complete all activation fields.' });
    return;
  }

  const schoolCode = parsed.data.schoolCode.toUpperCase();
  const identifier = parsed.data.identifier.toLowerCase();
  const rateKey = `activate:${req.ip}:${schoolCode}`;
  const rate = await checkRateLimit(rateKey, 6);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Too many activation attempts. Try again in ${rate.retryAfterSec} seconds.`,
    });
    return;
  }

  const schools = await db.listAll<SchoolRecord>('schools');
  const school = schools.find((s) => s.schoolCode.toUpperCase() === schoolCode);
  if (!school) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid activation credentials.' });
    return;
  }
  if (school.status === 'archived') {
    res.status(403).json({
      code: 'SCHOOL_ARCHIVED',
      error: 'This institution account is archived. Account activation is disabled while historical records remain safely preserved.',
    });
    return;
  }
  if (school.status === 'suspended') {
    res.status(403).json({
      code: 'SCHOOL_SUSPENDED',
      error: 'This institution account is temporarily suspended due to pending subscription dues. Contact EdVance Pakistan support to restore access.',
    });
    return;
  }
  if (school.pinRevoked || !school.pinHash) {
    await recordRateLimitFailure(rateKey);
    res.status(403).json({
      code: 'PIN_REVOKED',
      error: 'This activation PIN has been revoked or already used. Contact the Developer.',
    });
    return;
  }
  if (school.pinExpiresAt && new Date(school.pinExpiresAt).getTime() <= Date.now()) {
    await db.update<SchoolRecord>('schools', school.id, { activationStatus: 'pin_expired' });
    await recordRateLimitFailure(rateKey);
    res.status(403).json({
      code: 'PIN_EXPIRED',
      error: 'This temporary activation PIN has expired. Ask the Developer to regenerate it.',
    });
    return;
  }

  const users = await db.listBySchool<SchoolUser>('school_users', school.id);
  const adminUser =
    (school.adminUserId ? users.find((u) => u.id === school.adminUserId) : undefined) ||
    users.find((u) => u.role === 'SCHOOL_ADMIN' && matchesSchoolUserIdentifier(u, identifier));

  if (
    !adminUser ||
    !adminUser.active ||
    !matchesSchoolUserIdentifier(adminUser, identifier) ||
    !verifySecret(parsed.data.pin, school.pinHash)
  ) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid School Code, Admin username/email, or activation PIN.' });
    return;
  }

  if (parsed.data.newPassword === parsed.data.pin) {
    res.status(400).json({ error: 'New password must be different from the temporary PIN.' });
    return;
  }

  const now = new Date().toISOString();
  await clearRateLimit(rateKey);
  await db.update<SchoolUser>('school_users', adminUser.id, {
    passwordHash: hashSecret(parsed.data.newPassword),
    mustChangePassword: false,
    activatedAt: now,
  });
  await db.update<SchoolRecord>('schools', school.id, {
    pinHash: '', // Single-use temp PIN consumed on activation!
    pinRevoked: false,
    pinActivatedAt: now,
    mustChangePinOrPassword: false,
    activationStatus: 'active',
  });

  const { token, refreshToken, expiresAt } = await createSession({
    userId: adminUser.id,
    role: 'SCHOOL_ADMIN',
    schoolId: school.id,
    name: adminUser.name,
    email: adminUser.email,
    permissions: ['*'],
    linkedStudentIds: [],
    assignedClasses: [],
  });
  setRefreshCookie(req, res, 'school', refreshToken);

  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: adminUser.id,
    actorName: adminUser.name,
    schoolId: school.id,
    action: 'SCHOOL_ADMIN_ACTIVATED',
    target: school.schoolCode,
    details: 'Temporary activation PIN verified & consumed; permanent password set.',
    ip: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: {
      id: adminUser.id,
      name: adminUser.name,
      email: adminUser.email,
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

authRouter.post('/auth/school/change-temp-password', async (req, res) => {
  const schema = z.object({
    schoolCode: z.string().trim().min(4).max(32),
    identifier: z.string().trim().min(2).max(150),
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(10, 'New password must be at least 10 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Complete all password fields.' });
    return;
  }
  const schoolCode = parsed.data.schoolCode.toUpperCase();
  const rateKey = `chgtemp:${req.ip}:${schoolCode}`;
  const rate = await checkRateLimit(rateKey, 6);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ error: `Too many attempts. Retry in ${rate.retryAfterSec}s.` });
    return;
  }

  const schools = await db.listAll<SchoolRecord>('schools');
  const school = schools.find((s) => s.schoolCode.toUpperCase() === schoolCode);
  if (!school) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid school credentials.' });
    return;
  }
  if (school.status === 'archived') {
    res.status(403).json({
      code: 'SCHOOL_ARCHIVED',
      error: 'This institution account is archived. Account changes are disabled.',
    });
    return;
  }
  if (school.status === 'suspended') {
    res.status(403).json({
      code: 'SCHOOL_SUSPENDED',
      error: 'This institution account is temporarily suspended due to pending subscription dues.',
    });
    return;
  }
  const users = await db.listBySchool<SchoolUser>('school_users', school.id);
  const user = users.find((u) => u.active !== false && matchesSchoolUserIdentifier(u, parsed.data.identifier));
  if (!user || !verifySecret(parsed.data.currentPassword, user.passwordHash)) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid current password or account identifier.' });
    return;
  }
  if (parsed.data.newPassword === parsed.data.currentPassword) {
    res.status(400).json({ error: 'Choose a new password different from the temporary password.' });
    return;
  }

  const now = new Date().toISOString();
  await clearRateLimit(rateKey);
  await db.update<SchoolUser>('school_users', user.id, {
    passwordHash: hashSecret(parsed.data.newPassword),
    mustChangePassword: false,
    activatedAt: user.activatedAt || now,
  });
  if (user.isPrimaryAdmin || user.id === school.adminUserId) {
    await db.update<SchoolRecord>('schools', school.id, {
      pinHash: '',
      pinActivatedAt: school.pinActivatedAt || now,
      mustChangePinOrPassword: false,
      activationStatus: 'active',
    });
  }

  const { token, refreshToken, expiresAt } = await createSession({
    userId: user.id,
    role: user.role,
    schoolId: school.id,
    name: user.name,
    email: user.email,
    permissions: user.permissions || [],
    linkedStudentIds: user.linkedStudentIds || [],
    assignedClasses: user.assignedClasses || [],
  });
  setRefreshCookie(req, res, 'school', refreshToken);

  await logAudit({
    actorRole: user.role,
    actorId: user.id,
    actorName: user.name,
    schoolId: school.id,
    action: 'SCHOOL_TEMP_PASSWORD_CHANGED',
    target: school.schoolCode,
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
      linkedStudentIds: user.linkedStudentIds || [],
      assignedClasses: user.assignedClasses || [],
    },
  });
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
  if (!school) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid School Code or activation PIN.' });
    return;
  }
  if (school.status === 'archived') {
    res.status(403).json({
      code: 'SCHOOL_ARCHIVED',
      error: 'This institution account is archived. Sign-in is disabled while historical records remain safely preserved.',
    });
    return;
  }
  if (school.status === 'suspended') {
    res.status(403).json({
      code: 'SCHOOL_SUSPENDED',
      error: 'This institution account is temporarily suspended due to pending subscription dues. Your data is safely preserved.',
    });
    return;
  }

  // Enforce revocation & expiration
  if (school.pinRevoked || !school.pinHash) {
    await recordRateLimitFailure(rateKey);
    res.status(403).json({
      code: 'PIN_REVOKED',
      error: 'Activation PIN is revoked or already consumed. Sign in with your username/email & password or request a new PIN.',
    });
    return;
  }
  if (school.pinExpiresAt && new Date(school.pinExpiresAt).getTime() <= Date.now()) {
    await db.update<SchoolRecord>('schools', school.id, { activationStatus: 'pin_expired' });
    await recordRateLimitFailure(rateKey);
    res.status(403).json({
      code: 'PIN_EXPIRED',
      error: 'This temporary activation PIN has expired. Ask the Developer to regenerate a new PIN.',
    });
    return;
  }

  // Do NOT allow PIN as the sole authentication factor for schools with a provisioned Admin account
  if (school.adminUserId) {
    const identifier = (parsed.data.identifier || '').trim().toLowerCase();
    if (!identifier) {
      res.status(400).json({
        requiresIdentifier: true,
        error: 'Enter your Admin username or email alongside the School Code and temporary PIN.',
      });
      return;
    }
    const adminUser = await db.getById<SchoolUser>('school_users', school.adminUserId, school.id);
    if (!adminUser || !matchesSchoolUserIdentifier(adminUser, identifier)) {
      await recordRateLimitFailure(rateKey);
      res.status(401).json({ error: 'Invalid School Code, Admin username/email, or PIN.' });
      return;
    }
  }

  if (!verifySecret(parsed.data.pin, school.pinHash)) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid School Code or 8-digit PIN.' });
    return;
  }

  // Mandatory first-time activation / password change
  if (school.mustChangePinOrPassword) {
    res.status(403).json({
      requiresActivation: true,
      error: 'First-time activation required: change your temporary PIN to a permanent password to continue.',
    });
    return;
  }

  await clearRateLimit(rateKey);
  const { token, refreshToken, expiresAt } = await createSession({
    userId: school.adminUserId || `admin:${school.id}`,
    role: 'SCHOOL_ADMIN',
    schoolId: school.id,
    name: `${school.name} Admin`,
    email: String(school.adminEmail || school.email || ''),
    permissions: ['*'],
    linkedStudentIds: [],
    assignedClasses: [],
  });
  setRefreshCookie(req, res, 'school', refreshToken);

  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: school.adminUserId || `admin:${school.id}`,
    actorName: `${school.name} Admin`,
    schoolId: school.id,
    action: 'SCHOOL_ADMIN_PIN_LOGIN',
    ip: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: {
      id: school.adminUserId || `admin:${school.id}`,
      name: `${school.name} Admin`,
      email: String(school.adminEmail || school.email || ''),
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
  email: z.string().trim().min(2).max(150).optional(),
  identifier: z.string().trim().min(2).max(150).optional(),
  password: z.string().min(1).max(128),
  role: z.enum(['SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT']).optional(),
});

authRouter.post('/auth/school/login', async (req, res) => {
  const parsed = portalLoginSchema.safeParse(req.body);
  const loginId = (parsed.success ? parsed.data.identifier || parsed.data.email || '' : '').trim().toLowerCase();
  if (!parsed.success || !loginId) {
    res.status(400).json({ error: 'School Code, username/email, and password are required.' });
    return;
  }
  const schoolCode = parsed.data.schoolCode.toUpperCase();
  const rateKey = `portal:${req.ip}:${schoolCode}:${loginId}`;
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
  if (school.status === 'archived') {
    res.status(403).json({
      code: 'SCHOOL_ARCHIVED',
      error: 'This institution account is archived. Sign-in is disabled while historical records remain safely preserved.',
    });
    return;
  }
  if (school.status === 'suspended') {
    res.status(403).json({
      code: 'SCHOOL_SUSPENDED',
      error: 'This institution account is temporarily suspended due to pending subscription dues. Your data is safely preserved.',
    });
    return;
  }

  const users = await db.listBySchool<SchoolUser>('school_users', school.id);
  const user = users.find((u) => matchesSchoolUserIdentifier(u, loginId) && u.active !== false);
  if (!user || !verifySecret(parsed.data.password, user.passwordHash)) {
    await recordRateLimitFailure(rateKey);
    res.status(401).json({ error: 'Invalid username/email or password for this school.' });
    return;
  }
  if (parsed.data.role && user.role !== parsed.data.role) {
    await recordRateLimitFailure(rateKey);
    res.status(403).json({ error: `Account does not belong to the ${parsed.data.role} portal.` });
    return;
  }
  if (user.mustChangePassword) {
    res.status(403).json({
      requiresPasswordChange: true,
      error: 'Temporary password detected. Please change your password before signing in.',
    });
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

// CSRF-protected rotating refresh token endpoint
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

  let freshSchool: SchoolRecord | null = null;
  let linkedStudentIds = existing.linkedStudentIds || [];
  let assignedClasses = existing.assignedClasses || [];
  let devAdminRole: DeveloperAdminRole = existing.adminRole || 'SUPER_ADMIN';
  let devTotpEnabled = false;

  if (scope === 'developer' && existing.userId !== 'env-developer') {
    const devAcc = await db.getById<DevAccount>('developer_accounts', existing.userId);
    if (!devAcc || devAcc.active === false) {
      await db.deleteById('sessions', existing.id);
      clearRefreshCookie(req, res, scope);
      res.status(401).json({ error: 'Developer account disabled.' });
      return;
    }
    devAdminRole = devAcc.adminRole || 'SUPER_ADMIN';
    devTotpEnabled = Boolean(devAcc.totpEnabled);
  }

  if (scope === 'school' && existing.schoolId) {
    freshSchool = await db.getById<SchoolRecord>('schools', existing.schoolId);
    if (!freshSchool) {
      await db.deleteById('sessions', existing.id);
      clearRefreshCookie(req, res, scope);
      res.status(401).json({ error: 'School no longer exists.' });
      return;
    }
    if (freshSchool.status === 'archived' || freshSchool.status === 'suspended') {
      await db.deleteById('sessions', existing.id);
      clearRefreshCookie(req, res, scope);
      res.status(403).json({
        code: freshSchool.status === 'archived' ? 'SCHOOL_ARCHIVED' : 'SCHOOL_SUSPENDED',
        error:
          freshSchool.status === 'archived'
            ? 'This institution account is archived. Active session ended.'
            : 'This institution account is temporarily suspended. Active session ended.',
      });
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
    adminRole: scope === 'developer' ? devAdminRole : undefined,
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
        adminRole: devAdminRole,
        totpEnabled: devTotpEnabled,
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
    let totpEnabled = false;
    if (req.auth.userId !== 'env-developer') {
      const acc = await db.getById<DevAccount>('developer_accounts', req.auth.userId);
      totpEnabled = Boolean(acc?.totpEnabled);
    }
    res.json({
      user: {
        id: req.auth.userId,
        name: req.auth.name,
        email: req.auth.email,
        role: 'DEVELOPER',
        adminRole: req.auth.adminRole || 'SUPER_ADMIN',
        totpEnabled,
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
