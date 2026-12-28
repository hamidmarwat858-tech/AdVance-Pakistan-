import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db, getDatabaseStatus, type StoredDoc } from '../db/store.ts';
import {
  ALL_MODULE_KEYS,
  ERP_MODULES,
  INTEGRATION_STATUS,
  MAX_UPLOAD_BYTES,
  type SchoolStatus,
} from '../config.ts';
import {
  generateEightDigitPin,
  generateSchoolCode,
  hashSecret,
  sha256Hex,
  slugifySchool,
} from '../security/crypto.ts';
import { deleteStoredFile, readStoredFile, savePdfFile, savePrivateImage } from '../security/storage.ts';
import {
  logAudit,
  requireDeveloper,
  revokeSchoolSessions,
  type AuthenticatedRequest,
} from '../security/auth.ts';
import { generateAgreementPdf, generateSimpleDocumentPdf } from '../services/pdf.ts';
import { sendSubscriptionReminder, type ReminderChannel } from '../services/notifications.ts';
import { generateMonthlyInvoices, runOverdueAndGraceCheck } from '../services/scheduler.ts';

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
  facilities: string[];
  enabledModules: string[];
  monthlyFeePkr: number;
  paymentDueDay: number;
  gracePeriodDays: number;
  status: SchoolStatus;
  logoMediaId?: string;
  cnicFrontMediaId?: string;
  cnicBackMediaId?: string;
}

interface MediaDoc extends StoredDoc {
  id: string;
  schoolId: string;
  kind: string;
  visibility: 'public' | 'private';
  filePath: string;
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
  status: 'unpaid' | 'partial' | 'paid' | 'overdue' | 'waived';
}

interface LedgerDoc extends StoredDoc {
  id: string;
  schoolId: string;
  schoolName: string;
  type: 'invoice' | 'payment' | 'discount' | 'adjustment' | 'refund';
  amountPkr: number; // positive for charge, negative or tracked by type
  method?: string;
  referenceNo?: string;
  receiptNumber?: string;
  notes: string;
  recordedBy: string;
  month?: string;
}

function sanitizeSchoolForResponse(s: SchoolDoc) {
  const { pinHash: _pin, ...rest } = s;
  return {
    ...rest,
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

  const totalOutstandingPkr = invoices.reduce((sum, inv) => {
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
    integrations: INTEGRATION_STATUS,
  });
});

developerRouter.get('/schools', async (_req, res) => {
  const schools = await db.listAll<SchoolDoc>('schools');
  const invoices = await db.listAll<InvoiceDoc>('invoices');
  const enriched = schools.map((s) => {
    const sInvoices = invoices.filter((i) => i.schoolId === s.id);
    const outstandingPkr = sInvoices.reduce(
      (sum, i) => sum + Math.max(0, i.amountPkr - i.discountPkr - i.paidPkr),
      0
    );
    return { ...sanitizeSchoolForResponse(s), outstandingPkr };
  });
  res.json({ schools: enriched });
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

  res.json({
    school: sanitizeSchoolForResponse(school),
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
});

developerRouter.post(
  '/schools',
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

    const existingSchools = await db.listAll<SchoolDoc>('schools');
    const existingCodes = new Set(existingSchools.map((s) => s.schoolCode));
    const existingSlugs = new Set(existingSchools.map((s) => s.slug));

    const schoolId = crypto.randomUUID();
    const schoolCode = generateSchoolCode(parsed.data.name, existingCodes);
    const plainPin = generateEightDigitPin(); // Shown ONCE in this response only!

    let slug = slugifySchool(parsed.data.name);
    if (existingSlugs.has(slug)) {
      slug = `${slug}-${schoolCode.slice(-4).toLowerCase()}`;
    }

    const classes = parseListField(req.body.classes);
    const sections = parseListField(req.body.sections);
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
        const saved = savePrivateImage(schoolId, files.logo[0].buffer, 'logo');
        logoMediaId = crypto.randomUUID();
        await db.insert<MediaDoc>('media_files', {
          id: logoMediaId,
          schoolId,
          kind: 'logo',
          visibility: 'public',
          filePath: saved.filePath,
          mime: saved.mime,
          size: saved.size,
          sha256: saved.sha256,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (files?.cnicFront?.[0]) {
        const saved = savePrivateImage(schoolId, files.cnicFront[0].buffer, 'cnic-front');
        cnicFrontMediaId = crypto.randomUUID();
        await db.insert<MediaDoc>('media_files', {
          id: cnicFrontMediaId,
          schoolId,
          kind: 'cnic_front',
          visibility: 'private',
          filePath: saved.filePath,
          mime: saved.mime,
          size: saved.size,
          sha256: saved.sha256,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (files?.cnicBack?.[0]) {
        const saved = savePrivateImage(schoolId, files.cnicBack[0].buffer, 'cnic-back');
        cnicBackMediaId = crypto.randomUUID();
        await db.insert<MediaDoc>('media_files', {
          id: cnicBackMediaId,
          schoolId,
          kind: 'cnic_back',
          visibility: 'private',
          filePath: saved.filePath,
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
    const school: SchoolDoc = {
      id: schoolId,
      schoolCode,
      slug,
      pinHash: hashSecret(plainPin),
      name: parsed.data.name,
      address: parsed.data.address,
      city: parsed.data.city,
      ownerName: parsed.data.ownerName,
      primaryMobile: parsed.data.primaryMobile,
      secondaryMobile: parsed.data.secondaryMobile,
      email: parsed.data.email.toLowerCase(),
      academicSession: parsed.data.academicSession,
      classes: classes.length ? classes : ['Playgroup', 'Nursery', 'Grade 1', 'Grade 5', 'Grade 9', 'Grade 10'],
      sections: sections.length ? sections : ['A', 'B'],
      facilities,
      enabledModules,
      monthlyFeePkr: parsed.data.monthlyFeePkr,
      paymentDueDay: parsed.data.paymentDueDay,
      gracePeriodDays: parsed.data.gracePeriodDays,
      status: 'pending_agreement',
      logoMediaId,
      cnicFrontMediaId,
      cnicBackMediaId,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('schools', school);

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
      details: `Registered ${school.name} (Fee PKR ${school.monthlyFeePkr}/mo, grace ${school.gracePeriodDays}d)`,
      ip: req.ip,
    });

    res.status(201).json({
      school: sanitizeSchoolForResponse(school),
      oneTimeCredentials: {
        schoolCode,
        plainPin,
        notice: 'Store this 8-digit PIN securely now. It is hashed on the server and will never be shown again.',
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
  const buf = readStoredFile(media.filePath);
  if (!buf) {
    res.status(404).json({ error: 'Document file missing on disk.' });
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
      const saved = savePrivateImage(school.id, file.buffer, prefix);
      const newMediaId = crypto.randomUUID();
      await db.insert<MediaDoc>('media_files', {
        id: newMediaId,
        schoolId: school.id,
        kind,
        visibility,
        filePath: saved.filePath,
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
          deleteStoredFile(oldMedia.filePath);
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

developerRouter.post('/schools/:id/rotate-pin', async (req: AuthenticatedRequest, res) => {
  const school = await db.getById<SchoolDoc>('schools', req.params.id);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const plainPin = generateEightDigitPin();
  await db.update<SchoolDoc>('schools', school.id, { pinHash: hashSecret(plainPin) });
  await revokeSchoolSessions(school.id);
  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId: school.id,
    action: 'SCHOOL_PIN_ROTATED',
    target: school.schoolCode,
    ip: req.ip,
  });
  res.json({
    oneTimeCredentials: {
      schoolCode: school.schoolCode,
      plainPin,
      notice: 'Previous PIN invalidated and active school sessions revoked. Save this new PIN once.',
    },
  });
});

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

  const savedPdf = savePdfFile(school.id, pdfBuffer, agreementNumber);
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
  const agreement = await db.getById<StoredDoc & { pdfFilePath?: string; agreementNumber?: string }>(
    'agreements',
    req.params.id
  );
  if (!agreement || !agreement.pdfFilePath) {
    res.status(404).json({ error: 'Agreement PDF not found.' });
    return;
  }
  const buf = readStoredFile(agreement.pdfFilePath);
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

// Financial Ledger & Monthly Invoice Generation
developerRouter.get('/ledger', async (req, res) => {
  const schoolId = typeof req.query.schoolId === 'string' ? req.query.schoolId : '';
  const invoices = schoolId
    ? await db.listBySchool<InvoiceDoc>('invoices', schoolId)
    : await db.listAll<InvoiceDoc>('invoices');
  const entries = schoolId
    ? await db.listBySchool<LedgerDoc>('ledger_entries', schoolId)
    : await db.listAll<LedgerDoc>('ledger_entries');
  res.json({ invoices, entries });
});

developerRouter.post('/billing/generate-monthly', async (req: AuthenticatedRequest, res) => {
  const monthInput = typeof req.body.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month)
    ? req.body.month
    : new Date().toISOString().slice(0, 7);

  const schools = await db.listAll<SchoolDoc>('schools');
  const existingInvoices = await db.listAll<InvoiceDoc>('invoices');
  const existingKeys = new Set(existingInvoices.map((i) => `${i.schoolId}:${i.month}`));

  const created: InvoiceDoc[] = [];
  const [yr, mo] = monthInput.split('-').map(Number);

  for (const school of schools) {
    if (school.status === 'pending_agreement') continue;
    if (existingKeys.has(`${school.id}:${monthInput}`)) continue;

    const dueDate = new Date(Date.UTC(yr, mo - 1, Math.min(28, school.paymentDueDay)));
    const graceEnd = new Date(dueDate.getTime() + school.gracePeriodDays * 86400000);
    const now = new Date().toISOString();
    const invoiceNumber = `INV-${monthInput.replace('-', '')}-${school.schoolCode.slice(-4)}-${crypto.randomInt(10, 99)}`;

    const inv: InvoiceDoc = {
      id: crypto.randomUUID(),
      schoolId: school.id,
      schoolName: school.name,
      invoiceNumber,
      month: monthInput,
      amountPkr: school.monthlyFeePkr,
      paidPkr: 0,
      discountPkr: 0,
      dueDate: dueDate.toISOString().slice(0, 10),
      graceEndDate: graceEnd.toISOString().slice(0, 10),
      status: 'unpaid',
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('invoices', inv);
    await db.insert<LedgerDoc>('ledger_entries', {
      id: crypto.randomUUID(),
      schoolId: school.id,
      schoolName: school.name,
      type: 'invoice',
      amountPkr: school.monthlyFeePkr,
      referenceNo: invoiceNumber,
      notes: `Monthly subscription invoice for ${monthInput}`,
      recordedBy: req.auth!.name,
      month: monthInput,
      createdAt: now,
      updatedAt: now,
    });
    created.push(inv);
  }

  await logAudit({
    actorRole: 'DEVELOPER',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    action: 'MONTHLY_INVOICES_GENERATED',
    target: monthInput,
    details: `Generated ${created.length} invoice(s)`,
    ip: req.ip,
  });

  res.json({ month: monthInput, generatedCount: created.length, invoices: created });
});

// Automatic overdue detection & suspension after grace period (data is NEVER deleted)
developerRouter.post('/billing/check-overdue', async (req: AuthenticatedRequest, res) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const invoices = await db.listAll<InvoiceDoc>('invoices');
  let markedOverdue = 0;
  let suspendedCount = 0;

  for (const inv of invoices) {
    const balance = inv.amountPkr - inv.discountPkr - inv.paidPkr;
    if (balance <= 0 || inv.status === 'paid' || inv.status === 'waived') continue;

    if (todayStr > inv.dueDate && inv.status !== 'overdue') {
      await db.update<InvoiceDoc>('invoices', inv.id, { status: 'overdue' });
      markedOverdue += 1;
      const school = await db.getById<SchoolDoc>('schools', inv.schoolId);
      if (school && school.status === 'active') {
        await db.update<SchoolDoc>('schools', school.id, { status: 'overdue' });
      }
    }
    if (todayStr > inv.graceEndDate) {
      const school = await db.getById<SchoolDoc>('schools', inv.schoolId);
      if (school && school.status !== 'suspended') {
        await db.update<SchoolDoc>('schools', school.id, { status: 'suspended' });
        await revokeSchoolSessions(school.id);
        suspendedCount += 1;
        await logAudit({
          actorRole: 'SYSTEM',
          actorId: req.auth!.userId,
          actorName: 'Overdue Billing Engine',
          schoolId: school.id,
          action: 'SCHOOL_AUTO_SUSPENDED',
          target: inv.invoiceNumber,
          details: `Unpaid balance PKR ${balance} past grace period end ${inv.graceEndDate}. Data safely retained.`,
          ip: req.ip,
        });
      }
    }
  }

  res.json({ markedOverdue, suspendedCount, checkedAt: new Date().toISOString() });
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

developerRouter.post('/ledger/entry', async (req: AuthenticatedRequest, res) => {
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
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const fromDate = typeof req.query.from === 'string' ? req.query.from.trim() : '';
  const toDate = typeof req.query.to === 'string' ? req.query.to.trim() : '';

  let logs = schoolId
    ? await db.listBySchool<StoredDoc>('audit_logs', schoolId)
    : await db.listAll<StoredDoc>('audit_logs');

  if (fromDate) logs = logs.filter((l) => String(l.createdAt).slice(0, 10) >= fromDate);
  if (toDate) logs = logs.filter((l) => String(l.createdAt).slice(0, 10) <= toDate);
  if (search) {
    logs = logs.filter((l) =>
      `${l.action} ${l.actorName} ${l.target} ${l.details}`.toLowerCase().includes(search)
    );
  }
  res.json({ logs: logs.slice(0, 500) });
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
