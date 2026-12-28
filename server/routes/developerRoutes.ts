import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db, getDatabaseStatus, isDuplicateKeyError, type CollectionName, type StoredDoc } from '../db/store.ts';
import {
  ALL_MODULE_KEYS,
  ERP_MODULES,
  INTEGRATION_STATUS,
  MAX_UPLOAD_BYTES,
  type DeveloperAdminRole,
  type SchoolStatus,
} from '../config.ts';
import {
  generateEightDigitPin,
  generateSchoolCode,
  hashSecret,
  sha256Hex,
  slugifySchool,
} from '../security/crypto.ts';
import {
  buildLegacyClassConfigs,
  normalizeClassConfigs,
  summarizeClassConfigs,
  type ClassConfigItem,
  type InstitutionType,
} from '../security/classConfig.ts';
import {
  createSignedPrivateUrl,
  deleteObject,
  readObjectBuffer,
  saveImageObject,
  savePdfObject,
} from '../security/storage.ts';
import {
  logAudit,
  requireDeveloper,
  requireDeveloperRole,
  revokeSchoolSessions,
  revokeUserSessions,
  type AuthenticatedRequest,
} from '../security/auth.ts';
import { generateAgreementPdf, generateSimpleDocumentPdf } from '../services/pdf.ts';
import { sendSubscriptionReminder, type ReminderChannel } from '../services/notifications.ts';
import { getQueueStatus } from '../services/queue.ts';
import {
  generateMonthlyInvoices,
  runOrphanMediaCleanup,
  runOverdueAndGraceCheck,
} from '../services/scheduler.ts';

export const developerRouter = Router();
developerRouter.use(requireDeveloper);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

interface SchoolDoc extends StoredDoc {
  id: string;
  schoolCode: string;
  slug: string;
  pinHash: string;
  institutionType?: InstitutionType;
  name: string;
  address: string;
  city: string;
  ownerName: string;
  primaryMobile: string;
  secondaryMobile: string;
  email: string;
  academicSession: string;
  classes: string[];
  sections: string[];
  classConfigs?: ClassConfigItem[];
  totalClasses?: number;
  totalSections?: number;
  facilities: string[];
  enabledModules: string[];
  monthlyFeePkr: number;
  paymentDueDay: number;
  gracePeriodDays: number;
  status: SchoolStatus;
  activationStatus?: 'pending_activation' | 'active' | 'pin_expired' | 'pin_revoked';
  adminUserId?: string;
  adminFullName?: string;
  adminUsername?: string;
  adminEmail?: string;
  adminPrimaryMobile?: string;
  adminSecondaryMobile?: string;
  pinExpiresAt?: string;
  pinRevoked?: boolean;
  pinActivatedAt?: string;
  mustChangePinOrPassword?: boolean;
  logoMediaId?: string;
  cnicFrontMediaId?: string;
  cnicBackMediaId?: string;
  archivedAt?: string;
  archiveReason?: string;
  previousStatus?: string;
}

interface MediaDoc extends StoredDoc {
  id: string;
  schoolId: string;
  kind: string;
  visibility: 'public' | 'private';
  filePath: string;
  storageDriver?: 'local' | 's3';
  mime: string;
  size: number;
  sha256: string;
}

interface InvoiceDoc extends StoredDoc {
  id: string;
  schoolId: string;
  schoolName: string;
  invoiceNumber: string;
  month: string; // YYYY-MM
  amountPkr: number;
  paidPkr: number;
  discountPkr: number;
  dueDate: string;
  graceEndDate: string;
  status: 'unpaid' | 'partial' | 'paid' | 'overdue' | 'waived' | 'voided';
  actionReason?: string;
  actionBy?: string;
  actionAt?: string;
}

interface LedgerDoc extends StoredDoc {
  id: string;
  schoolId: string;
  schoolName: string;
  type: 'invoice' | 'payment' | 'discount' | 'adjustment' | 'refund' | 'waive' | 'void';
  amountPkr: number; // positive for charge, negative or tracked by type
  method?: string;
  referenceNo?: string;
  receiptNumber?: string;
  notes: string;
  recordedBy: string;
  month?: string;
}

interface DevAdminDoc extends StoredDoc {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  adminRole?: DeveloperAdminRole;
  active?: boolean;
  totpEnabled?: boolean;
}

function resolveEffectiveActivationStatus(s: SchoolDoc): 'pending_activation' | 'active' | 'pin_expired' | 'pin_revoked' {
  if (s.pinRevoked) return 'pin_revoked';
  if (s.activationStatus === 'active' && !s.mustChangePinOrPassword) return 'active';
  if (s.pinExpiresAt && new Date(s.pinExpiresAt).getTime() <= Date.now() && s.activationStatus !== 'active') {
    return 'pin_expired';
  }
  return s.activationStatus || (s.pinHash ? 'active' : 'pin_revoked');
}

function sanitizeSchoolForResponse(s: SchoolDoc) {
  const { pinHash: _pin, ...rest } = s;
  const classConfigs =
    Array.isArray(s.classConfigs) && s.classConfigs.length > 0
      ? s.classConfigs
      : buildLegacyClassConfigs(s.classes || [], s.sections || []);
  const summary = summarizeClassConfigs(classConfigs);
  return {
    ...rest,
    institutionType: s.institutionType || 'school',
    classConfigs,
    totalClasses: summary.totalClasses,
    totalSections: summary.totalSections,
    activationStatus: resolveEffectiveActivationStatus(s),
    logoUrl: s.logoMediaId ? `/api/public/media/${s.logoMediaId}` : '',
    hasCnicFront: Boolean(s.cnicFrontMediaId),
    hasCnicBack: Boolean(s.cnicBackMediaId),
  };
}

// Compute live Developer Dashboard overview strictly from real database records
developerRouter.get('/overview', async (_req, res) => {
  const schools = await db.listAll<SchoolDoc>('schools');
  const invoices = await db.listAll<InvoiceDoc>('invoices');
  const ledger = await db.listAll<LedgerDoc>('ledger_entries');
  const agreements = await db.listAll<StoredDoc>('agreements');
  const reminders = await db.listAll<StoredDoc>('reminder_logs');

  const activeSchools = schools.filter((s) => s.status === 'active').length;
  const suspendedSchools = schools.filter((s) => s.status === 'suspended').length;
  const overdueSchools = schools.filter((s) => s.status === 'overdue').length;
  const pendingAgreement = schools.filter((s) => s.status === 'pending_agreement').length;

  const archivedSchools = schools.filter((s) => s.status === 'archived').length;

  const monthlyRecurringPkr = schools
    .filter((s) => s.status === 'active' || s.status === 'overdue')
    .reduce((sum, s) => sum + Number(s.monthlyFeePkr || 0), 0);

  const totalReceivedPkr = ledger
    .filter((e) => e.type === 'payment')
    .reduce((sum, e) => sum + Number(e.amountPkr || 0), 0);

  const totalRefundsPkr = ledger
    .filter((e) => e.type === 'refund')
    .reduce((sum, e) => sum + Number(e.amountPkr || 0), 0);

  const totalDiscountsPkr = ledger
    .filter((e) => e.type === 'discount')
    .reduce((sum, e) => sum + Number(e.amountPkr || 0), 0);

  const totalOutstandingPkr = invoices
    .filter((inv) => inv.status !== 'waived' && inv.status !== 'voided')
    .reduce((sum, inv) => {
      const due = Math.max(
        0,
        Number(inv.amountPkr || 0) - Number(inv.discountPkr || 0) - Number(inv.paidPkr || 0)
      );
      return sum + due;
    }, 0);

  // Build monthly revenue chart series strictly from ledger records
  const byMonth = new Map<string, { month: string; billed: number; collected: number }>();
  for (const inv of invoices) {
    const entry = byMonth.get(inv.month) || { month: inv.month, billed: 0, collected: 0 };
    entry.billed += Number(inv.amountPkr || 0) - Number(inv.discountPkr || 0);
    byMonth.set(inv.month, entry);
  }
  for (const item of ledger) {
    if (item.type === 'payment') {
      const m = item.month || item.createdAt.slice(0, 7);
      const entry = byMonth.get(m) || { month: m, billed: 0, collected: 0 };
      entry.collected += Number(item.amountPkr || 0);
      byMonth.set(m, entry);
    }
  }
  const revenueSeries = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));

  // Yearly revenue rollup strictly from real invoices & ledger payments
  const byYear = new Map<string, { year: string; billed: number; collected: number }>();
  for (const row of revenueSeries) {
    const yr = row.month.slice(0, 4);
    const yEntry = byYear.get(yr) || { year: yr, billed: 0, collected: 0 };
    yEntry.billed += row.billed;
    yEntry.collected += row.collected;
    byYear.set(yr, yEntry);
  }
  const yearlySeries = [...byYear.values()].sort((a, b) => a.year.localeCompare(b.year));

  res.json({
    metrics: {
      totalSchools: schools.length,
      activeSchools,
      pendingAgreement,
      overdueSchools,
      suspendedSchools,
      archivedSchools,
      signedAgreements: agreements.filter((a) => a.status === 'signed').length,
      monthlyRecurringPkr,
      totalReceivedPkr,
      totalRefundsPkr,
      totalDiscountsPkr,
      totalOutstandingPkr,
      remindersLogged: reminders.length,
    },
    revenueSeries,
    yearlySeries,
    modulesCatalog: ERP_MODULES,
    database: getDatabaseStatus(),
    queue: getQueueStatus(),
    integrations: INTEGRATION_STATUS,
  });
});

developerRouter.get('/schools', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
  const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
  const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';

  const result = await db.queryPage<SchoolDoc>('schools', {
    search,
    searchFields: ['name', 'schoolCode', 'city', 'ownerName', 'email', 'primaryMobile'],
    filters: statusFilter ? { status: statusFilter } : undefined,
    sortBy,
    sortDir,
    page,
    pageSize,
  });
  const invoices = await db.listAll<InvoiceDoc>('invoices');
  const enriched = result.items.map((s) => {
    const sInvoices = invoices.filter(
      (i) => i.schoolId === s.id && i.status !== 'waived' && i.status !== 'voided'
    );
    const outstandingPkr = sInvoices.reduce(
      (sum, i) => sum + Math.max(0, i.amountPkr - i.discountPkr - i.paidPkr),
      0
    );
    return { ...sanitizeSchoolForResponse(s), outstandingPkr };
  });
  res.json({
    schools: enriched,
    pagination: {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    },
  });
});

developerRouter.get('/schools/:id', async (req, res) => {
  const school = await db.getById<SchoolDoc>('schools', req.params.id);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const agreements = await db.listBySchool<StoredDoc>('agreements', school.id);
  const invoices = await db.listBySchool<InvoiceDoc>('invoices', school.id);
  const ledger = await db.listBySchool<LedgerDoc>('ledger_entries', school.id);
  const reminders = await db.listBySchool<StoredDoc>('reminder_logs', school.id);
  const siteConfigs = await db.listBySchool<StoredDoc>('public_site_configs', school.id);
  const students = await db.listBySchool<StoredDoc>('students', school.id);
  const staff = await db.listBySchool<StoredDoc>('staff', school.id);
  const schoolUsers = await db.listBySchool<StoredDoc>('school_users', school.id);
  const primaryAdmin = school.adminUserId
    ? schoolUsers.find((u) => u.id === school.adminUserId) || null
    : schoolUsers.find((u) => u.role === 'SCHOOL_ADMIN') || null;

  const classStudentCounts: Record<string, number> = {};
  for (const st of students) {
    const key = String(st.className || '').trim();
    if (key) classStudentCounts[key] = (classStudentCounts[key] || 0) + 1;
  }

  const sanitizedSchool = sanitizeSchoolForResponse(school);
  res.json({
    school: sanitizedSchool,
    adminAccount: primaryAdmin
      ? {
          id: primaryAdmin.id,
          name: primaryAdmin.name,
          username: String(primaryAdmin.username || school.adminUsername || ''),
          email: String(primaryAdmin.email || school.adminEmail || ''),
          primaryMobile: String(primaryAdmin.primaryMobile || school.adminPrimaryMobile || ''),
          secondaryMobile: String(primaryAdmin.secondaryMobile || school.adminSecondaryMobile || ''),
          active: primaryAdmin.active !== false,
          mustChangePassword: Boolean(primaryAdmin.mustChangePassword),
          activatedAt: String(primaryAdmin.activatedAt || school.pinActivatedAt || ''),
        }
      : null,
    classStudentCounts,
    agreements: agreements.map((a) => ({
      ...a,
      hasPdf: Boolean(a.pdfFilePath),
    })),
    invoices,
    ledger,
    reminders,
    siteConfig: siteConfigs[0] || null,
    counts: { students: students.length, staff: staff.length },
  });
});

const parseListField = (val: unknown): string[] => {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === 'string') {
    const t = val.trim();
    if (!t) return [];
    if (t.startsWith('[')) {
      try {
        const parsed = JSON.parse(t);
        if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
      } catch {
        // fallback to comma split
      }
    }
    return t.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
};

const registerSchoolSchema = z.object({
  institutionType: z.enum(['school', 'college', 'school_and_college', 'institute']).optional().default('school'),
  name: z.string().trim().min(2).max(160),
  address: z.string().trim().min(3).max(250),
  city: z.string().trim().min(2).max(80),
  ownerName: z.string().trim().min(2).max(120),
  primaryMobile: z.string().trim().min(7).max(25),
  secondaryMobile: z.string().trim().max(25).optional().default(''),
  email: z.string().trim().email().max(150),
  academicSession: z.string().trim().min(4).max(30),
  monthlyFeePkr: z.coerce.number().min(0).max(5000000),
  paymentDueDay: z.coerce.number().int().min(1).max(28),
  gracePeriodDays: z.coerce.number().int().min(0).max(60),
  // School Admin setup fields
  adminFullName: z.string().trim().min(2).max(120).optional(),
  adminUsername: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, 'Admin username must be 3–40 chars (letters, numbers, ., _, -).')
    .optional(),
  adminEmail: z.string().trim().email().max(150).optional(),
  adminPrimaryMobile: z.string().trim().min(7).max(25).optional(),
  adminSecondaryMobile: z.string().trim().max(25).optional().default(''),
  adminInitialPassword: z.string().min(10, 'Initial Admin password must be at least 10 characters.').max(128).optional().or(z.literal('')),
  pinMode: z.enum(['auto', 'manual']).optional().default('auto'),
  customPin: z.string().trim().regex(/^\d{8}$/, 'Activation PIN must be exactly 8 digits.').optional().or(z.literal('')),
  pinExpiryHours: z.coerce.number().int().min(1).max(168).optional().default(48),
});

function generateTempPassword(): string {
  const bytes = crypto.randomBytes(9).toString('base64url');
  return `EdV!${bytes}9`;
}

developerRouter.post(
  '/schools',
  requireDeveloperRole(['SUPER_ADMIN', 'SUPPORT_ADMIN']),
  upload.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'cnicFront', maxCount: 1 },
    { name: 'cnicBack', maxCount: 1 },
  ]),
  async (req: AuthenticatedRequest, res) => {
    const parsed = registerSchoolSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid school registration data.' });
      return;
    }

    // Validate structured classConfigs if provided, or fall back safely to explicit legacy lists (never auto-enable all defaults)
    let classConfigs: ClassConfigItem[] = [];
    if (req.body.classConfigs !== undefined && String(req.body.classConfigs).trim() !== '') {
      const normalized = normalizeClassConfigs(req.body.classConfigs);
      if (normalized.error) {
        res.status(400).json({ error: normalized.error });
        return;
      }
      classConfigs = normalized.items;
      if (classConfigs.filter((c) => c.enabled).length === 0) {
        res.status(400).json({ error: 'Select or add at least one active class for this institution.' });
        return;
      }
    } else {
      const legacyClasses = parseListField(req.body.classes);
      const legacySections = parseListField(req.body.sections);
      if (legacyClasses.length === 0) {
        res.status(400).json({ error: 'Please configure at least one class.' });
        return;
      }
      classConfigs = buildLegacyClassConfigs(legacyClasses, legacySections);
    }

    if (parsed.data.pinMode === 'manual' && !parsed.data.customPin) {
      res.status(400).json({ error: 'Enter an 8-digit activation PIN or switch to Auto-Generate.' });
      return;
    }

    const existingSchools = await db.listAll<SchoolDoc>('schools');
    const existingCodes = new Set(existingSchools.map((s) => s.schoolCode));
    const existingSlugs = new Set(existingSchools.map((s) => s.slug));

    const schoolId = crypto.randomUUID();
    const schoolCode = generateSchoolCode(parsed.data.name, existingCodes);
    const plainPin =
      parsed.data.pinMode === 'manual' && parsed.data.customPin
        ? parsed.data.customPin
        : generateEightDigitPin(); // Shown ONCE in this response only!

    const adminFullName = parsed.data.adminFullName || parsed.data.ownerName;
    const adminEmail = (parsed.data.adminEmail || parsed.data.email).toLowerCase();
    const adminUsername = (
      parsed.data.adminUsername ||
      `admin-${schoolCode.slice(-4).toLowerCase()}`
    ).toLowerCase();
    const adminPrimaryMobile = parsed.data.adminPrimaryMobile || parsed.data.primaryMobile;
    const adminSecondaryMobile = parsed.data.adminSecondaryMobile || '';
    const tempPassword =
      parsed.data.adminInitialPassword && parsed.data.adminInitialPassword.length >= 10
        ? parsed.data.adminInitialPassword
        : generateTempPassword();
    const pinExpiresAt = new Date(
      Date.now() + parsed.data.pinExpiryHours * 60 * 60 * 1000
    ).toISOString();

    let slug = slugifySchool(parsed.data.name);
    if (existingSlugs.has(slug)) {
      slug = `${slug}-${schoolCode.slice(-4).toLowerCase()}`;
    }

    const classSummary = summarizeClassConfigs(classConfigs);
    const facilities = parseListField(req.body.facilities);
    const requestedModules = parseListField(req.body.enabledModules);
    const enabledModules = requestedModules.length
      ? requestedModules.filter((m) => (ALL_MODULE_KEYS as string[]).includes(m))
      : [...ALL_MODULE_KEYS];

    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    let logoMediaId = '';
    let cnicFrontMediaId = '';
    let cnicBackMediaId = '';

    try {
      const now = new Date().toISOString();
      if (files?.logo?.[0]) {
        const saved = await saveImageObject(schoolId, files.logo[0].buffer, 'logo', 'public');
        logoMediaId = crypto.randomUUID();
        await db.insert<MediaDoc>('media_files', {
          id: logoMediaId,
          schoolId,
          kind: 'logo',
          visibility: 'public',
          filePath: saved.filePath,
          storageDriver: saved.storageDriver,
          mime: saved.mime,
          size: saved.size,
          sha256: saved.sha256,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (files?.cnicFront?.[0]) {
        const saved = await saveImageObject(schoolId, files.cnicFront[0].buffer, 'cnic-front', 'private');
        cnicFrontMediaId = crypto.randomUUID();
        await db.insert<MediaDoc>('media_files', {
          id: cnicFrontMediaId,
          schoolId,
          kind: 'cnic_front',
          visibility: 'private',
          filePath: saved.filePath,
          storageDriver: saved.storageDriver,
          mime: saved.mime,
          size: saved.size,
          sha256: saved.sha256,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (files?.cnicBack?.[0]) {
        const saved = await saveImageObject(schoolId, files.cnicBack[0].buffer, 'cnic-back', 'private');
        cnicBackMediaId = crypto.randomUUID();
        await db.insert<MediaDoc>('media_files', {
          id: cnicBackMediaId,
          schoolId,
          kind: 'cnic_back',
          visibility: 'private',
          filePath: saved.filePath,
          storageDriver: saved.storageDriver,
          mime: saved.mime,
          size: saved.size,
          sha256: saved.sha256,
          createdAt: now,
          updatedAt: now,
        });
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid uploaded image.' });
      return;
    }

    const now = new Date().toISOString();
    const adminUserId = crypto.randomUUID();
    const school: SchoolDoc = {
      id: schoolId,
      schoolCode,
      slug,
      pinHash: hashSecret(plainPin),
      institutionType: parsed.data.institutionType,
      name: parsed.data.name,
      address: parsed.data.address,
      city: parsed.data.city,
      ownerName: parsed.data.ownerName,
      primaryMobile: parsed.data.primaryMobile,
      secondaryMobile: parsed.data.secondaryMobile,
      email: parsed.data.email.toLowerCase(),
      academicSession: parsed.data.academicSession,
      classes: classSummary.classes,
      sections: classSummary.sections,
      classConfigs,
      totalClasses: classSummary.totalClasses,
      totalSections: classSummary.totalSections,
      facilities,
      enabledModules,
      monthlyFeePkr: parsed.data.monthlyFeePkr,
      paymentDueDay: parsed.data.paymentDueDay,
      gracePeriodDays: parsed.data.gracePeriodDays,
      status: 'pending_agreement',
      activationStatus: 'pending_activation',
      adminUserId,
      adminFullName,
      adminUsername,
      adminEmail,
      adminPrimaryMobile,
      adminSecondaryMobile,
      pinExpiresAt,
      pinRevoked: false,
      pinActivatedAt: '',
      mustChangePinOrPassword: true,
      logoMediaId,
      cnicFrontMediaId,
      cnicBackMediaId,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('schools', school);

    // Create dedicated primary SCHOOL_ADMIN account (hashed password, must change on activation/first sign-in)
    try {
      await db.createStrict('school_users', {
        id: adminUserId,
        schoolId,
        name: adminFullName,
        username: adminUsername,
        email: adminEmail,
        primaryMobile: adminPrimaryMobile,
        secondaryMobile: adminSecondaryMobile,
        passwordHash: hashSecret(tempPassword),
        role: 'SCHOOL_ADMIN',
        isPrimaryAdmin: true,
        mustChangePassword: true,
        activatedAt: '',
        permissions: ['*'],
        linkedStudentIds: [],
        assignedClasses: [],
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      await db.deleteById('schools', schoolId).catch(() => {});
      if (isDuplicateKeyError(err)) {
        res.status(409).json({ error: 'Admin username or email already exists for this school.' });
        return;
      }
      throw err;
    }

    // Initialize empty customizable public website configuration
    await db.insert('public_site_configs', {
      id: crypto.randomUUID(),
      schoolId,
      tagline: `Quality Education in ${school.city}`,
      aboutText: `${school.name} welcomes students and families for academic session ${school.academicSession}.`,
      primaryColor: '#0B4F3F',
      secondaryColor: '#1E293B',
      heroImageUrl: '',
      programs: [],
      activities: [],
      contactHours: 'Monday – Saturday, 8:00 AM – 2:00 PM',
      showToppers: true,
      showStaff: true,
      createdAt: now,
      updatedAt: now,
    });

    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'SCHOOL_REGISTERED',
      target: schoolCode,
      details: `Registered ${school.institutionType} "${school.name}" (${classSummary.totalClasses} classes, ${classSummary.totalSections} sections, admin=${adminUsername}, pinExpires=${pinExpiresAt})`,
      ip: req.ip,
    });

    res.status(201).json({
      school: sanitizeSchoolForResponse(school),
      oneTimeCredentials: {
        schoolCode,
        adminUsername,
        adminEmail,
        plainPin,
        tempPassword,
        pinExpiresAt,
        notice: 'Save these credentials now. The PIN and temporary password are stored strictly hashed, expire automatically, and must be changed during first activation.',
      },
    });
  }
);

// Serve private owner CNIC documents ONLY to authenticated Developer
developerRouter.get('/schools/:id/documents/:docType', async (req, res) => {
  const school = await db.getById<SchoolDoc>('schools', req.params.id);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const mediaId =
    req.params.docType === 'cnic-front'
      ? school.cnicFrontMediaId
      : req.params.docType === 'cnic-back'
      ? school.cnicBackMediaId
      : req.params.docType === 'logo'
      ? school.logoMediaId
      : '';
  if (!mediaId) {
    res.status(404).json({ error: 'Document not uploaded for this school.' });
    return;
  }
  const media = await db.getById<MediaDoc>('media_files', mediaId);
  if (!media) {
    res.status(404).json({ error: 'Document record missing.' });
    return;
  }
  const driver = media.storageDriver || 'local';
  if (driver === 's3') {
    const signed = await createSignedPrivateUrl(media.filePath, 's3', 300);
    if (signed) {
      res.redirect(302, signed);
      return;
    }
  }
  const buf = await readObjectBuffer(media.filePath, driver);
  if (!buf) {
    res.status(404).json({ error: 'Document file missing on storage.' });
    return;
  }
  res.setHeader('Content-Type', media.mime);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
});

// Replace school logo or private Owner CNIC Front/Back securely
developerRouter.post(
  '/schools/:id/documents',
  upload.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'cnicFront', maxCount: 1 },
    { name: 'cnicBack', maxCount: 1 },
  ]),
  async (req: AuthenticatedRequest, res) => {
    const school = await db.getById<SchoolDoc>('schools', req.params.id);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const patch: Partial<SchoolDoc> = {};
    const now = new Date().toISOString();

    const swapDoc = async (
      field: 'logoMediaId' | 'cnicFrontMediaId' | 'cnicBackMediaId',
      file: Express.Multer.File,
      kind: string,
      visibility: 'public' | 'private',
      prefix: string
    ) => {
      const saved = await saveImageObject(school.id, file.buffer, prefix, visibility);
      const newMediaId = crypto.randomUUID();
      await db.insert<MediaDoc>('media_files', {
        id: newMediaId,
        schoolId: school.id,
        kind,
        visibility,
        filePath: saved.filePath,
        storageDriver: saved.storageDriver,
        mime: saved.mime,
        size: saved.size,
        sha256: saved.sha256,
        createdAt: now,
        updatedAt: now,
      });
      const oldId = school[field];
      if (oldId) {
        const oldMedia = await db.getById<MediaDoc>('media_files', oldId, school.id);
        if (oldMedia?.filePath) {
          await deleteObject(oldMedia.filePath, oldMedia.storageDriver || 'local');
          await db.deleteById('media_files', oldMedia.id, school.id);
        }
      }
      patch[field] = newMediaId;
    };

    try {
      if (files?.logo?.[0]) await swapDoc('logoMediaId', files.logo[0], 'logo', 'public', 'logo');
      if (files?.cnicFront?.[0]) await swapDoc('cnicFrontMediaId', files.cnicFront[0], 'cnic_front', 'private', 'cnic-front');
      if (files?.cnicBack?.[0]) await swapDoc('cnicBackMediaId', files.cnicBack[0], 'cnic_back', 'private', 'cnic-back');
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Document replacement failed.' });
      return;
    }

    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'Attach at least one logo or CNIC image file to replace.' });
      return;
    }

    const updated = await db.update<SchoolDoc>('schools', school.id, patch);
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: school.id,
      action: 'SCHOOL_DOCUMENTS_REPLACED',
      target: Object.keys(patch).join(', '),
      ip: req.ip,
    });
    res.json({ school: updated ? sanitizeSchoolForResponse(updated) : null });
  }
);

const updateSchoolSchema = z.object({
  institutionType: z.enum(['school', 'college', 'school_and_college', 'institute']).optional(),
  name: z.string().trim().min(2).max(160).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(3).max(250).optional(),
  ownerName: z.string().trim().min(2).max(120).optional(),
  primaryMobile: z.string().trim().min(7).max(25).optional(),
  secondaryMobile: z.string().trim().max(25).optional(),
  email: z.string().trim().email().max(150).optional(),
  academicSession: z.string().trim().min(4).max(30).optional(),
  monthlyFeePkr: z.coerce.number().min(0).max(5000000).optional(),
  paymentDueDay: z.coerce.number().int().min(1).max(28).optional(),
  gracePeriodDays: z.coerce.number().int().min(0).max(60).optional(),
  enabledModules: z.array(z.string()).optional(),
  status: z.enum(['pending_agreement', 'active', 'overdue', 'suspended']).optional(),
});

developerRouter.patch('/schools/:id', async (req: AuthenticatedRequest, res) => {
  const parsed = updateSchoolSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update fields.' });
    return;
  }
  const existing = await db.getById<SchoolDoc>('schools', req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const patch: Partial<SchoolDoc> = { ...parsed.data };
  if (parsed.data.enabledModules) {
    patch.enabledModules = parsed.data.enabledModules.filter((m) =>
      (ALL_MODULE_KEYS as string[]).includes(m)
    );
  }
  const updated = await db.update<SchoolDoc>('schools', existing.id, patch);

  if (parsed.data.status === 'suspended' && existing.status !== 'suspended') {
    await revokeSchoolSessions(existing.id);
  }

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId: existing.id,
    action: 'SCHOOL_UPDATED',
    target: existing.schoolCode,
    details: JSON.stringify(parsed.data),
    ip: req.ip,
  });

  res.json({ school: updated ? sanitizeSchoolForResponse(updated) : null });
});

// Edit class & section configuration safely (preserves student links on rename or disable!)
developerRouter.patch(
  '/schools/:id/classes',
  requireDeveloperRole(['SUPER_ADMIN', 'SUPPORT_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const school = await db.getById<SchoolDoc>('schools', req.params.id);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    const normalized = normalizeClassConfigs(req.body?.classConfigs);
    if (normalized.error) {
      res.status(400).json({ error: normalized.error });
      return;
    }
    if (normalized.items.filter((c) => c.enabled).length === 0) {
      res.status(400).json({ error: 'Keep at least one active class enabled.' });
      return;
    }

    const oldConfigs =
      Array.isArray(school.classConfigs) && school.classConfigs.length > 0
        ? school.classConfigs
        : buildLegacyClassConfigs(school.classes || [], school.sections || []);
    const oldById = new Map(oldConfigs.map((c) => [c.id, c]));
    const newIds = new Set(normalized.items.map((c) => c.id));

    const students = await db.listBySchool<StoredDoc>('students', school.id);
    const studentCountByName = new Map<string, number>();
    const studentCountById = new Map<string, number>();
    for (const s of students) {
      const cname = String(s.className || '').trim().toLowerCase();
      if (cname) studentCountByName.set(cname, (studentCountByName.get(cname) || 0) + 1);
      const cid = String(s.classId || '').trim();
      if (cid) studentCountById.set(cid, (studentCountById.get(cid) || 0) + 1);
    }

    const warnings: string[] = [];
    const finalConfigs: ClassConfigItem[] = [...normalized.items];

    // Never orphan existing students when a class is deleted: keep it disabled instead!
    for (const oldClass of oldConfigs) {
      if (!newIds.has(oldClass.id)) {
        const count =
          (studentCountById.get(oldClass.id) || 0) ||
          (studentCountByName.get(oldClass.name.toLowerCase()) || 0);
        if (count > 0) {
          finalConfigs.push({ ...oldClass, enabled: false, order: finalConfigs.length });
          warnings.push(
            `Class "${oldClass.name}" has ${count} enrolled student(s) and was disabled instead of deleted so records stay linked.`
          );
        }
      }
    }

    // Safely propagate class renames across student & academic records inside this school only
    const renameMap = new Map<string, { oldName: string; newName: string; classId: string }>();
    for (const nc of normalized.items) {
      const oc = oldById.get(nc.id);
      if (oc && oc.name !== nc.name) {
        renameMap.set(oc.name.toLowerCase(), { oldName: oc.name, newName: nc.name, classId: nc.id });
      }
    }

    let migratedRecords = 0;
    if (renameMap.size > 0) {
      const batchUpdates: Array<{
        collection: CollectionName;
        id: string;
        schoolId: string;
        patch: Record<string, unknown>;
      }> = [];

      const classCollections = [
        'students',
        'fee_challans',
        'homework',
        'timetable',
        'exams',
        'exam_results',
        'certificates',
        'attendance',
      ] as const;

      for (const col of classCollections) {
        const docs = await db.listBySchool<StoredDoc>(col, school.id);
        for (const doc of docs) {
          const curName = String(doc.className || '').trim().toLowerCase();
          const curId = String(doc.classId || '').trim();
          const byName = renameMap.get(curName);
          const byId = curId
            ? Array.from(renameMap.values()).find((r) => r.classId === curId)
            : undefined;
          const match = byId || byName;
          if (match && (String(doc.className || '') !== match.newName || curId !== match.classId)) {
            batchUpdates.push({
              collection: col,
              id: doc.id,
              schoolId: school.id,
              patch: { className: match.newName, classId: match.classId },
            });
          }
        }
      }

      // Admission applications (applyingForClass + classId)
      const admissions = await db.listBySchool<StoredDoc>('admission_applications', school.id);
      for (const adm of admissions) {
        const curName = String(adm.applyingForClass || '').trim().toLowerCase();
        const curId = String(adm.classId || '').trim();
        const match =
          (curId ? Array.from(renameMap.values()).find((r) => r.classId === curId) : undefined) ||
          renameMap.get(curName);
        if (match && (String(adm.applyingForClass || '') !== match.newName || curId !== match.classId)) {
          batchUpdates.push({
            collection: 'admission_applications',
            id: adm.id,
            schoolId: school.id,
            patch: { applyingForClass: match.newName, classId: match.classId },
          });
        }
      }

      // Teacher assignedClasses arrays inside this school
      const users = await db.listBySchool<StoredDoc>('school_users', school.id);
      for (const u of users) {
        if (!Array.isArray(u.assignedClasses) || u.assignedClasses.length === 0) continue;
        let changed = false;
        const nextAssigned = (u.assignedClasses as string[]).map((cn) => {
          const m = renameMap.get(String(cn).trim().toLowerCase());
          if (m) {
            changed = true;
            return m.newName;
          }
          return cn;
        });
        if (changed) {
          batchUpdates.push({
            collection: 'school_users',
            id: u.id,
            schoolId: school.id,
            patch: { assignedClasses: nextAssigned },
          });
        }
      }

      // Public website config (programs entries matching old class names)
      const siteConfigs = await db.listBySchool<StoredDoc>('public_site_configs', school.id);
      for (const cfg of siteConfigs) {
        if (!Array.isArray(cfg.programs) || cfg.programs.length === 0) continue;
        let changed = false;
        const nextPrograms = (cfg.programs as string[]).map((p) => {
          const m = renameMap.get(String(p).trim().toLowerCase());
          if (m) {
            changed = true;
            return m.newName;
          }
          return p;
        });
        if (changed) {
          batchUpdates.push({
            collection: 'public_site_configs',
            id: cfg.id,
            schoolId: school.id,
            patch: { programs: nextPrograms },
          });
        }
      }

      // Execute all rename updates inside a single atomic transaction (no partial updates!)
      migratedRecords = await db.runBatchUpdatesAtomic(batchUpdates);
    }

    const finalNormalized = finalConfigs.map((c, idx) => ({ ...c, order: idx }));
    const summary = summarizeClassConfigs(finalNormalized);
    const updated = await db.update<SchoolDoc>('schools', school.id, {
      institutionType:
        req.body?.institutionType &&
        ['school', 'college', 'school_and_college', 'institute'].includes(req.body.institutionType)
          ? (req.body.institutionType as InstitutionType)
          : school.institutionType || 'school',
      classConfigs: finalNormalized,
      classes: summary.classes,
      sections: summary.sections,
      totalClasses: summary.totalClasses,
      totalSections: summary.totalSections,
    });

    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: school.id,
      action: 'CLASS_CONFIG_UPDATED',
      target: school.schoolCode,
      details: `Classes=${summary.totalClasses}, sections=${summary.totalSections}, migrated=${migratedRecords}, renamed=${renameMap.size}`,
      ip: req.ip,
    });

    res.json({
      school: updated ? sanitizeSchoolForResponse(updated) : null,
      migratedRecords,
      warnings,
    });
  }
);

developerRouter.post(
  '/schools/:id/rotate-pin',
  requireDeveloperRole(['SUPER_ADMIN', 'SUPPORT_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const school = await db.getById<SchoolDoc>('schools', req.params.id);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    const rotateSchema = z.object({
      customPin: z.string().trim().regex(/^\d{8}$/, 'Activation PIN must be exactly 8 digits.').optional(),
      expiresInHours: z.coerce.number().int().min(1).max(168).optional().default(48),
    });
    const parsed = rotateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PIN configuration.' });
      return;
    }
    const plainPin = parsed.data.customPin || generateEightDigitPin();
    const pinExpiresAt = new Date(
      Date.now() + parsed.data.expiresInHours * 60 * 60 * 1000
    ).toISOString();
    await db.update<SchoolDoc>('schools', school.id, {
      pinHash: hashSecret(plainPin),
      pinExpiresAt,
      pinRevoked: false,
      activationStatus: 'pending_activation',
      mustChangePinOrPassword: true,
    });
    if (school.adminUserId) {
      await db.update('school_users', school.adminUserId, { mustChangePassword: true });
    }
    await revokeSchoolSessions(school.id);
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: school.id,
      action: 'SCHOOL_PIN_ROTATED',
      target: school.schoolCode,
      details: `Temporary activation PIN regenerated; expires ${pinExpiresAt}`,
      ip: req.ip,
    });
    res.json({
      oneTimeCredentials: {
        schoolCode: school.schoolCode,
        adminUsername: school.adminUsername || '',
        adminEmail: school.adminEmail || school.email,
        plainPin,
        pinExpiresAt,
        notice: 'Previous PIN invalidated and active school sessions revoked. Save this temporary activation PIN once.',
      },
    });
  }
);

developerRouter.post(
  '/schools/:id/revoke-pin',
  requireDeveloperRole(['SUPER_ADMIN', 'SUPPORT_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const school = await db.getById<SchoolDoc>('schools', req.params.id);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    await db.update<SchoolDoc>('schools', school.id, {
      pinHash: '',
      pinRevoked: true,
      activationStatus: 'pin_revoked',
      mustChangePinOrPassword: true,
    });
    await revokeSchoolSessions(school.id);
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: school.id,
      action: 'SCHOOL_PIN_REVOKED',
      target: school.schoolCode,
      details: reason || 'Activation PIN revoked by Developer.',
      ip: req.ip,
    });
    const fresh = await db.getById<SchoolDoc>('schools', school.id);
    res.json({ ok: true, school: fresh ? sanitizeSchoolForResponse(fresh) : null });
  }
);

// Create & digitally sign Service Agreement -> generates and preserves real PDF
const signAgreementSchema = z.object({
  signerName: z.string().trim().min(2).max(120),
  signatureDataUrl: z.string().startsWith('data:image/png;base64,').max(600000),
  customNotes: z.string().trim().max(500).optional().default(''),
});

developerRouter.post('/schools/:id/agreements/sign', async (req: AuthenticatedRequest, res) => {
  const school = await db.getById<SchoolDoc>('schools', req.params.id);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const parsed = signAgreementSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Signer name and valid drawn PNG signature are required.' });
    return;
  }

  const now = new Date().toISOString();
  const agreementNumber = `AGR-${school.schoolCode.slice(-4)}-${Date.now().toString().slice(-6)}`;
  const clauses = [
    `a) Subscription Charges: Client School agrees to pay PKR ${school.monthlyFeePkr.toLocaleString('en-PK')} per month to EdVance Pakistan for the enabled ERP modules and public school website.`,
    `b) Payment Date & Grace Period: Monthly invoices are due on day ${school.paymentDueDay} of each month. A grace period of ${school.gracePeriodDays} days applies after the due date.`,
    `c) Suspension Terms: If dues remain unpaid after the grace period, portal access may be temporarily suspended. Access is restored promptly upon verified payment.`,
    `d) Data Protection & Retention: School records remain strictly isolated per tenant and are never deleted because of unpaid fees. EdVance Pakistan preserves school backups and private CNIC documents securely.`,
    `e) Service Scope: Platform updates, technical support, and enabled modules are managed exclusively by EdVance Pakistan via the private Developer console.`,
    `f) Cancellation Terms: Either party may terminate service with 30 days written notice. Full data export is available prior to archival.`,
  ];
  if (parsed.data.customNotes) {
    clauses.push(`g) Additional Terms: ${parsed.data.customNotes}`);
  }

  const integrityHash = sha256Hex(
    JSON.stringify({
      agreementNumber,
      schoolId: school.id,
      monthlyFeePkr: school.monthlyFeePkr,
      clauses,
      signerName: parsed.data.signerName,
      signedAt: now,
    })
  );

  const pdfBuffer = await generateAgreementPdf({
    agreementNumber,
    schoolName: school.name,
    schoolCode: school.schoolCode,
    city: school.city,
    address: school.address,
    ownerName: school.ownerName,
    primaryMobile: school.primaryMobile,
    email: school.email,
    monthlyFeePkr: school.monthlyFeePkr,
    paymentDueDay: school.paymentDueDay,
    gracePeriodDays: school.gracePeriodDays,
    enabledModules: school.enabledModules || [],
    clauses,
    signerName: parsed.data.signerName,
    signedAt: now,
    signatureDataUrl: parsed.data.signatureDataUrl,
    documentHash: integrityHash,
  });

  const savedPdf = await savePdfObject(school.id, pdfBuffer, agreementNumber);
  const agreement = {
    id: crypto.randomUUID(),
    schoolId: school.id,
    agreementNumber,
    signerName: parsed.data.signerName,
    signedAt: now,
    monthlyFeePkr: school.monthlyFeePkr,
    paymentDueDay: school.paymentDueDay,
    gracePeriodDays: school.gracePeriodDays,
    clauses,
    documentHash: integrityHash,
    pdfFilePath: savedPdf.filePath,
    storageDriver: savedPdf.storageDriver,
    status: 'signed',
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('agreements', agreement);

  // Activate school automatically once service agreement is signed
  if (school.status === 'pending_agreement') {
    await db.update<SchoolDoc>('schools', school.id, { status: 'active' });
  }

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId: school.id,
    action: 'AGREEMENT_SIGNED',
    target: agreementNumber,
    details: `Signed by ${parsed.data.signerName}; SHA-256 ${integrityHash.slice(0, 16)}...`,
    ip: req.ip,
  });

  res.status(201).json({ agreement: { ...agreement, hasPdf: true } });
});

developerRouter.get('/agreements/:id/pdf', async (req, res) => {
  const agreement = await db.getById<StoredDoc & { pdfFilePath?: string; storageDriver?: 'local' | 's3'; agreementNumber?: string }>(
    'agreements',
    req.params.id
  );
  if (!agreement || !agreement.pdfFilePath) {
    res.status(404).json({ error: 'Agreement PDF not found.' });
    return;
  }
  const driver = agreement.storageDriver || 'local';
  const buf = await readObjectBuffer(agreement.pdfFilePath, driver);
  if (!buf) {
    res.status(404).json({ error: 'PDF file missing on storage.' });
    return;
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${(agreement.agreementNumber || 'agreement').replace(/[^a-zA-Z0-9_-]/g, '')}.pdf"`
  );
  res.send(buf);
});

// Financial Ledger & Monthly Invoice Generation (server-side paginated & indexed)
developerRouter.get('/ledger', async (req, res) => {
  const schoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));

  const [invPage, entryPage] = await Promise.all([
    db.queryPage<InvoiceDoc>('invoices', {
      schoolId: schoolId || undefined,
      search,
      searchFields: ['invoiceNumber', 'schoolName', 'month'],
      filters: { ...(status ? { status } : {}), ...(month ? { month } : {}) },
      page,
      pageSize,
    }),
    db.queryPage<LedgerDoc>('ledger_entries', {
      schoolId: schoolId || undefined,
      search,
      searchFields: ['schoolName', 'referenceNo', 'receiptNumber', 'notes', 'type'],
      filters: month ? { month } : undefined,
      page,
      pageSize,
    }),
  ]);
  res.json({
    invoices: invPage.items,
    entries: entryPage.items,
    invoicesPagination: {
      total: invPage.total,
      page: invPage.page,
      pageSize: invPage.pageSize,
      totalPages: invPage.totalPages,
    },
    entriesPagination: {
      total: entryPage.total,
      page: entryPage.page,
      pageSize: entryPage.pageSize,
      totalPages: entryPage.totalPages,
    },
  });
});

developerRouter.post('/billing/generate-monthly', requireDeveloperRole(['SUPER_ADMIN', 'BILLING_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const monthInput = typeof req.body.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month)
    ? req.body.month
    : new Date().toISOString().slice(0, 7);

  // Uses strict DB partial unique index (schoolId, month) so concurrent instances cannot duplicate invoices!
  const created = await generateMonthlyInvoices(monthInput, req.auth!.name, req.auth!.userId);
  res.json({ month: monthInput, generatedCount: created.length, invoices: created });
});

// Automatic overdue detection & suspension after grace period (data is NEVER deleted)
developerRouter.post('/billing/check-overdue', requireDeveloperRole(['SUPER_ADMIN', 'BILLING_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const result = await runOverdueAndGraceCheck(req.auth!.name, req.auth!.userId);
  res.json(result);
});

// Record payment / discount / adjustment / refund with auto-reactivation on cleared balance
const ledgerTxSchema = z.object({
  schoolId: z.string().min(1),
  invoiceId: z.string().optional(),
  type: z.enum(['payment', 'discount', 'adjustment', 'refund']),
  amountPkr: z.coerce.number().positive().max(10000000),
  method: z.string().trim().max(60).optional().default('Manual / Bank Transfer'),
  referenceNo: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().min(2).max(300),
});

developerRouter.post('/ledger/entry', requireDeveloperRole(['SUPER_ADMIN', 'BILLING_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const parsed = ledgerTxSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ledger entry.' });
    return;
  }
  const school = await db.getById<SchoolDoc>('schools', parsed.data.schoolId);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const now = new Date().toISOString();
  const receiptNumber = `RCP-${Date.now().toString().slice(-6)}-${crypto.randomInt(10, 99)}`;

  let month = now.slice(0, 7);
  if (parsed.data.invoiceId) {
    const inv = await db.getById<InvoiceDoc>('invoices', parsed.data.invoiceId, school.id);
    if (!inv) {
      res.status(404).json({ error: 'Referenced invoice not found for this school.' });
      return;
    }
    month = inv.month;
    let paidPkr = inv.paidPkr;
    let discountPkr = inv.discountPkr;
    if (parsed.data.type === 'payment') paidPkr += parsed.data.amountPkr;
    if (parsed.data.type === 'discount') discountPkr += parsed.data.amountPkr;
    if (parsed.data.type === 'refund') paidPkr = Math.max(0, paidPkr - parsed.data.amountPkr);
    const remaining = inv.amountPkr - discountPkr - paidPkr;
    const status: InvoiceDoc['status'] =
      remaining <= 0 ? 'paid' : paidPkr > 0 ? 'partial' : inv.status;
    await db.update<InvoiceDoc>('invoices', inv.id, { paidPkr, discountPkr, status });
  }

  const entry: LedgerDoc = {
    id: crypto.randomUUID(),
    schoolId: school.id,
    schoolName: school.name,
    type: parsed.data.type,
    amountPkr: parsed.data.amountPkr,
    method: parsed.data.method,
    referenceNo: parsed.data.referenceNo || receiptNumber,
    receiptNumber,
    notes: parsed.data.notes,
    recordedBy: req.auth!.name,
    month,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('ledger_entries', entry);

  // Reactivate school automatically if all invoices are settled after a verified payment/discount
  if (parsed.data.type === 'payment' || parsed.data.type === 'discount') {
    const schoolInvoices = await db.listBySchool<InvoiceDoc>('invoices', school.id);
    const totalRemaining = schoolInvoices.reduce(
      (sum, i) => sum + Math.max(0, i.amountPkr - i.discountPkr - i.paidPkr),
      0
    );
    if (totalRemaining <= 0 && (school.status === 'suspended' || school.status === 'overdue')) {
      await db.update<SchoolDoc>('schools', school.id, { status: 'active' });
    }
  }

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId: school.id,
    action: `LEDGER_${parsed.data.type.toUpperCase()}`,
    target: receiptNumber,
    details: `PKR ${parsed.data.amountPkr} — ${parsed.data.notes}`,
    ip: req.ip,
  });

  res.status(201).json({ entry });
});

// WhatsApp / SMS / Email reminders
const reminderSchema = z.object({
  schoolId: z.string().min(1),
  channel: z.enum(['whatsapp', 'sms', 'email']),
  subject: z.string().trim().min(2).max(150),
  message: z.string().trim().min(5).max(1000),
});

developerRouter.post('/reminders/send', async (req: AuthenticatedRequest, res) => {
  const parsed = reminderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reminder request.' });
    return;
  }
  const school = await db.getById<SchoolDoc>('schools', parsed.data.schoolId);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const recipient = parsed.data.channel === 'email' ? school.email : school.primaryMobile;
  const record = await sendSubscriptionReminder({
    schoolId: school.id,
    schoolName: school.name,
    channel: parsed.data.channel as ReminderChannel,
    recipient,
    subject: parsed.data.subject,
    message: parsed.data.message,
    sentBy: req.auth!.name,
  });
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId: school.id,
    action: 'REMINDER_DISPATCHED',
    target: parsed.data.channel,
    details: `Status: ${record.status} (${recipient})`,
    ip: req.ip,
  });
  res.status(201).json({ reminder: record });
});

developerRouter.get('/reminders', async (_req, res) => {
  const reminders = await db.listAll<StoredDoc>('reminder_logs');
  res.json({ reminders });
});

developerRouter.get('/audit-logs', async (req, res) => {
  const schoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
  const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));

  const result = await db.queryPage<StoredDoc>('audit_logs', {
    schoolId: schoolId || undefined,
    search,
    searchFields: ['action', 'actorName', 'target', 'details', 'actorRole'],
    predicate:
      fromDate || toDate
        ? (l) => {
            const d = String(l.createdAt || '').slice(0, 10);
            if (fromDate && d < fromDate) return false;
            if (toDate && d > toDate) return false;
            return true;
          }
        : undefined,
    page,
    pageSize,
  });
  res.json({
    logs: result.items,
    pagination: {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    },
  });
});

// Printable PDF receipt for any ledger transaction
developerRouter.get('/ledger/:entryId/receipt-pdf', async (req, res) => {
  const entry = await db.getById<LedgerDoc>('ledger_entries', req.params.entryId);
  if (!entry) {
    res.status(404).json({ error: 'Ledger entry not found.' });
    return;
  }
  const school = await db.getById<SchoolDoc>('schools', entry.schoolId);
  const pdf = await generateSimpleDocumentPdf({
    schoolName: 'EdVance Pakistan',
    schoolCode: school?.schoolCode || entry.schoolId.slice(0, 8),
    title: `Official ${entry.type.toUpperCase()} Receipt`,
    subtitle: `Receipt No: ${entry.receiptNumber || entry.referenceNo || entry.id.slice(0, 8)}`,
    fields: [
      ['School Name', entry.schoolName],
      ['Transaction Type', entry.type.toUpperCase()],
      ['Amount (PKR)', `PKR ${Number(entry.amountPkr || 0).toLocaleString('en-PK')}`],
      ['Method / Reference', `${entry.method || 'Platform Entry'}  |  ${entry.referenceNo || '-'}`],
      ['Notes', entry.notes],
      ['Recorded By', entry.recordedBy],
      ['Date (UTC)', entry.createdAt.slice(0, 19).replace('T', ' ')],
    ],
    footerNote: 'Official EdVance Pakistan platform ledger receipt.',
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${entry.receiptNumber || 'receipt'}.pdf"`);
  res.send(pdf);
});

// Reuse shared billing scheduler helpers via POST routes
developerRouter.post('/billing/run-now', async (req: AuthenticatedRequest, res) => {
  const month = new Date().toISOString().slice(0, 7);
  const invoices = await generateMonthlyInvoices(month, req.auth!.name, req.auth!.userId);
  const overdue = await runOverdueAndGraceCheck(req.auth!.name, req.auth!.userId);
  res.json({ generatedCount: invoices.length, ...overdue });
});

// Developer override to update a school's public website settings
developerRouter.patch('/schools/:id/website', async (req: AuthenticatedRequest, res) => {
  const school = await db.getById<SchoolDoc>('schools', req.params.id);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const configs = await db.listBySchool<StoredDoc>('public_site_configs', school.id);
  const existing = configs[0];
  const patch = {
    tagline: typeof req.body.tagline === 'string' ? req.body.tagline.slice(0, 180) : undefined,
    aboutText: typeof req.body.aboutText === 'string' ? req.body.aboutText.slice(0, 2000) : undefined,
    primaryColor: typeof req.body.primaryColor === 'string' ? req.body.primaryColor.slice(0, 20) : undefined,
    contactHours: typeof req.body.contactHours === 'string' ? req.body.contactHours.slice(0, 120) : undefined,
    showToppers: typeof req.body.showToppers === 'boolean' ? req.body.showToppers : undefined,
    showStaff: typeof req.body.showStaff === 'boolean' ? req.body.showStaff : undefined,
  };
  const cleanPatch = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (existing) {
    const updated = await db.update('public_site_configs', existing.id, cleanPatch, school.id);
    res.json({ siteConfig: updated });
  } else {
    const now = new Date().toISOString();
    const created = await db.insert('public_site_configs', {
      id: crypto.randomUUID(),
      schoolId: school.id,
      ...cleanPatch,
      createdAt: now,
      updatedAt: now,
    });
    res.json({ siteConfig: created });
  }
});

// ======================== INVOICE WAIVE / VOID (NEVER DELETE HISTORY) ========================
const reasonSchema = z.object({
  reason: z.string().trim().min(5, 'Provide a clear reason (min. 5 characters).').max(300),
});

developerRouter.post(
  '/invoices/:id/waive',
  requireDeveloperRole(['SUPER_ADMIN', 'BILLING_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const parsed = reasonSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required.' });
      return;
    }
    const inv = await db.getById<InvoiceDoc>('invoices', req.params.id);
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (inv.status === 'paid' || inv.status === 'waived' || inv.status === 'voided') {
      res.status(409).json({ error: `Cannot waive an invoice with status "${inv.status}".` });
      return;
    }
    const now = new Date().toISOString();
    const remaining = Math.max(0, inv.amountPkr - inv.discountPkr - inv.paidPkr);
    const updated = await db.update<InvoiceDoc>('invoices', inv.id, {
      status: 'waived',
      discountPkr: inv.discountPkr + remaining,
      actionReason: parsed.data.reason,
      actionBy: req.auth!.name,
      actionAt: now,
    });
    await db.insert<LedgerDoc>('ledger_entries', {
      id: crypto.randomUUID(),
      schoolId: inv.schoolId,
      schoolName: inv.schoolName,
      type: 'waive',
      amountPkr: remaining,
      referenceNo: inv.invoiceNumber,
      notes: `Invoice waived: ${parsed.data.reason}`,
      recordedBy: req.auth!.name,
      month: inv.month,
      createdAt: now,
      updatedAt: now,
    });
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: inv.schoolId,
      action: 'INVOICE_WAIVED',
      target: inv.invoiceNumber,
      details: `Waived PKR ${remaining}. Reason: ${parsed.data.reason}`,
      ip: req.ip,
    });
    res.json({ invoice: updated });
  }
);

developerRouter.post(
  '/invoices/:id/void',
  requireDeveloperRole(['SUPER_ADMIN', 'BILLING_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const parsed = reasonSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reason is required.' });
      return;
    }
    const inv = await db.getById<InvoiceDoc>('invoices', req.params.id);
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (inv.status === 'voided') {
      res.status(409).json({ error: 'Invoice is already voided.' });
      return;
    }
    if (Number(inv.paidPkr || 0) > 0) {
      res.status(409).json({ error: 'Cannot void an invoice that already has recorded payments. Issue a refund entry instead.' });
      return;
    }
    const now = new Date().toISOString();
    const updated = await db.update<InvoiceDoc>('invoices', inv.id, {
      status: 'voided',
      actionReason: parsed.data.reason,
      actionBy: req.auth!.name,
      actionAt: now,
    });
    await db.insert<LedgerDoc>('ledger_entries', {
      id: crypto.randomUUID(),
      schoolId: inv.schoolId,
      schoolName: inv.schoolName,
      type: 'void',
      amountPkr: inv.amountPkr,
      referenceNo: inv.invoiceNumber,
      notes: `Invoice voided: ${parsed.data.reason}`,
      recordedBy: req.auth!.name,
      month: inv.month,
      createdAt: now,
      updatedAt: now,
    });
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: inv.schoolId,
      action: 'INVOICE_VOIDED',
      target: inv.invoiceNumber,
      details: `Voided PKR ${inv.amountPkr}. Reason: ${parsed.data.reason}`,
      ip: req.ip,
    });
    res.json({ invoice: updated });
  }
);

// ======================== SCHOOL ARCHIVE / UNARCHIVE (NEVER DELETE HISTORY) ========================
developerRouter.post(
  '/schools/:id/archive',
  requireDeveloperRole(['SUPER_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const parsed = reasonSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Archive reason is required.' });
      return;
    }
    const school = await db.getById<SchoolDoc>('schools', req.params.id);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    if (school.status === 'archived') {
      res.status(409).json({ error: 'School is already archived.' });
      return;
    }
    const now = new Date().toISOString();
    const updated = await db.update<SchoolDoc>('schools', school.id, {
      previousStatus: school.status,
      status: 'archived',
      archivedAt: now,
      archiveReason: parsed.data.reason,
    });
    await revokeSchoolSessions(school.id);
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: school.id,
      action: 'SCHOOL_ARCHIVED',
      target: school.schoolCode,
      details: `Archived (was ${school.status}). Reason: ${parsed.data.reason}. All data preserved.`,
      ip: req.ip,
    });
    res.json({ school: updated ? sanitizeSchoolForResponse(updated) : null });
  }
);

developerRouter.post(
  '/schools/:id/unarchive',
  requireDeveloperRole(['SUPER_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const parsed = reasonSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Restore reason is required.' });
      return;
    }
    const school = await db.getById<SchoolDoc>('schools', req.params.id);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    if (school.status !== 'archived') {
      res.status(409).json({ error: 'School is not currently archived.' });
      return;
    }
    const restoreTo = (school.previousStatus && school.previousStatus !== 'archived'
      ? school.previousStatus
      : 'active') as SchoolStatus;
    const updated = await db.update<SchoolDoc>('schools', school.id, {
      status: restoreTo,
      archivedAt: '',
      archiveReason: '',
    });
    await logAudit({
      actorRole: 'DEVELOPER',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId: school.id,
      action: 'SCHOOL_UNARCHIVED',
      target: school.schoolCode,
      details: `Restored to "${restoreTo}". Reason: ${parsed.data.reason}`,
      ip: req.ip,
    });
    res.json({ school: updated ? sanitizeSchoolForResponse(updated) : null });
  }
);

// ======================== MULTI-ADMIN MANAGEMENT (SUPER_ADMIN ONLY) ========================
developerRouter.get('/admins', requireDeveloperRole(['SUPER_ADMIN']), async (_req, res) => {
  const admins = await db.listAll<DevAdminDoc>('developer_accounts');
  res.json({
    admins: admins.map(({ passwordHash: _pw, ...safe }) => ({
      ...safe,
      adminRole: safe.adminRole || 'SUPER_ADMIN',
      active: safe.active !== false,
      totpEnabled: Boolean(safe.totpEnabled),
    })),
  });
});

const createAdminSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(10).max(128),
  adminRole: z.enum(['SUPER_ADMIN', 'BILLING_ADMIN', 'SUPPORT_ADMIN']),
});

developerRouter.post('/admins', requireDeveloperRole(['SUPER_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const parsed = createAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin details.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const existing = await db.listAll<DevAdminDoc>('developer_accounts');
  if (existing.some((a) => a.email.toLowerCase() === email)) {
    res.status(409).json({ error: 'A Developer admin with this email already exists.' });
    return;
  }
  const now = new Date().toISOString();
  const admin: DevAdminDoc = {
    id: crypto.randomUUID(),
    name: parsed.data.name,
    email,
    passwordHash: hashSecret(parsed.data.password),
    adminRole: parsed.data.adminRole,
    active: true,
    totpEnabled: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('developer_accounts', admin);
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    action: 'DEVELOPER_ADMIN_CREATED',
    target: email,
    details: `Role: ${admin.adminRole}`,
    ip: req.ip,
  });
  const { passwordHash: _pw, ...safe } = admin;
  res.status(201).json({ admin: safe });
});

const updateAdminSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  adminRole: z.enum(['SUPER_ADMIN', 'BILLING_ADMIN', 'SUPPORT_ADMIN']).optional(),
  active: z.boolean().optional(),
  password: z.string().min(10).max(128).optional(),
});

developerRouter.patch('/admins/:id', requireDeveloperRole(['SUPER_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const parsed = updateAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin update.' });
    return;
  }
  const target = await db.getById<DevAdminDoc>('developer_accounts', req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Admin account not found.' });
    return;
  }
  const all = await db.listAll<DevAdminDoc>('developer_accounts');
  const activeSupers = all.filter((a) => (a.adminRole || 'SUPER_ADMIN') === 'SUPER_ADMIN' && a.active !== false);
  const wouldRemoveLastSuper =
    (target.adminRole || 'SUPER_ADMIN') === 'SUPER_ADMIN' &&
    activeSupers.length <= 1 &&
    (parsed.data.active === false || (parsed.data.adminRole && parsed.data.adminRole !== 'SUPER_ADMIN'));
  if (wouldRemoveLastSuper) {
    res.status(409).json({ error: 'Cannot deactivate or demote the last active SUPER_ADMIN.' });
    return;
  }
  const patch: Partial<DevAdminDoc> = {};
  if (parsed.data.name) patch.name = parsed.data.name;
  if (parsed.data.adminRole) patch.adminRole = parsed.data.adminRole;
  if (typeof parsed.data.active === 'boolean') patch.active = parsed.data.active;
  if (parsed.data.password) patch.passwordHash = hashSecret(parsed.data.password);

  const updated = await db.update<DevAdminDoc>('developer_accounts', target.id, patch);
  if (parsed.data.active === false || parsed.data.password || parsed.data.adminRole) {
    await revokeUserSessions(target.id);
  }
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    action: 'DEVELOPER_ADMIN_UPDATED',
    target: target.email,
    details: `Updated fields: ${Object.keys(patch).join(', ')}`,
    ip: req.ip,
  });
  if (!updated) {
    res.status(404).json({ error: 'Admin not found.' });
    return;
  }
  const { passwordHash: _pw, ...safe } = updated;
  res.json({ admin: safe });
});

developerRouter.delete('/admins/:id', requireDeveloperRole(['SUPER_ADMIN']), async (req: AuthenticatedRequest, res) => {
  if (req.params.id === req.auth!.userId) {
    res.status(409).json({ error: 'You cannot delete your own active Developer admin account.' });
    return;
  }
  const target = await db.getById<DevAdminDoc>('developer_accounts', req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Admin account not found.' });
    return;
  }
  const all = await db.listAll<DevAdminDoc>('developer_accounts');
  const activeSupers = all.filter((a) => (a.adminRole || 'SUPER_ADMIN') === 'SUPER_ADMIN' && a.active !== false);
  if ((target.adminRole || 'SUPER_ADMIN') === 'SUPER_ADMIN' && activeSupers.length <= 1) {
    res.status(409).json({ error: 'Cannot delete the last active SUPER_ADMIN account.' });
    return;
  }
  await revokeUserSessions(target.id);
  await db.deleteById('developer_accounts', target.id);
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    action: 'DEVELOPER_ADMIN_DELETED',
    target: target.email,
    ip: req.ip,
  });
  res.json({ ok: true });
});

// ======================== JOB QUEUE STATUS & ORPHAN CLEANUP ========================
developerRouter.get('/jobs/status', async (_req, res) => {
  const logs = await db.queryPage<StoredDoc>('job_logs', { page: 1, pageSize: 30 });
  res.json({ queue: getQueueStatus(), logs: logs.items });
});

developerRouter.post('/storage/cleanup-orphans', requireDeveloperRole(['SUPER_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const result = await runOrphanMediaCleanup(req.auth!.name, req.auth!.userId);
  res.json(result);
});
