import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db, isDuplicateKeyError, type StoredDoc } from '../db/store.ts';
import { MAX_UPLOAD_BYTES } from '../config.ts';
import { hashSecret, isValidSafeUrl, sanitizeCsvCell } from '../security/crypto.ts';
import {
  getEffectiveClassConfigs,
  makeSectionId,
  resolveSchoolClassAndSection,
  type InstitutionType,
} from '../security/classConfig.ts';
import { deleteObject, saveImageObject } from '../security/storage.ts';
import {
  logAudit,
  requireModule,
  requireRoles,
  requireSchoolUser,
  revokeUserSessions,
  type AuthenticatedRequest,
} from '../security/auth.ts';
import { generateSimpleDocumentPdf } from '../services/pdf.ts';

export const schoolRouter = Router();
schoolRouter.use(requireSchoolUser);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

interface SchoolDoc extends StoredDoc {
  id: string;
  name: string;
  schoolCode: string;
  slug: string;
  status: string;
  city: string;
  address: string;
  primaryMobile: string;
  email: string;
  academicSession: string;
  institutionType?: InstitutionType;
  classes: string[];
  sections: string[];
  classConfigs?: unknown;
  totalClasses?: number;
  totalSections?: number;
  enabledModules: string[];
  monthlyFeePkr: number;
  logoMediaId?: string;
}

const getSchool = async (schoolId: string) => db.getById<SchoolDoc>('schools', schoolId);

// RBAC helper: check whether the authenticated user may access a specific student record
function canAccessStudent(req: AuthenticatedRequest, student: StoredDoc): boolean {
  const role = req.auth!.role;
  if (role === 'SCHOOL_ADMIN' || role === 'ACCOUNTANT') return true;
  if (role === 'PARENT' || role === 'STUDENT') {
    return (req.auth!.linkedStudentIds || []).includes(student.id);
  }
  if (role === 'TEACHER') {
    const classes = req.auth!.assignedClasses || [];
    if (classes.length === 0) return false;
    return classes.includes(String(student.className || ''));
  }
  return false;
}

function canAccessClass(req: AuthenticatedRequest, className: string): boolean {
  const role = req.auth!.role;
  if (role === 'SCHOOL_ADMIN') return true;
  if (role === 'TEACHER') {
    const classes = req.auth!.assignedClasses || [];
    return classes.includes(className);
  }
  return false;
}

// Authoritative Class & Section Configuration endpoint for the authenticated school
schoolRouter.get('/classes', async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const school = await getSchool(schoolId);
  if (!school) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }
  const allConfigs = getEffectiveClassConfigs(school)
    .sort((a, b) => a.order - b.order)
    .map((c) => ({
      ...c,
      sectionItems: c.sections.map((sec) => ({
        id: makeSectionId(c.id, sec),
        name: sec,
      })),
    }));
  const isTeacher = req.auth!.role === 'TEACHER';
  const assignedLower = new Set((req.auth!.assignedClasses || []).map((c) => c.trim().toLowerCase()));
  const visibleConfigs = isTeacher
    ? allConfigs.filter((c) => assignedLower.has(c.name.toLowerCase()))
    : allConfigs;
  res.json({
    institutionType: school.institutionType || 'school',
    classConfigs: visibleConfigs,
    activeClasses: visibleConfigs.filter((c) => c.enabled),
    totalClasses: visibleConfigs.filter((c) => c.enabled).length,
    totalSections: visibleConfigs.filter((c) => c.enabled).reduce((s, c) => s + c.sections.length, 0),
  });
});

// School Overview Dashboard — strictly role-scoped & computed via DB aggregation!
schoolRouter.get('/dashboard', async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const role = req.auth!.role;
  const today = new Date().toISOString().slice(0, 10);

  const [school, stats] = await Promise.all([
    getSchool(schoolId),
    db.getSchoolDashboardStats({
      schoolId,
      today,
      role,
      linkedStudentIds: req.auth!.linkedStudentIds || [],
      assignedClasses: req.auth!.assignedClasses || [],
    }),
  ]);

  const effectiveClasses = getEffectiveClassConfigs(school)
    .sort((a, b) => a.order - b.order)
    .map((c) => ({
      ...c,
      sectionItems: c.sections.map((sec) => ({
        id: makeSectionId(c.id, sec),
        name: sec,
      })),
    }));
  const activeClasses = effectiveClasses.filter((c) => c.enabled);

  res.json({
    school: school
      ? {
          id: school.id,
          name: school.name,
          schoolCode: school.schoolCode,
          slug: school.slug,
          status: school.status,
          institutionType: school.institutionType || 'school',
          city: school.city,
          academicSession: school.academicSession,
          classes: activeClasses.map((c) => c.name),
          sections: Array.from(new Set(activeClasses.flatMap((c) => c.sections))),
          classConfigs: effectiveClasses,
          totalClasses: activeClasses.length,
          totalSections: activeClasses.reduce((sum, c) => sum + c.sections.length, 0),
          enabledModules: school.enabledModules || [],
          logoUrl: school.logoMediaId ? `/api/public/media/${school.logoMediaId}` : '',
        }
      : null,
    stats: {
      totalStudents: stats.totalStudents,
      totalStaff: stats.totalStaff,
      todayPresent: stats.todayPresent,
      feeCollectedPkr: stats.feeCollectedPkr,
      feePendingPkr: stats.feePendingPkr,
      payrollEntries: stats.payrollEntries,
      examsCount: stats.examsCount,
      pendingAdmissions: stats.pendingAdmissions,
      homeworkCount: stats.homeworkCount,
    },
    aggregationMeta: {
      engine: stats.engine,
      queryMs: stats.queryMs,
    },
  });
});

// ======================== SCHOOL ADMIN LOGO UPLOAD ========================
schoolRouter.post(
  '/logo',
  requireRoles(['SCHOOL_ADMIN']),
  upload.single('logo'),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    if (!req.file) {
      res.status(400).json({ error: 'Attach a valid PNG, JPEG, or WebP logo image.' });
      return;
    }
    const school = await getSchool(schoolId);
    if (!school) {
      res.status(404).json({ error: 'School not found.' });
      return;
    }
    let savedPath = '';
    let savedDriver: 'local' | 's3' = 'local';
    try {
      const saved = await saveImageObject(schoolId, req.file.buffer, 'logo', 'public');
      savedPath = saved.filePath;
      savedDriver = saved.storageDriver;
      const newMediaId = crypto.randomUUID();
      const now = new Date().toISOString();
      await db.insert('media_files', {
        id: newMediaId,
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
      const oldId = school.logoMediaId;
      await db.update('schools', schoolId, { logoMediaId: newMediaId });
      if (oldId) {
        const oldMedia = await db.getById<StoredDoc>('media_files', oldId, schoolId);
        if (oldMedia?.filePath) {
          await deleteObject(String(oldMedia.filePath), (oldMedia.storageDriver as 'local' | 's3') || 'local');
          await db.deleteById('media_files', oldMedia.id, schoolId);
        }
      }
      await logAudit({
        actorRole: 'SCHOOL_ADMIN',
        actorId: req.auth!.userId,
        actorName: req.auth!.name,
        schoolId,
        action: 'SCHOOL_LOGO_UPDATED',
        target: newMediaId,
      });
      res.json({ logoMediaId: newMediaId, logoUrl: `/api/public/media/${newMediaId}` });
    } catch (err) {
      if (savedPath) await deleteObject(savedPath, savedDriver).catch(() => {});
      res.status(400).json({ error: err instanceof Error ? err.message : 'Logo upload failed.' });
    }
  }
);

// ======================== DEDICATED PARENT / STUDENT PORTAL ========================
schoolRouter.get(
  '/parent/overview',
  requireRoles(['PARENT', 'STUDENT', 'SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const linked = req.auth!.linkedStudentIds || [];
    const students = await db.listBySchool<StoredDoc>('students', schoolId);
    const myStudents =
      req.auth!.role === 'SCHOOL_ADMIN'
        ? students
        : students.filter((s) => linked.includes(s.id));

    if (myStudents.length === 0) {
      res.json({ students: [], attendance: [], challans: [], results: [], homework: [], timetable: [] });
      return;
    }

    const myIds = new Set(myStudents.map((s) => s.id));
    const myClasses = new Set(myStudents.map((s) => String(s.className || '')));

    const [attendance, challans, results, homework, timetable] = await Promise.all([
      db.listBySchool<StoredDoc>('attendance', schoolId),
      db.listBySchool<StoredDoc>('fee_challans', schoolId),
      db.listBySchool<StoredDoc>('exam_results', schoolId),
      db.listBySchool<StoredDoc>('homework', schoolId),
      db.listBySchool<StoredDoc>('timetable', schoolId),
    ]);

    res.json({
      students: myStudents.map((s) => ({
        id: s.id,
        name: s.name,
        fatherName: s.fatherName,
        rollNumber: s.rollNumber,
        className: s.className,
        section: s.section,
      })),
      attendance: attendance.filter((a) => myIds.has(String(a.studentId || ''))),
      challans: challans.filter((c) => myIds.has(String(c.studentId || ''))),
      results: results.filter((r) => myIds.has(String(r.studentId || '')) && r.published !== false),
      homework: homework.filter((h) => myClasses.has(String(h.className || ''))),
      timetable: timetable.filter((t) => myClasses.has(String(t.className || ''))),
    });
  }
);

// ======================== REPORTS & ANALYTICS ========================
schoolRouter.get(
  '/reports/summary',
  requireModule('reports'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const summary = await db.getSchoolReportSummary(schoolId);
    res.json({
      studentsCount: summary.studentsCount,
      attendanceRecords: summary.attendanceRecords,
      attendanceRate: summary.attendanceRate,
      totalBilledPkr: summary.totalBilledPkr,
      totalCollectedPkr: summary.totalCollectedPkr,
      totalOutstandingPkr: summary.totalOutstandingPkr,
      totalPayrollPkr: summary.totalPayrollPkr,
      averageExamPercentage: summary.averageExamPercentage,
      classBreakdown: summary.classBreakdown,
      aggregationMeta: { engine: summary.engine, queryMs: summary.queryMs },
    });
  }
);

schoolRouter.get(
  '/reports/export.csv',
  requireModule('reports'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const kind = req.query.kind === 'fees' ? 'fees' : req.query.kind === 'payroll' ? 'payroll' : 'students';
    let csv = '';

    if (kind === 'students') {
      const rows = await db.listBySchool<StoredDoc>('students', schoolId);
      csv = ['RollNumber,Name,FatherName,Class,Section,ParentMobile,MonthlyFeePKR'].join('\n') + '\n';
      csv += rows
        .map((r) =>
          [r.rollNumber, r.name, r.fatherName, r.className, r.section, r.parentMobile, r.monthlyFeePkr]
            .map(sanitizeCsvCell)
            .join(',')
        )
        .join('\n');
    } else if (kind === 'fees') {
      const rows = await db.listBySchool<StoredDoc>('fee_challans', schoolId);
      csv = ['ChallanNo,Student,RollNumber,Month,TotalPKR,PaidPKR,Status,DueDate'].join('\n') + '\n';
      csv += rows
        .map((r) =>
          [r.challanNumber, r.studentName, r.rollNumber, r.month, r.totalAmount, r.paidAmount, r.status, r.dueDate]
            .map(sanitizeCsvCell)
            .join(',')
        )
        .join('\n');
    } else {
      const rows = await db.listBySchool<StoredDoc>('payroll', schoolId);
      csv = ['Staff,Designation,Month,BaseSalary,Allowance,Deduction,NetSalary,Status'].join('\n') + '\n';
      csv += rows
        .map((r) =>
          [r.staffName, r.designation, r.month, r.baseSalary, r.allowance, r.deduction, r.netSalary, r.status]
            .map(sanitizeCsvCell)
            .join(',')
        )
        .join('\n');
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="edvance-${kind}-report.csv"`);
    res.send(csv);
  }
);

// ======================== STUDENTS ========================
const studentSchema = z.object({
  name: z.string().trim().min(2).max(120),
  fatherName: z.string().trim().min(2).max(120),
  rollNumber: z.string().trim().min(1).max(40),
  classId: z.string().trim().max(80).optional().default(''),
  className: z.string().trim().min(1).max(60),
  section: z.string().trim().min(1).max(20),
  sectionId: z.string().trim().max(120).optional().default(''),
  dateOfBirth: z.string().trim().max(30).optional().default(''),
  bForm: z.string().trim().max(30).optional().default(''),
  parentMobile: z.string().trim().min(7).max(25),
  address: z.string().trim().max(250).optional().default(''),
  monthlyFeePkr: z.coerce.number().min(0).max(500000).optional().default(0),
});

schoolRouter.get('/students', requireModule('students'), async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const className = typeof req.query.className === 'string' ? req.query.className.trim() : '';
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
  const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
  const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';

  const result = await db.queryPage<StoredDoc>('students', {
    schoolId,
    search,
    searchFields: ['name', 'fatherName', 'rollNumber', 'className', 'parentMobile'],
    filters: className ? { className } : undefined,
    sortBy,
    sortDir,
    page,
    pageSize,
    predicate: (s) => canAccessStudent(req, s),
  });

  const pagination = {
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
    totalPages: result.totalPages,
  };

  // Strip sensitive personal identifiers for Accountant billing-only view
  if (req.auth!.role === 'ACCOUNTANT') {
    res.json({
      students: result.items.map((s) => ({
        id: s.id,
        name: s.name,
        fatherName: s.fatherName,
        rollNumber: s.rollNumber,
        className: s.className,
        section: s.section,
        monthlyFeePkr: s.monthlyFeePkr,
        parentMobile: s.parentMobile,
        status: s.status,
      })),
      pagination,
    });
    return;
  }
  res.json({ students: result.items, pagination });
});

schoolRouter.post(
  '/students',
  requireModule('students'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const parsed = studentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student record.' });
      return;
    }
    const schoolDoc = await getSchool(schoolId);
    const resolved = resolveSchoolClassAndSection(
      schoolDoc,
      {
        classId: parsed.data.classId,
        className: parsed.data.className,
        section: parsed.data.section,
        sectionId: parsed.data.sectionId,
      },
      { requireSection: true, defaultFirstSection: false }
    );
    if (!resolved.ok) {
      res.status(400).json({ code: resolved.code, error: resolved.error });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, resolved.className)) {
      res.status(403).json({ error: 'Teachers can only add students to their assigned classes.' });
      return;
    }
    const existing = await db.listBySchool<StoredDoc>('students', schoolId);
    if (
      existing.some(
        (s) => String(s.rollNumber).toLowerCase() === parsed.data.rollNumber.toLowerCase()
      )
    ) {
      res.status(409).json({ error: 'Roll number already exists in this school.' });
      return;
    }
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const qrToken = `EDVQR:${schoolId.slice(0, 8)}:${parsed.data.rollNumber}`;
    const student = {
      id,
      schoolId,
      qrToken,
      status: 'active',
      ...parsed.data,
      classId: resolved.classId,
      className: resolved.className,
      section: resolved.section,
      sectionId: resolved.sectionId,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('students', student);
    await logAudit({
      actorRole: req.auth!.role,
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'STUDENT_CREATED',
      target: parsed.data.rollNumber,
    });
    res.status(201).json({ student });
  }
);

schoolRouter.patch(
  '/students/:id',
  requireModule('students'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const parsed = studentSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student update.' });
      return;
    }
    const existing = await db.getById<StoredDoc>('students', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Student not found in this school.' });
      return;
    }
    if (parsed.data.rollNumber && parsed.data.rollNumber !== existing.rollNumber) {
      const all = await db.listBySchool<StoredDoc>('students', schoolId);
      if (all.some((s) => s.id !== existing.id && String(s.rollNumber).toLowerCase() === parsed.data.rollNumber!.toLowerCase())) {
        res.status(409).json({ error: 'Another student already uses that roll number.' });
        return;
      }
    }
    const patch: Record<string, unknown> = { ...parsed.data };
    if (
      parsed.data.classId !== undefined ||
      parsed.data.className !== undefined ||
      parsed.data.section !== undefined ||
      parsed.data.sectionId !== undefined
    ) {
      const schoolDoc = await getSchool(schoolId);
      const resolved = resolveSchoolClassAndSection(
        schoolDoc,
        {
          classId: parsed.data.classId !== undefined ? parsed.data.classId : String(existing.classId || ''),
          className: parsed.data.className !== undefined ? parsed.data.className : String(existing.className || ''),
          section: parsed.data.section !== undefined ? parsed.data.section : String(existing.section || ''),
          sectionId: parsed.data.sectionId !== undefined ? parsed.data.sectionId : '',
        },
        {
          allowExistingClassId: String(existing.classId || ''),
          requireSection: true,
          defaultFirstSection: false,
        }
      );
      if (!resolved.ok) {
        res.status(400).json({ code: resolved.code, error: resolved.error });
        return;
      }
      patch.classId = resolved.classId;
      patch.className = resolved.className;
      patch.section = resolved.section;
      patch.sectionId = resolved.sectionId;
    }
    const updated = await db.update('students', existing.id, patch, schoolId);
    await logAudit({
      actorRole: 'SCHOOL_ADMIN',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'STUDENT_UPDATED',
      target: String(updated?.rollNumber || existing.id),
    });
    res.json({ student: updated });
  }
);

schoolRouter.delete(
  '/students/:id',
  requireModule('students'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const deleted = await db.deleteById('students', req.params.id, schoolId);
    if (!deleted) {
      res.status(404).json({ error: 'Student not found in this school.' });
      return;
    }
    await logAudit({
      actorRole: 'SCHOOL_ADMIN',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'STUDENT_DELETED',
      target: req.params.id,
    });
    res.json({ ok: true });
  }
);

schoolRouter.get(
  '/students/:id/qr',
  requireModule('attendance'),
  async (req: AuthenticatedRequest, res) => {
    const student = await db.getById<StoredDoc>('students', req.params.id, req.auth!.schoolId!);
    if (!student || !canAccessStudent(req, student)) {
      res.status(404).json({ error: 'Student not found or access denied.' });
      return;
    }
    const dataUrl = await QRCode.toDataURL(String(student.qrToken || student.rollNumber), {
      width: 240,
      margin: 1,
      color: { dark: '#0B4F3F', light: '#FFFFFF' },
    });
    res.json({ dataUrl, qrToken: student.qrToken, studentName: student.name, rollNumber: student.rollNumber });
  }
);

// ======================== STAFF & PORTAL ACCOUNTS ========================
const staffSchema = z.object({
  name: z.string().trim().min(2).max(120),
  designation: z.string().trim().min(2).max(80),
  qualification: z.string().trim().min(1).max(120),
  subject: z.string().trim().max(80).optional().default(''),
  mobile: z.string().trim().min(7).max(25),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  salaryPkr: z.coerce.number().min(0).max(2000000).optional().default(0),
  showOnWebsite: z.boolean().optional().default(true),
});

schoolRouter.get(
  '/staff',
  requireModule('staff'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
    const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
    const result = await db.queryPage<StoredDoc>('staff', {
      schoolId: req.auth!.schoolId!,
      search,
      searchFields: ['name', 'designation', 'subject', 'mobile', 'email'],
      sortBy,
      sortDir,
      page,
      pageSize,
    });
    res.json({
      staff: result.items,
      pagination: {
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        totalPages: result.totalPages,
      },
    });
  }
);

schoolRouter.post(
  '/staff',
  requireModule('staff'),
  requireRoles(['SCHOOL_ADMIN']),
  upload.single('photo'),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const parsed = staffSchema.safeParse({
      ...req.body,
      showOnWebsite: req.body.showOnWebsite !== 'false' && req.body.showOnWebsite !== false,
    });
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff details.' });
      return;
    }
    let photoMediaId = '';
    const now = new Date().toISOString();
    if (req.file) {
      try {
        const saved = await saveImageObject(schoolId, req.file.buffer, 'staff-photo', 'public');
        photoMediaId = crypto.randomUUID();
        await db.insert('media_files', {
          id: photoMediaId,
          schoolId,
          kind: 'staff_photo',
          visibility: 'public',
          filePath: saved.filePath,
          storageDriver: saved.storageDriver,
          mime: saved.mime,
          size: saved.size,
          sha256: saved.sha256,
          createdAt: now,
          updatedAt: now,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid staff photo.' });
        return;
      }
    }
    const staffMember = {
      id: crypto.randomUUID(),
      schoolId,
      ...parsed.data,
      photoMediaId,
      photoUrl: photoMediaId ? `/api/public/media/${photoMediaId}` : '',
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('staff', staffMember);
    res.status(201).json({ staff: staffMember });
  }
);

schoolRouter.patch(
  '/staff/:id',
  requireModule('staff'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const parsed = staffSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff update.' });
      return;
    }
    const updated = await db.update('staff', req.params.id, parsed.data, req.auth!.schoolId!);
    if (!updated) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    res.json({ staff: updated });
  }
);

schoolRouter.delete(
  '/staff/:id',
  requireModule('staff'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const existing = await db.getById<StoredDoc>('staff', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    await db.deleteById('staff', existing.id, schoolId);
    res.json({ ok: true });
  }
);

// Portal user accounts with linkedStudentIds (Parent/Student) & assignedClasses (Teacher)
const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, 'Username must be 3–40 chars (letters, numbers, ., _, -).')
    .optional()
    .or(z.literal('')),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
  role: z.enum(['TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT']),
  permissions: z.array(z.string()).optional().default([]),
  linkedStudentIds: z.array(z.string()).optional().default([]),
  assignedClasses: z.array(z.string()).optional().default([]),
});

schoolRouter.get('/users', requireRoles(['SCHOOL_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const users = await db.listBySchool<StoredDoc>('school_users', req.auth!.schoolId!);
  res.json({ users: users.map(({ passwordHash: _pw, ...safe }) => safe) });
});

schoolRouter.post('/users', requireRoles(['SCHOOL_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details.' });
    return;
  }
  const cleanUsername = (parsed.data.username || '').trim().toLowerCase();
  const existing = await db.listBySchool<StoredDoc>('school_users', schoolId);
  if (existing.some((u) => String(u.email).toLowerCase() === parsed.data.email.toLowerCase())) {
    res.status(409).json({ error: 'An account with this email already exists in your school.' });
    return;
  }
  if (
    cleanUsername &&
    existing.some((u) => String(u.username || '').toLowerCase() === cleanUsername)
  ) {
    res.status(409).json({ error: `Username "${cleanUsername}" is already taken in your school.` });
    return;
  }

  // Validate assignedClasses against this school's configured classes
  let safeAssignedClasses: string[] = [];
  if (parsed.data.assignedClasses.length > 0) {
    const schoolDoc = await getSchool(schoolId);
    const configs = getEffectiveClassConfigs(schoolDoc);
    const validByName = new Map(configs.map((c) => [c.name.toLowerCase(), c.name]));
    const invalid: string[] = [];
    for (const rawCls of parsed.data.assignedClasses) {
      const trimmed = rawCls.trim();
      if (!trimmed) continue;
      const canonical = validByName.get(trimmed.toLowerCase());
      if (!canonical) invalid.push(trimmed);
      else if (!safeAssignedClasses.includes(canonical)) safeAssignedClasses.push(canonical);
    }
    if (invalid.length > 0) {
      res.status(400).json({
        error: `Invalid assigned class(es): ${invalid.join(', ')}. Choose from this institution's configured classes.`,
      });
      return;
    }
  }

  // Verify linkedStudentIds actually belong to this school (anti cross-tenant linking!)
  let safeLinkedIds: string[] = [];
  if (parsed.data.linkedStudentIds.length > 0) {
    const schoolStudents = await db.listBySchool<StoredDoc>('students', schoolId);
    const validIds = new Set(schoolStudents.map((s) => s.id));
    safeLinkedIds = parsed.data.linkedStudentIds.filter((id) => validIds.has(id));
  }

  const now = new Date().toISOString();
  const user = {
    id: crypto.randomUUID(),
    schoolId,
    name: parsed.data.name,
    username: cleanUsername,
    email: parsed.data.email.toLowerCase(),
    passwordHash: hashSecret(parsed.data.password),
    role: parsed.data.role,
    permissions: parsed.data.permissions,
    linkedStudentIds: safeLinkedIds,
    assignedClasses: safeAssignedClasses,
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await db.createStrict('school_users', user);
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      res.status(409).json({ error: 'An account with this email or username already exists in your school.' });
      return;
    }
    throw err;
  }
  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId,
    action: 'SCHOOL_USER_CREATED',
    target: user.email,
    details: `Role: ${user.role}, username: ${cleanUsername || '-'}, linked: ${safeLinkedIds.length}, classes: ${safeAssignedClasses.join(',')}`,
  });
  const { passwordHash: _pw, ...safe } = user;
  res.status(201).json({ user: safe });
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, 'Username must be 3–40 chars (letters, numbers, ., _, -).')
    .optional()
    .or(z.literal('')),
  role: z.enum(['TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT']).optional(),
  active: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
  linkedStudentIds: z.array(z.string()).optional(),
  assignedClasses: z.array(z.string()).optional(),
});

schoolRouter.patch('/users/:id', requireRoles(['SCHOOL_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update.' });
    return;
  }
  const existing = await db.getById<StoredDoc>('school_users', req.params.id, schoolId);
  if (!existing) {
    res.status(404).json({ error: 'User not found in this school.' });
    return;
  }
  // Never allow modifying a School Admin account via sub-user route
  if (existing.role === 'SCHOOL_ADMIN') {
    res.status(403).json({ error: 'Cannot modify a School Admin account via this endpoint.' });
    return;
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.username !== undefined) {
    const cleanUsername = parsed.data.username.trim().toLowerCase();
    if (cleanUsername) {
      const allUsers = await db.listBySchool<StoredDoc>('school_users', schoolId);
      if (allUsers.some((u) => u.id !== existing.id && String(u.username || '').toLowerCase() === cleanUsername)) {
        res.status(409).json({ error: `Username "${cleanUsername}" is already taken in your school.` });
        return;
      }
    }
    patch.username = cleanUsername;
  }
  if (parsed.data.role !== undefined) patch.role = parsed.data.role;
  if (parsed.data.active !== undefined) patch.active = parsed.data.active;
  if (parsed.data.permissions !== undefined) patch.permissions = parsed.data.permissions;
  if (parsed.data.assignedClasses !== undefined) {
    const schoolDoc = await getSchool(schoolId);
    const configs = getEffectiveClassConfigs(schoolDoc);
    const validByName = new Map(configs.map((c) => [c.name.toLowerCase(), c.name]));
    const safeAssigned: string[] = [];
    const invalid: string[] = [];
    for (const rawCls of parsed.data.assignedClasses) {
      const trimmed = rawCls.trim();
      if (!trimmed) continue;
      const canonical = validByName.get(trimmed.toLowerCase());
      if (!canonical) invalid.push(trimmed);
      else if (!safeAssigned.includes(canonical)) safeAssigned.push(canonical);
    }
    if (invalid.length > 0) {
      res.status(400).json({
        error: `Invalid assigned class(es): ${invalid.join(', ')}. Choose from this institution's configured classes.`,
      });
      return;
    }
    patch.assignedClasses = safeAssigned;
  }
  if (parsed.data.linkedStudentIds !== undefined) {
    // Strictly verify every linked student belongs to THIS school (anti cross-tenant link!)
    const schoolStudents = await db.listBySchool<StoredDoc>('students', schoolId);
    const validIds = new Set(schoolStudents.map((s) => s.id));
    patch.linkedStudentIds = parsed.data.linkedStudentIds.filter((id) => validIds.has(id));
  }

  const updated = await db.update('school_users', existing.id, patch, schoolId);
  // Revoke existing sessions if role, active flag, or scope changed so fresh permissions apply immediately
  if (
    parsed.data.active === false ||
    parsed.data.role !== undefined ||
    parsed.data.linkedStudentIds !== undefined ||
    parsed.data.assignedClasses !== undefined
  ) {
    await revokeUserSessions(existing.id);
  }
  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId,
    action: 'SCHOOL_USER_UPDATED',
    target: String(existing.email || existing.id),
    details: `Fields: ${Object.keys(patch).join(', ')}`,
  });
  if (!updated) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const { passwordHash: _pw, ...safe } = updated;
  res.json({ user: safe });
});

schoolRouter.post('/users/:id/reset-password', requireRoles(['SCHOOL_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be 8–128 characters.' });
    return;
  }
  const existing = await db.getById<StoredDoc>('school_users', req.params.id, schoolId);
  if (!existing) {
    res.status(404).json({ error: 'User not found in this school.' });
    return;
  }
  if (existing.role === 'SCHOOL_ADMIN') {
    res.status(403).json({ error: 'Cannot reset another School Admin password here.' });
    return;
  }
  await db.update('school_users', existing.id, { passwordHash: hashSecret(newPassword) }, schoolId);
  await revokeUserSessions(existing.id);
  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId,
    action: 'SCHOOL_USER_PASSWORD_RESET_BY_ADMIN',
    target: String(existing.email || existing.id),
  });
  res.json({ ok: true, message: 'Password reset and existing sessions revoked.' });
});

schoolRouter.delete('/users/:id', requireRoles(['SCHOOL_ADMIN']), async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const existing = await db.getById<StoredDoc>('school_users', req.params.id, schoolId);
  if (!existing) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  await revokeUserSessions(existing.id);
  await db.deleteById('school_users', existing.id, schoolId);
  res.json({ ok: true });
});

// ======================== ATTENDANCE (QR & MANUAL) ========================
schoolRouter.get(
  '/attendance',
  requireModule('attendance'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const dateFilter = typeof req.query.date === 'string' ? req.query.date : '';
    const [all, students] = await Promise.all([
      db.listBySchool<StoredDoc>('attendance', schoolId),
      db.listBySchool<StoredDoc>('students', schoolId),
    ]);
    const allowedStudentIds = new Set(students.filter((s) => canAccessStudent(req, s)).map((s) => s.id));
    const records = all.filter(
      (a) => allowedStudentIds.has(String(a.studentId || '')) && (!dateFilter || a.date === dateFilter)
    );
    res.json({ attendance: records });
  }
);

schoolRouter.post(
  '/attendance',
  requireModule('attendance'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      studentId: z.string().optional(),
      qrToken: z.string().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      status: z.enum(['present', 'absent', 'late', 'leave']).default('present'),
      method: z.enum(['manual', 'qr']).default('manual'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid attendance payload.' });
      return;
    }
    const students = await db.listBySchool<StoredDoc>('students', schoolId);
    const student = parsed.data.qrToken
      ? students.find(
          (s) =>
            String(s.qrToken) === parsed.data.qrToken?.trim() ||
            String(s.rollNumber).toLowerCase() === parsed.data.qrToken?.trim().toLowerCase()
        )
      : students.find((s) => s.id === parsed.data.studentId);

    if (!student || !canAccessStudent(req, student)) {
      res.status(404).json({ error: 'Student not found or not in your assigned classes.' });
      return;
    }

    const date = parsed.data.date || new Date().toISOString().slice(0, 10);
    const existing = await db.listBySchool<StoredDoc>('attendance', schoolId);
    const prev = existing.find((a) => a.studentId === student.id && a.date === date);
    const now = new Date().toISOString();

    const record = {
      id: prev ? prev.id : crypto.randomUUID(),
      schoolId,
      studentId: student.id,
      studentName: student.name,
      rollNumber: student.rollNumber,
      classId: student.classId || '',
      className: student.className,
      section: student.section || '',
      sectionId: student.sectionId || '',
      date,
      status: parsed.data.status,
      method: parsed.data.method,
      markedBy: req.auth!.name,
      createdAt: prev ? prev.createdAt : now,
      updatedAt: now,
    };
    await db.insert('attendance', record);
    res.status(201).json({ record });
  }
);

// ======================== FEES & CHALLANS ========================
schoolRouter.get(
  '/fees',
  requireModule('fees'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
    const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';

    const linkedSet =
      req.auth!.role === 'PARENT' || req.auth!.role === 'STUDENT'
        ? new Set(req.auth!.linkedStudentIds || [])
        : null;

    const result = await db.queryPage<StoredDoc>('fee_challans', {
      schoolId,
      search,
      searchFields: ['challanNumber', 'studentName', 'rollNumber', 'className', 'month'],
      filters: { ...(status ? { status } : {}), ...(month ? { month } : {}) },
      sortBy,
      sortDir,
      page,
      pageSize,
      predicate: linkedSet ? (c) => linkedSet.has(String(c.studentId || '')) : undefined,
    });
    res.json({
      challans: result.items,
      pagination: {
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        totalPages: result.totalPages,
      },
    });
  }
);

schoolRouter.post(
  '/fees',
  requireModule('fees'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      studentId: z.string().min(1),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      tuitionFee: z.coerce.number().min(0),
      otherCharges: z.coerce.number().min(0).optional().default(0),
      discount: z.coerce.number().min(0).optional().default(0),
      dueDate: z.string().min(4).max(20),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid fee challan.' });
      return;
    }
    const student = await db.getById<StoredDoc>('students', parsed.data.studentId, schoolId);
    if (!student) {
      res.status(404).json({ error: 'Student not found in this school.' });
      return;
    }
    const totalAmount = Math.max(0, parsed.data.tuitionFee + parsed.data.otherCharges - parsed.data.discount);
    const now = new Date().toISOString();
    const challan = {
      id: crypto.randomUUID(),
      schoolId,
      challanNumber: `CH-${parsed.data.month.replace('-', '')}-${crypto.randomInt(1000, 9999)}`,
      studentId: student.id,
      studentName: student.name,
      rollNumber: student.rollNumber,
      classId: student.classId || '',
      className: student.className,
      section: student.section || '',
      sectionId: student.sectionId || '',
      month: parsed.data.month,
      tuitionFee: parsed.data.tuitionFee,
      otherCharges: parsed.data.otherCharges,
      discount: parsed.data.discount,
      totalAmount,
      paidAmount: 0,
      dueDate: parsed.data.dueDate,
      status: 'unpaid',
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('fee_challans', challan);
    res.status(201).json({ challan });
  }
);

schoolRouter.patch(
  '/fees/:id/pay',
  requireModule('fees'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const paySchema = z.object({
      amount: z.coerce.number().positive('Payment amount must be greater than zero.').max(10000000),
      method: z.string().trim().max(60).optional().default('Cash / Counter'),
      referenceNo: z.string().trim().max(80).optional().default(''),
      notes: z.string().trim().max(240).optional().default(''),
    });
    const parsed = paySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid payment amount.' });
      return;
    }
    const event = {
      id: crypto.randomUUID(),
      amount: Number(parsed.data.amount.toFixed(2)),
      method: parsed.data.method,
      referenceNo: parsed.data.referenceNo || `RCP-${Date.now().toString().slice(-6)}`,
      notes: parsed.data.notes,
      recordedBy: req.auth!.name,
      paidAt: new Date().toISOString(),
    };
    const outcome = await db.applyAtomicFeePayment({
      challanId: req.params.id,
      schoolId,
      amount: event.amount,
      event,
    });
    if (!outcome.ok) {
      res.status(outcome.code === 'NOT_FOUND' ? 404 : 409).json({
        error: outcome.message,
        code: outcome.code,
        remainingBalance: outcome.remaining,
      });
      return;
    }
    await logAudit({
      actorRole: req.auth!.role,
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'FEE_PAYMENT_RECORDED',
      target: String(outcome.challan.challanNumber || outcome.challan.id),
      details: `PKR ${event.amount} via ${event.method} (Ref: ${event.referenceNo})`,
    });
    res.json({ challan: outcome.challan, paymentEvent: event });
  }
);

schoolRouter.delete(
  '/fees/:id',
  requireModule('fees'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const ok = await db.deleteById('fee_challans', req.params.id, req.auth!.schoolId!);
    if (!ok) {
      res.status(404).json({ error: 'Challan not found.' });
      return;
    }
    res.json({ ok: true });
  }
);

schoolRouter.get(
  '/fees/:id/pdf',
  requireModule('fees'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const school = await getSchool(schoolId);
    const challan = await db.getById<StoredDoc>('fee_challans', req.params.id, schoolId);
    if (!school || !challan) {
      res.status(404).json({ error: 'Fee challan not found.' });
      return;
    }
    if (
      (req.auth!.role === 'PARENT' || req.auth!.role === 'STUDENT') &&
      !(req.auth!.linkedStudentIds || []).includes(String(challan.studentId || ''))
    ) {
      res.status(403).json({ error: 'You cannot access another student’s fee challan.' });
      return;
    }
    const pdf = await generateSimpleDocumentPdf({
      schoolName: school.name,
      schoolCode: school.schoolCode,
      title: 'Fee Challan / فیس چالان',
      subtitle: `Challan No: ${challan.challanNumber}   |   Month: ${challan.month}`,
      fields: [
        ['Student Name', String(challan.studentName)],
        ['Roll Number / Class', `${challan.rollNumber}  (${challan.className})`],
        ['Tuition Fee', `PKR ${Number(challan.tuitionFee || 0).toLocaleString('en-PK')}`],
        ['Other Charges / Discount', `PKR ${Number(challan.otherCharges || 0)}  /  -PKR ${Number(challan.discount || 0)}`],
        ['Total Payable', `PKR ${Number(challan.totalAmount || 0).toLocaleString('en-PK')}`],
        ['Paid Amount', `PKR ${Number(challan.paidAmount || 0).toLocaleString('en-PK')}`],
        ['Status / Due Date', `${String(challan.status).toUpperCase()}  |  Due: ${challan.dueDate}`],
      ],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${challan.challanNumber}.pdf"`);
    res.send(pdf);
  }
);

// ======================== PAYROLL (ADMIN & ACCOUNTANT ONLY!) ========================
schoolRouter.get(
  '/payroll',
  requireModule('payroll'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const result = await db.queryPage<StoredDoc>('payroll', {
      schoolId: req.auth!.schoolId!,
      search,
      searchFields: ['staffName', 'designation', 'month'],
      filters: { ...(status ? { status } : {}), ...(month ? { month } : {}) },
      page,
      pageSize,
    });
    res.json({
      payroll: result.items,
      pagination: {
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        totalPages: result.totalPages,
      },
    });
  }
);

schoolRouter.post(
  '/payroll',
  requireModule('payroll'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      staffId: z.string().min(1),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      baseSalary: z.coerce.number().min(0),
      allowance: z.coerce.number().min(0).optional().default(0),
      deduction: z.coerce.number().min(0).optional().default(0),
      status: z.enum(['pending', 'paid']).default('paid'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payroll record.' });
      return;
    }
    const staffMember = await db.getById<StoredDoc>('staff', parsed.data.staffId, schoolId);
    if (!staffMember) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      schoolId,
      staffId: staffMember.id,
      staffName: staffMember.name,
      designation: staffMember.designation,
      month: parsed.data.month,
      baseSalary: parsed.data.baseSalary,
      allowance: parsed.data.allowance,
      deduction: parsed.data.deduction,
      netSalary: Math.max(0, parsed.data.baseSalary + parsed.data.allowance - parsed.data.deduction),
      status: parsed.data.status,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('payroll', record);
    res.status(201).json({ record });
  }
);

schoolRouter.patch(
  '/payroll/:id',
  requireModule('payroll'),
  requireRoles(['SCHOOL_ADMIN', 'ACCOUNTANT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      baseSalary: z.coerce.number().min(0).optional(),
      allowance: z.coerce.number().min(0).optional(),
      deduction: z.coerce.number().min(0).optional(),
      status: z.enum(['pending', 'paid']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payroll update.' });
      return;
    }
    const existing = await db.getById<StoredDoc>('payroll', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Payroll record not found.' });
      return;
    }
    const baseSalary = parsed.data.baseSalary ?? Number(existing.baseSalary || 0);
    const allowance = parsed.data.allowance ?? Number(existing.allowance || 0);
    const deduction = parsed.data.deduction ?? Number(existing.deduction || 0);
    const updated = await db.update(
      'payroll',
      existing.id,
      {
        ...parsed.data,
        baseSalary,
        allowance,
        deduction,
        netSalary: Math.max(0, baseSalary + allowance - deduction),
      },
      schoolId
    );
    await logAudit({
      actorRole: req.auth!.role,
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'PAYROLL_UPDATED',
      target: String(existing.staffName || existing.id),
      details: `Month ${updated?.month}, Net PKR ${updated?.netSalary}, Status ${updated?.status}`,
    });
    res.json({ record: updated });
  }
);

schoolRouter.delete(
  '/payroll/:id',
  requireModule('payroll'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const ok = await db.deleteById('payroll', req.params.id, req.auth!.schoolId!);
    if (!ok) {
      res.status(404).json({ error: 'Payroll record not found.' });
      return;
    }
    res.json({ ok: true });
  }
);

// ======================== EXAMS, MULTI-SUBJECT RESULTS & DMC ========================
schoolRouter.get(
  '/exams',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));

    const students = await db.listBySchool<StoredDoc>('students', schoolId);
    const allowedIds =
      req.auth!.role === 'SCHOOL_ADMIN'
        ? null
        : new Set(students.filter((s) => canAccessStudent(req, s)).map((s) => s.id));

    const [examsPage, resultsPage] = await Promise.all([
      db.queryPage<StoredDoc>('exams', {
        schoolId,
        search,
        searchFields: ['title', 'className', 'session'],
        page,
        pageSize,
        predicate:
          req.auth!.role === 'TEACHER'
            ? (e) => (req.auth!.assignedClasses || []).includes(String(e.className || ''))
            : undefined,
      }),
      db.queryPage<StoredDoc>('exam_results', {
        schoolId,
        search,
        searchFields: ['studentName', 'rollNumber', 'examTitle', 'className', 'grade'],
        page,
        pageSize,
        predicate: allowedIds
          ? (r) => allowedIds.has(String(r.studentId || '')) && (req.auth!.role === 'TEACHER' || r.published !== false)
          : undefined,
      }),
    ]);

    res.json({
      exams: examsPage.items,
      results: resultsPage.items,
      examsPagination: {
        total: examsPage.total,
        page: examsPage.page,
        pageSize: examsPage.pageSize,
        totalPages: examsPage.totalPages,
      },
      resultsPagination: {
        total: resultsPage.total,
        page: resultsPage.page,
        pageSize: resultsPage.pageSize,
        totalPages: resultsPage.totalPages,
      },
    });
  }
);

schoolRouter.post(
  '/exams',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      title: z.string().trim().min(2).max(120),
      classId: z.string().trim().max(80).optional().default(''),
      className: z.string().trim().min(1).max(60),
      section: z.string().trim().max(20).optional().default(''),
      sectionId: z.string().trim().max(120).optional().default(''),
      session: z.string().trim().min(4).max(30),
      date: z.string().trim().min(4).max(20),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid exam details.' });
      return;
    }
    const schoolDoc = await getSchool(schoolId);
    const resolved = resolveSchoolClassAndSection(
      schoolDoc,
      {
        classId: parsed.data.classId,
        className: parsed.data.className,
        section: parsed.data.section,
        sectionId: parsed.data.sectionId,
      },
      { requireSection: false, defaultFirstSection: false }
    );
    if (!resolved.ok) {
      res.status(400).json({ code: resolved.code, error: resolved.error });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, resolved.className)) {
      res.status(403).json({ error: 'Teachers can only create exams for their assigned classes.' });
      return;
    }
    const now = new Date().toISOString();
    const exam = {
      id: crypto.randomUUID(),
      schoolId,
      ...parsed.data,
      classId: resolved.classId,
      className: resolved.className,
      section: resolved.section,
      sectionId: resolved.sectionId,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('exams', exam);
    res.status(201).json({ exam });
  }
);

schoolRouter.post(
  '/exams/results',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      examId: z.string().min(1),
      studentId: z.string().min(1),
      subjects: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(60),
            obtained: z.coerce.number().min(0),
            total: z.coerce.number().positive(),
          })
        )
        .min(1),
      remarks: z.string().trim().max(200).optional().default(''),
      published: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide exam, student, and at least one valid subject mark entry.' });
      return;
    }
    const [exam, student] = await Promise.all([
      db.getById<StoredDoc>('exams', parsed.data.examId, schoolId),
      db.getById<StoredDoc>('students', parsed.data.studentId, schoolId),
    ]);
    if (!exam || !student || !canAccessStudent(req, student)) {
      res.status(404).json({ error: 'Exam or authorized student not found in this school.' });
      return;
    }
    const obtainedMarks = parsed.data.subjects.reduce((s, sub) => s + sub.obtained, 0);
    const totalMarks = parsed.data.subjects.reduce((s, sub) => s + sub.total, 0);
    const percentage = totalMarks > 0 ? Number(((obtainedMarks / totalMarks) * 100).toFixed(2)) : 0;
    const grade =
      percentage >= 80 ? 'A+' : percentage >= 70 ? 'A' : percentage >= 60 ? 'B' : percentage >= 50 ? 'C' : percentage >= 40 ? 'D' : 'F';

    const now = new Date().toISOString();
    const result = {
      id: crypto.randomUUID(),
      schoolId,
      examId: exam.id,
      examTitle: exam.title,
      studentId: student.id,
      studentName: student.name,
      rollNumber: student.rollNumber,
      classId: student.classId || exam.classId || '',
      className: student.className,
      section: student.section || '',
      sectionId: student.sectionId || '',
      subjects: parsed.data.subjects,
      obtainedMarks,
      totalMarks,
      percentage,
      grade,
      remarks: parsed.data.remarks,
      published: parsed.data.published,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('exam_results', result);
    res.status(201).json({ result });
  }
);

schoolRouter.patch(
  '/exams/:id',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      title: z.string().trim().min(2).max(120).optional(),
      classId: z.string().trim().max(80).optional(),
      className: z.string().trim().min(1).max(60).optional(),
      section: z.string().trim().max(20).optional(),
      sectionId: z.string().trim().max(120).optional(),
      session: z.string().trim().min(4).max(30).optional(),
      date: z.string().trim().min(4).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid exam update.' });
      return;
    }
    const existing = await db.getById<StoredDoc>('exams', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Exam not found.' });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, String(existing.className || ''))) {
      res.status(403).json({ error: 'Teachers can only edit exams for assigned classes.' });
      return;
    }
    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.classId !== undefined || parsed.data.className !== undefined || parsed.data.section !== undefined) {
      const schoolDoc = await getSchool(schoolId);
      const resolved = resolveSchoolClassAndSection(
        schoolDoc,
        {
          classId: parsed.data.classId !== undefined ? parsed.data.classId : String(existing.classId || ''),
          className: parsed.data.className !== undefined ? parsed.data.className : String(existing.className || ''),
          section: parsed.data.section !== undefined ? parsed.data.section : String(existing.section || ''),
          sectionId: parsed.data.sectionId || '',
        },
        { allowExistingClassId: String(existing.classId || ''), requireSection: false, defaultFirstSection: false }
      );
      if (!resolved.ok) {
        res.status(400).json({ code: resolved.code, error: resolved.error });
        return;
      }
      patch.classId = resolved.classId;
      patch.className = resolved.className;
      patch.section = resolved.section;
      patch.sectionId = resolved.sectionId;
    }
    const updated = await db.update('exams', existing.id, patch, schoolId);
    await logAudit({
      actorRole: req.auth!.role,
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'EXAM_UPDATED',
      target: String(updated?.title || existing.id),
    });
    res.json({ exam: updated });
  }
);

schoolRouter.patch(
  '/exams/results/:id',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      subjects: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(60),
            obtained: z.coerce.number().min(0),
            total: z.coerce.number().positive(),
          })
        )
        .min(1)
        .optional(),
      remarks: z.string().trim().max(200).optional(),
      published: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid result update.' });
      return;
    }
    const existing = await db.getById<StoredDoc>('exam_results', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Exam result not found.' });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, String(existing.className || ''))) {
      res.status(403).json({ error: 'Teachers can only edit results for assigned classes.' });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (parsed.data.remarks !== undefined) patch.remarks = parsed.data.remarks;
    if (parsed.data.published !== undefined) patch.published = parsed.data.published;
    if (parsed.data.subjects) {
      const obtainedMarks = parsed.data.subjects.reduce((s, sub) => s + sub.obtained, 0);
      const totalMarks = parsed.data.subjects.reduce((s, sub) => s + sub.total, 0);
      const percentage = totalMarks > 0 ? Number(((obtainedMarks / totalMarks) * 100).toFixed(2)) : 0;
      const grade =
        percentage >= 80 ? 'A+' : percentage >= 70 ? 'A' : percentage >= 60 ? 'B' : percentage >= 50 ? 'C' : percentage >= 40 ? 'D' : 'F';
      patch.subjects = parsed.data.subjects;
      patch.obtainedMarks = obtainedMarks;
      patch.totalMarks = totalMarks;
      patch.percentage = percentage;
      patch.grade = grade;
    }
    const updated = await db.update('exam_results', existing.id, patch, schoolId);
    await logAudit({
      actorRole: req.auth!.role,
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'EXAM_RESULT_UPDATED',
      target: String(existing.studentName || existing.id),
      details: `Updated marks/remarks (${updated?.percentage}%)`,
    });
    res.json({ result: updated });
  }
);

schoolRouter.delete(
  '/exams/results/:id',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const ok = await db.deleteById('exam_results', req.params.id, req.auth!.schoolId!);
    if (!ok) {
      res.status(404).json({ error: 'Result not found.' });
      return;
    }
    res.json({ ok: true });
  }
);

schoolRouter.get(
  '/exams/results/:id/dmc',
  requireModule('exams'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const school = await getSchool(schoolId);
    const result = await db.getById<StoredDoc>('exam_results', req.params.id, schoolId);
    if (!school || !result) {
      res.status(404).json({ error: 'Result not found.' });
      return;
    }
    if (
      (req.auth!.role === 'PARENT' || req.auth!.role === 'STUDENT') &&
      !(req.auth!.linkedStudentIds || []).includes(String(result.studentId || ''))
    ) {
      res.status(403).json({ error: 'You cannot access another student’s DMC.' });
      return;
    }
    const subjects = Array.isArray(result.subjects) ? result.subjects : [];
    const fields: Array<[string, string]> = [
      ['Student Name', String(result.studentName)],
      ['Roll Number / Class', `${result.rollNumber}  (${result.className})`],
      ['Examination', String(result.examTitle)],
      ...subjects.map(
        (sub: { name: string; obtained: number; total: number }): [string, string] => [
          sub.name,
          `${sub.obtained} / ${sub.total}`,
        ]
      ),
      ['Total / Percentage', `${result.obtainedMarks} / ${result.totalMarks}  (${result.percentage}%)`],
      ['Grade / Remarks', `${result.grade}  ${result.remarks ? `| ${result.remarks}` : ''}`],
    ];
    const pdf = await generateSimpleDocumentPdf({
      schoolName: school.name,
      schoolCode: school.schoolCode,
      title: 'Detailed Marks Certificate (DMC)',
      subtitle: `Official Examination Transcript  |  Session ${school.academicSession}`,
      fields,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="DMC-${result.rollNumber}.pdf"`);
    res.send(pdf);
  }
);

// ======================== CERTIFICATES & ADMISSION SLIPS ========================
schoolRouter.get(
  '/certificates',
  requireModule('certificates'),
  requireRoles(['SCHOOL_ADMIN', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const certs = await db.listBySchool<StoredDoc>('certificates', schoolId);
    if (req.auth!.role === 'SCHOOL_ADMIN') {
      res.json({ certificates: certs });
      return;
    }
    const linked = new Set(req.auth!.linkedStudentIds || []);
    res.json({ certificates: certs.filter((c) => linked.has(String(c.studentId || ''))) });
  }
);

schoolRouter.post(
  '/certificates',
  requireModule('certificates'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      studentId: z.string().min(1),
      type: z.enum(['admission_slip', 'school_leaving', 'character_certificate', 'bonafide']),
      notes: z.string().trim().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid certificate request.' });
      return;
    }
    const student = await db.getById<StoredDoc>('students', parsed.data.studentId, schoolId);
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const now = new Date().toISOString();
    const cert = {
      id: crypto.randomUUID(),
      schoolId,
      certificateNumber: `CRT-${Date.now().toString().slice(-6)}-${crypto.randomInt(10, 99)}`,
      studentId: student.id,
      studentName: student.name,
      rollNumber: student.rollNumber,
      classId: student.classId || '',
      className: student.className,
      section: student.section || '',
      sectionId: student.sectionId || '',
      type: parsed.data.type,
      notes: parsed.data.notes,
      issuedBy: req.auth!.name,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('certificates', cert);
    res.status(201).json({ certificate: cert });
  }
);

schoolRouter.get(
  '/certificates/:id/pdf',
  requireModule('certificates'),
  requireRoles(['SCHOOL_ADMIN', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const school = await getSchool(schoolId);
    const cert = await db.getById<StoredDoc>('certificates', req.params.id, schoolId);
    if (!school || !cert) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    if (
      (req.auth!.role === 'PARENT' || req.auth!.role === 'STUDENT') &&
      !(req.auth!.linkedStudentIds || []).includes(String(cert.studentId || ''))
    ) {
      res.status(403).json({ error: 'Access denied to another student’s certificate.' });
      return;
    }
    const pdf = await generateSimpleDocumentPdf({
      schoolName: school.name,
      schoolCode: school.schoolCode,
      title: String(cert.type).replace(/_/g, ' ').toUpperCase(),
      subtitle: `Document No: ${cert.certificateNumber}`,
      fields: [
        ['Student Name', String(cert.studentName)],
        ['Roll Number', String(cert.rollNumber)],
        ['Class', String(cert.className)],
        ['Issued By', String(cert.issuedBy)],
        ['Date Issued', String(cert.createdAt).slice(0, 10)],
        ['Remarks', String(cert.notes || 'Official school record verified.')],
      ],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${cert.certificateNumber}.pdf"`);
    res.send(pdf);
  }
);

// ======================== HOMEWORK & TIMETABLE ========================
schoolRouter.get(
  '/homework',
  requireModule('homework'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const all = await db.listBySchool<StoredDoc>('homework', schoolId);
    if (req.auth!.role === 'SCHOOL_ADMIN') {
      res.json({ homework: all });
      return;
    }
    if (req.auth!.role === 'TEACHER') {
      res.json({ homework: all.filter((h) => canAccessClass(req, String(h.className || ''))) });
      return;
    }
    const students = await db.listBySchool<StoredDoc>('students', schoolId);
    const allowedClasses = new Set(
      students.filter((s) => (req.auth!.linkedStudentIds || []).includes(s.id)).map((s) => String(s.className || ''))
    );
    res.json({ homework: all.filter((h) => allowedClasses.has(String(h.className || ''))) });
  }
);

schoolRouter.post(
  '/homework',
  requireModule('homework'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      classId: z.string().trim().max(80).optional().default(''),
      className: z.string().trim().min(1).max(60),
      section: z.string().trim().max(20).optional().default(''),
      sectionId: z.string().trim().max(120).optional().default(''),
      subject: z.string().trim().min(1).max(60),
      title: z.string().trim().min(2).max(150),
      description: z.string().trim().min(2).max(1000),
      dueDate: z.string().min(4).max(20),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid homework details.' });
      return;
    }
    const schoolDoc = await getSchool(schoolId);
    const resolved = resolveSchoolClassAndSection(
      schoolDoc,
      {
        classId: parsed.data.classId,
        className: parsed.data.className,
        section: parsed.data.section,
        sectionId: parsed.data.sectionId,
      },
      { requireSection: false, defaultFirstSection: true }
    );
    if (!resolved.ok) {
      res.status(400).json({ code: resolved.code, error: resolved.error });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, resolved.className)) {
      res.status(403).json({ error: 'Teachers can only assign homework to assigned classes.' });
      return;
    }
    const now = new Date().toISOString();
    const hw = {
      id: crypto.randomUUID(),
      schoolId,
      ...parsed.data,
      classId: resolved.classId,
      className: resolved.className,
      section: resolved.section,
      sectionId: resolved.sectionId,
      assignedBy: req.auth!.name,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('homework', hw);
    res.status(201).json({ homework: hw });
  }
);

schoolRouter.patch(
  '/homework/:id',
  requireModule('homework'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      classId: z.string().trim().max(80).optional(),
      className: z.string().trim().min(1).max(60).optional(),
      section: z.string().trim().max(20).optional(),
      sectionId: z.string().trim().max(120).optional(),
      subject: z.string().trim().min(1).max(60).optional(),
      title: z.string().trim().min(2).max(150).optional(),
      description: z.string().trim().min(2).max(1000).optional(),
      dueDate: z.string().min(4).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid homework update.' });
      return;
    }
    const existing = await db.getById<StoredDoc>('homework', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Homework not found.' });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, String(existing.className || ''))) {
      res.status(403).json({ error: 'Not authorized to edit this class homework.' });
      return;
    }
    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.classId !== undefined || parsed.data.className !== undefined || parsed.data.section !== undefined) {
      const schoolDoc = await getSchool(schoolId);
      const resolved = resolveSchoolClassAndSection(
        schoolDoc,
        {
          classId: parsed.data.classId !== undefined ? parsed.data.classId : String(existing.classId || ''),
          className: parsed.data.className !== undefined ? parsed.data.className : String(existing.className || ''),
          section: parsed.data.section !== undefined ? parsed.data.section : String(existing.section || ''),
          sectionId: parsed.data.sectionId || '',
        },
        { allowExistingClassId: String(existing.classId || ''), requireSection: false, defaultFirstSection: true }
      );
      if (!resolved.ok) {
        res.status(400).json({ code: resolved.code, error: resolved.error });
        return;
      }
      patch.classId = resolved.classId;
      patch.className = resolved.className;
      patch.section = resolved.section;
      patch.sectionId = resolved.sectionId;
    }
    const updated = await db.update('homework', existing.id, patch, schoolId);
    await logAudit({
      actorRole: req.auth!.role,
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'HOMEWORK_UPDATED',
      target: String(updated?.title || existing.id),
    });
    res.json({ homework: updated });
  }
);

schoolRouter.delete(
  '/homework/:id',
  requireModule('homework'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER']),
  async (req: AuthenticatedRequest, res) => {
    const existing = await db.getById<StoredDoc>('homework', req.params.id, req.auth!.schoolId!);
    if (!existing) {
      res.status(404).json({ error: 'Homework not found.' });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, String(existing.className || ''))) {
      res.status(403).json({ error: 'Not authorized to delete this class homework.' });
      return;
    }
    await db.deleteById('homework', existing.id, req.auth!.schoolId!);
    res.json({ ok: true });
  }
);

schoolRouter.get(
  '/timetable',
  requireModule('timetable'),
  requireRoles(['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const timetable = await db.listBySchool<StoredDoc>('timetable', schoolId);
    if (req.auth!.role === 'SCHOOL_ADMIN') {
      res.json({ timetable });
      return;
    }
    if (req.auth!.role === 'TEACHER') {
      res.json({ timetable: timetable.filter((t) => canAccessClass(req, String(t.className || ''))) });
      return;
    }
    const students = await db.listBySchool<StoredDoc>('students', schoolId);
    const allowedClasses = new Set(
      students.filter((s) => (req.auth!.linkedStudentIds || []).includes(s.id)).map((s) => String(s.className || ''))
    );
    res.json({ timetable: timetable.filter((t) => allowedClasses.has(String(t.className || ''))) });
  }
);

schoolRouter.post(
  '/timetable',
  requireModule('timetable'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      classId: z.string().trim().max(80).optional().default(''),
      className: z.string().trim().min(1).max(60),
      section: z.string().trim().max(20).optional().default(''),
      sectionId: z.string().trim().max(120).optional().default(''),
      day: z.string().trim().min(3).max(20),
      periodTime: z.string().trim().min(3).max(40),
      subject: z.string().trim().min(1).max(60),
      teacherName: z.string().trim().min(1).max(100),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid timetable slot.' });
      return;
    }
    const schoolDoc = await getSchool(schoolId);
    const resolved = resolveSchoolClassAndSection(
      schoolDoc,
      {
        classId: parsed.data.classId,
        className: parsed.data.className,
        section: parsed.data.section,
        sectionId: parsed.data.sectionId,
      },
      { requireSection: false, defaultFirstSection: false }
    );
    if (!resolved.ok) {
      res.status(400).json({ code: resolved.code, error: resolved.error });
      return;
    }
    const now = new Date().toISOString();
    const slot = {
      id: crypto.randomUUID(),
      schoolId,
      ...parsed.data,
      classId: resolved.classId,
      className: resolved.className,
      section: resolved.section,
      sectionId: resolved.sectionId,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('timetable', slot);
    res.status(201).json({ slot });
  }
);

schoolRouter.patch(
  '/timetable/:id',
  requireModule('timetable'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const schema = z.object({
      classId: z.string().trim().max(80).optional(),
      className: z.string().trim().min(1).max(60).optional(),
      section: z.string().trim().max(20).optional(),
      sectionId: z.string().trim().max(120).optional(),
      day: z.string().trim().min(3).max(20).optional(),
      periodTime: z.string().trim().min(3).max(40).optional(),
      subject: z.string().trim().min(1).max(60).optional(),
      teacherName: z.string().trim().min(1).max(100).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid timetable update.' });
      return;
    }
    const existing = await db.getById<StoredDoc>('timetable', req.params.id, schoolId);
    if (!existing) {
      res.status(404).json({ error: 'Timetable slot not found.' });
      return;
    }
    const patch: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.classId !== undefined || parsed.data.className !== undefined || parsed.data.section !== undefined) {
      const schoolDoc = await getSchool(schoolId);
      const resolved = resolveSchoolClassAndSection(
        schoolDoc,
        {
          classId: parsed.data.classId !== undefined ? parsed.data.classId : String(existing.classId || ''),
          className: parsed.data.className !== undefined ? parsed.data.className : String(existing.className || ''),
          section: parsed.data.section !== undefined ? parsed.data.section : String(existing.section || ''),
          sectionId: parsed.data.sectionId || '',
        },
        { allowExistingClassId: String(existing.classId || ''), requireSection: false, defaultFirstSection: false }
      );
      if (!resolved.ok) {
        res.status(400).json({ code: resolved.code, error: resolved.error });
        return;
      }
      patch.classId = resolved.classId;
      patch.className = resolved.className;
      patch.section = resolved.section;
      patch.sectionId = resolved.sectionId;
    }
    const updated = await db.update('timetable', existing.id, patch, schoolId);
    await logAudit({
      actorRole: 'SCHOOL_ADMIN',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'TIMETABLE_UPDATED',
      target: `${updated?.className} ${updated?.day} ${updated?.periodTime}`,
    });
    res.json({ slot: updated });
  }
);

schoolRouter.delete(
  '/timetable/:id',
  requireModule('timetable'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const ok = await db.deleteById('timetable', req.params.id, req.auth!.schoolId!);
    if (!ok) {
      res.status(404).json({ error: 'Timetable slot not found.' });
      return;
    }
    res.json({ ok: true });
  }
);

// ======================== ONLINE ADMISSIONS & ONE-CLICK ENROLL ========================
schoolRouter.get(
  '/admissions',
  requireModule('online_admissions'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const admissions = await db.listBySchool<StoredDoc>('admission_applications', req.auth!.schoolId!);
    res.json({ admissions });
  }
);

schoolRouter.patch(
  '/admissions/:id',
  requireModule('online_admissions'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const status = req.body.status;
    if (!['pending', 'approved', 'rejected'].includes(status)) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    const updated = await db.update('admission_applications', req.params.id, { status }, schoolId);
    if (!updated) {
      res.status(404).json({ error: 'Admission application not found.' });
      return;
    }
    res.json({ admission: updated });
  }
);

schoolRouter.post(
  '/admissions/:id/enroll',
  requireModule('online_admissions'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const appRec = await db.getById<StoredDoc>('admission_applications', req.params.id, schoolId);
    if (!appRec) {
      res.status(404).json({ error: 'Admission application not found.' });
      return;
    }
    if (appRec.status === 'enrolled') {
      res.status(409).json({ error: 'Applicant has already been enrolled as a student.' });
      return;
    }
    const existingStudents = await db.listBySchool<StoredDoc>('students', schoolId);
    const duplicate = existingStudents.find(
      (s) =>
        String(s.name || '').toLowerCase() === String(appRec.studentName || '').toLowerCase() &&
        String(s.fatherName || '').toLowerCase() === String(appRec.fatherName || '').toLowerCase() &&
        String(s.parentMobile || '').replace(/\D/g, '') === String(appRec.parentMobile || '').replace(/\D/g, '')
    );
    if (duplicate) {
      res.status(409).json({
        error: `Possible duplicate student detected: ${duplicate.name} (Roll No ${duplicate.rollNumber}).`,
      });
      return;
    }
    const rollNumber =
      typeof req.body.rollNumber === 'string' && req.body.rollNumber.trim()
        ? req.body.rollNumber.trim()
        : `R-${Date.now().toString().slice(-5)}`;
    if (existingStudents.some((s) => String(s.rollNumber).toLowerCase() === rollNumber.toLowerCase())) {
      res.status(409).json({ error: `Roll number ${rollNumber} is already taken.` });
      return;
    }
    const schoolDoc = await getSchool(schoolId);
    const resolved = resolveSchoolClassAndSection(
      schoolDoc,
      {
        classId: typeof req.body.classId === 'string' && req.body.classId.trim()
          ? req.body.classId.trim()
          : String(appRec.classId || ''),
        className: typeof req.body.className === 'string' && req.body.className.trim()
          ? req.body.className.trim()
          : String(appRec.applyingForClass || ''),
        section: typeof req.body.section === 'string' && req.body.section.trim()
          ? req.body.section.trim()
          : String(appRec.section || ''),
        sectionId: typeof req.body.sectionId === 'string' ? req.body.sectionId.trim() : '',
      },
      { requireSection: false, defaultFirstSection: true }
    );
    if (!resolved.ok) {
      res.status(400).json({ code: resolved.code, error: resolved.error });
      return;
    }
    const now = new Date().toISOString();
    const studentId = crypto.randomUUID();
    const student = {
      id: studentId,
      schoolId,
      qrToken: `EDVQR:${schoolId.slice(0, 8)}:${rollNumber}`,
      status: 'active',
      name: String(appRec.studentName || ''),
      fatherName: String(appRec.fatherName || ''),
      rollNumber,
      classId: resolved.classId,
      className: resolved.className,
      section: resolved.section,
      sectionId: resolved.sectionId,
      dateOfBirth: String(appRec.dateOfBirth || ''),
      bForm: '',
      parentMobile: String(appRec.parentMobile || ''),
      address: String(appRec.address || ''),
      monthlyFeePkr: Number(req.body.monthlyFeePkr || 0),
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('students', student);
    await db.update(
      'admission_applications',
      appRec.id,
      {
        status: 'enrolled',
        enrolledStudentId: studentId,
        classId: resolved.classId,
        applyingForClass: resolved.className,
        section: resolved.section,
        sectionId: resolved.sectionId,
      },
      schoolId
    );
    await logAudit({
      actorRole: 'SCHOOL_ADMIN',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'ADMISSION_ENROLLED',
      target: rollNumber,
      details: `Enrolled ${appRec.studentName} from ${appRec.referenceNumber}`,
    });
    res.status(201).json({ student });
  }
);

// ======================== PUBLIC WEBSITE CONFIG & MEDIA GALLERY ========================
schoolRouter.get(
  '/website',
  requireModule('public_website'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const configs = await db.listBySchool<StoredDoc>('public_site_configs', req.auth!.schoolId!);
    const raw = configs[0] || null;
    if (!raw) {
      res.json({ siteConfig: null });
      return;
    }
    const gallery = Array.isArray(raw.gallery)
      ? (raw.gallery as Array<{ mediaId: string; caption?: string }>).map((g) => ({
          mediaId: g.mediaId,
          caption: g.caption || '',
          url: `/api/public/media/${g.mediaId}`,
        }))
      : [];
    res.json({
      siteConfig: {
        ...raw,
        heroImageUrl: raw.heroMediaId ? `/api/public/media/${raw.heroMediaId}` : String(raw.heroImageUrl || ''),
        gallery,
      },
    });
  }
);

schoolRouter.put(
  '/website',
  requireModule('public_website'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const heroImageUrl = typeof req.body.heroImageUrl === 'string' ? req.body.heroImageUrl.trim() : '';
    if (heroImageUrl && !isValidSafeUrl(heroImageUrl)) {
      res.status(400).json({ error: 'Hero image URL must be http(s) or a platform media path.' });
      return;
    }
    const configs = await db.listBySchool<StoredDoc>('public_site_configs', schoolId);
    const existing = configs[0];
    const now = new Date().toISOString();
    const payload = {
      tagline: String(req.body.tagline || '').slice(0, 180),
      taglineUr: String(req.body.taglineUr || '').slice(0, 220),
      aboutText: String(req.body.aboutText || '').slice(0, 2500),
      aboutTextUr: String(req.body.aboutTextUr || '').slice(0, 2500),
      primaryColor: /^#[0-9a-fA-F]{6}$/.test(String(req.body.primaryColor || ''))
        ? String(req.body.primaryColor)
        : '#0B4F3F',
      secondaryColor: /^#[0-9a-fA-F]{6}$/.test(String(req.body.secondaryColor || ''))
        ? String(req.body.secondaryColor)
        : '#1E293B',
      heroImageUrl,
      programs: Array.isArray(req.body.programs) ? req.body.programs.slice(0, 20) : [],
      activities: Array.isArray(req.body.activities) ? req.body.activities.slice(0, 20) : [],
      contactHours: String(req.body.contactHours || '').slice(0, 120),
      showToppers: req.body.showToppers !== false,
      showStaff: req.body.showStaff !== false,
    };
    if (existing) {
      const updated = await db.update('public_site_configs', existing.id, payload, schoolId);
      res.json({ siteConfig: updated });
    } else {
      const created = await db.insert('public_site_configs', {
        id: crypto.randomUUID(),
        schoolId,
        gallery: [],
        ...payload,
        createdAt: now,
        updatedAt: now,
      });
      res.json({ siteConfig: created });
    }
  }
);

schoolRouter.post(
  '/website/media',
  requireModule('public_website'),
  requireRoles(['SCHOOL_ADMIN']),
  upload.single('image'),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    if (!req.file) {
      res.status(400).json({ error: 'Upload a PNG, JPEG, or WebP image.' });
      return;
    }
    const kind = req.body.kind === 'hero' ? 'hero' : 'gallery';
    const caption = typeof req.body.caption === 'string' ? req.body.caption.trim().slice(0, 120) : '';
    let savedPath = '';
    let savedDriver: 'local' | 's3' = 'local';
    let mediaId = '';
    try {
      // Ensure public_site_configs exists BEFORE storing media file to avoid orphan uploads
      let configs = await db.listBySchool<StoredDoc>('public_site_configs', schoolId);
      let existing = configs[0];
      const now = new Date().toISOString();
      if (!existing) {
        const school = await getSchool(schoolId);
        existing = await db.insert('public_site_configs', {
          id: crypto.randomUUID(),
          schoolId,
          tagline: school ? `Quality Education in ${school.city}` : '',
          aboutText: '',
          primaryColor: '#0B4F3F',
          secondaryColor: '#1E293B',
          gallery: [],
          programs: [],
          activities: [],
          showToppers: true,
          showStaff: true,
          createdAt: now,
          updatedAt: now,
        });
      }

      const saved = await saveImageObject(schoolId, req.file.buffer, kind, 'public');
      savedPath = saved.filePath;
      savedDriver = saved.storageDriver;
      mediaId = crypto.randomUUID();
      await db.insert('media_files', {
        id: mediaId,
        schoolId,
        kind: `website_${kind}`,
        visibility: 'public',
        filePath: saved.filePath,
        storageDriver: saved.storageDriver,
        mime: saved.mime,
        size: saved.size,
        sha256: saved.sha256,
        createdAt: now,
        updatedAt: now,
      });

      if (kind === 'hero') {
        const oldHeroId = existing.heroMediaId ? String(existing.heroMediaId) : '';
        await db.update('public_site_configs', existing.id, { heroMediaId: mediaId }, schoolId);
        if (oldHeroId) {
          const oldMedia = await db.getById<StoredDoc>('media_files', oldHeroId, schoolId);
          if (oldMedia?.filePath) {
            await deleteObject(String(oldMedia.filePath), (oldMedia.storageDriver as 'local' | 's3') || 'local');
            await db.deleteById('media_files', oldMedia.id, schoolId);
          }
        }
      } else {
        const gallery = Array.isArray(existing.gallery) ? [...existing.gallery] : [];
        gallery.push({ mediaId, caption });
        await db.update('public_site_configs', existing.id, { gallery: gallery.slice(0, 16) }, schoolId);
      }
      res.status(201).json({ mediaId, url: `/api/public/media/${mediaId}`, kind, caption });
    } catch (err) {
      // Safe rollback: remove uploaded blob & media record if DB linking fails
      if (savedPath) await deleteObject(savedPath, savedDriver).catch(() => {});
      if (mediaId) await db.deleteById('media_files', mediaId, schoolId).catch(() => {});
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  }
);

schoolRouter.delete(
  '/website/gallery/:mediaId',
  requireModule('public_website'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const configs = await db.listBySchool<StoredDoc>('public_site_configs', schoolId);
    const existing = configs[0];
    if (existing && Array.isArray(existing.gallery)) {
      const next = (existing.gallery as Array<{ mediaId: string; caption?: string }>).filter(
        (g) => g.mediaId !== req.params.mediaId
      );
      await db.update('public_site_configs', existing.id, { gallery: next }, schoolId);
    }
    const media = await db.getById<StoredDoc>('media_files', req.params.mediaId, schoolId);
    if (media?.filePath) {
      await deleteObject(String(media.filePath), (media.storageDriver as 'local' | 's3') || 'local');
      await db.deleteById('media_files', media.id, schoolId);
    }
    res.json({ ok: true });
  }
);

// ======================== SAFE BACKUP & RESTORE ========================
schoolRouter.get(
  '/backup',
  requireModule('backup'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const [students, staff, attendance, fee_challans, payroll, exams, exam_results, homework, timetable, certificates] =
      await Promise.all([
        db.listBySchool('students', schoolId),
        db.listBySchool('staff', schoolId),
        db.listBySchool('attendance', schoolId),
        db.listBySchool('fee_challans', schoolId),
        db.listBySchool('payroll', schoolId),
        db.listBySchool('exams', schoolId),
        db.listBySchool('exam_results', schoolId),
        db.listBySchool('homework', schoolId),
        db.listBySchool('timetable', schoolId),
        db.listBySchool('certificates', schoolId),
      ]);
    res.json({
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      schoolId,
      collections: {
        students,
        staff,
        attendance,
        fee_challans,
        payroll,
        exams,
        exam_results,
        homework,
        timetable,
        certificates,
      },
    });
  }
);

const restoreId = z.string().trim().min(1).max(120);
const restoreIso = z.string().trim().max(40).optional();
const restoreCollectionSchemas = {
  students: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    name: z.string().trim().min(1).max(160),
    fatherName: z.string().trim().min(1).max(160),
    rollNumber: z.string().trim().min(1).max(60),
    className: z.string().trim().min(1).max(80),
    section: z.string().trim().max(30).optional().default('A'),
    dateOfBirth: z.string().trim().max(40).optional().default(''),
    bForm: z.string().trim().max(40).optional().default(''),
    parentMobile: z.string().trim().max(30).optional().default(''),
    address: z.string().trim().max(300).optional().default(''),
    monthlyFeePkr: z.coerce.number().min(0).max(5000000).optional().default(0),
    qrToken: z.string().trim().max(120).optional(),
    status: z.string().trim().max(40).optional().default('active'),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  staff: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    name: z.string().trim().min(1).max(160),
    designation: z.string().trim().min(1).max(100),
    qualification: z.string().trim().max(160).optional().default(''),
    subject: z.string().trim().max(100).optional().default(''),
    mobile: z.string().trim().max(30).optional().default(''),
    email: z.string().trim().max(150).optional().default(''),
    salaryPkr: z.coerce.number().min(0).max(5000000).optional().default(0),
    showOnWebsite: z.boolean().optional().default(true),
    photoMediaId: z.string().max(120).optional(),
    photoUrl: z.string().max(300).optional(),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  attendance: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    studentId: restoreId,
    studentName: z.string().trim().max(160).optional(),
    rollNumber: z.string().trim().max(60).optional(),
    className: z.string().trim().max(80).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: z.enum(['present', 'absent', 'late', 'leave']),
    method: z.enum(['manual', 'qr']).optional().default('manual'),
    markedBy: z.string().trim().max(120).optional(),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  fee_challans: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    challanNumber: z.string().trim().min(1).max(80),
    studentId: restoreId,
    studentName: z.string().trim().max(160).optional(),
    rollNumber: z.string().trim().max(60).optional(),
    className: z.string().trim().max(80).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    tuitionFee: z.coerce.number().min(0),
    otherCharges: z.coerce.number().min(0).optional().default(0),
    discount: z.coerce.number().min(0).optional().default(0),
    totalAmount: z.coerce.number().min(0),
    paidAmount: z.coerce.number().min(0),
    dueDate: z.string().trim().max(40),
    status: z.enum(['unpaid', 'partial', 'paid']),
    paidAt: z.string().max(40).optional(),
    paymentHistory: z.array(z.object({
      id: z.string().max(120).optional(),
      amount: z.coerce.number().min(0),
      method: z.string().max(80).optional(),
      referenceNo: z.string().max(100).optional(),
      notes: z.string().max(300).optional(),
      recordedBy: z.string().max(120).optional(),
      paidAt: z.string().max(40).optional(),
    })).optional(),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  payroll: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    staffId: restoreId,
    staffName: z.string().trim().max(160).optional(),
    designation: z.string().trim().max(100).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    baseSalary: z.coerce.number().min(0),
    allowance: z.coerce.number().min(0).optional().default(0),
    deduction: z.coerce.number().min(0).optional().default(0),
    netSalary: z.coerce.number().min(0),
    status: z.enum(['pending', 'paid']),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  exams: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    title: z.string().trim().min(1).max(160),
    className: z.string().trim().min(1).max(80),
    session: z.string().trim().min(1).max(40),
    date: z.string().trim().max(40),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  exam_results: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    examId: restoreId,
    examTitle: z.string().trim().max(160).optional(),
    studentId: restoreId,
    studentName: z.string().trim().max(160).optional(),
    rollNumber: z.string().trim().max(60).optional(),
    className: z.string().trim().max(80).optional(),
    subjects: z.array(z.object({
      name: z.string().trim().min(1).max(80),
      obtained: z.coerce.number().min(0),
      total: z.coerce.number().positive(),
    })).min(1),
    obtainedMarks: z.coerce.number().min(0),
    totalMarks: z.coerce.number().positive(),
    percentage: z.coerce.number().min(0).max(100),
    grade: z.string().trim().max(10),
    remarks: z.string().trim().max(300).optional().default(''),
    published: z.boolean().optional().default(true),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  homework: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    className: z.string().trim().min(1).max(80),
    section: z.string().trim().max(30).optional().default('A'),
    subject: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(1200),
    dueDate: z.string().trim().max(40),
    assignedBy: z.string().trim().max(120).optional(),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  timetable: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    className: z.string().trim().min(1).max(80),
    day: z.string().trim().min(1).max(30),
    periodTime: z.string().trim().min(1).max(60),
    subject: z.string().trim().min(1).max(80),
    teacherName: z.string().trim().min(1).max(120),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
  certificates: z.object({
    id: restoreId,
    schoolId: z.string().optional(),
    certificateNumber: z.string().trim().min(1).max(80),
    studentId: restoreId,
    studentName: z.string().trim().max(160).optional(),
    rollNumber: z.string().trim().max(60).optional(),
    className: z.string().trim().max(80).optional(),
    type: z.enum(['admission_slip', 'school_leaving', 'character_certificate', 'bonafide']),
    notes: z.string().trim().max(400).optional().default(''),
    issuedBy: z.string().trim().max(120).optional(),
    createdAt: restoreIso,
    updatedAt: restoreIso,
  }).strict(),
} as const;

type RestoreCol = keyof typeof restoreCollectionSchemas;

schoolRouter.post(
  '/restore',
  requireModule('backup'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const collections = req.body?.collections;
    const overwriteExisting = Boolean(req.body?.overwriteExisting);
    const dryRun = Boolean(req.body?.dryRun);
    if (!collections || typeof collections !== 'object' || Array.isArray(collections)) {
      res.status(400).json({ error: 'Invalid backup JSON payload.' });
      return;
    }

    const warnings: string[] = [];
    const errors: Array<{ collection: string; index: number; id?: string; reason: string }> = [];
    if (req.body.schoolId && req.body.schoolId !== schoolId) {
      warnings.push('Backup file originated from a different school ID. Rejecting cross-tenant records unless re-keyed is explicitly allowed.');
    }
    if (req.body.schemaVersion && req.body.schemaVersion !== 2) {
      warnings.push(`Backup schema version (${req.body.schemaVersion}) differs from current version (2).`);
    }

    const allowedKeys = Object.keys(restoreCollectionSchemas) as RestoreCol[];
    for (const key of Object.keys(collections)) {
      if (!(allowedKeys as string[]).includes(key)) {
        errors.push({ collection: key, index: -1, reason: `Unknown or forbidden collection "${key}".` });
      }
    }

    // Gather existing IDs in this school + incoming valid IDs for referential integrity verification
    const [existingStudents, existingStaff, existingExams] = await Promise.all([
      db.listBySchool<StoredDoc>('students', schoolId),
      db.listBySchool<StoredDoc>('staff', schoolId),
      db.listBySchool<StoredDoc>('exams', schoolId),
    ]);
    const validStudentIds = new Set(existingStudents.map((s) => s.id));
    const validStaffIds = new Set(existingStaff.map((s) => s.id));
    const validExamIds = new Set(existingExams.map((e) => e.id));

    const staged: Array<{ col: RestoreCol; doc: StoredDoc; exists: boolean; rekey: boolean }> = [];
    const perCollectionCounts: Record<string, { valid: number; invalid: number; duplicates: number }> = {};

    for (const colName of allowedKeys) {
      const items = collections[colName];
      if (items === undefined) continue;
      if (!Array.isArray(items)) {
        errors.push({ collection: colName, index: -1, reason: 'Collection value must be an array.' });
        continue;
      }
      perCollectionCounts[colName] = { valid: 0, invalid: 0, duplicates: 0 };
      const schema = restoreCollectionSchemas[colName];

      for (let i = 0; i < items.length; i++) {
        const raw = items[i];
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          perCollectionCounts[colName].invalid += 1;
          const issue = parsed.error.issues[0];
          errors.push({
            collection: colName,
            index: i,
            id: typeof raw?.id === 'string' ? raw.id : undefined,
            reason: `${issue?.path.join('.') || 'record'}: ${issue?.message || 'Schema validation failed'}`,
          });
          continue;
        }
        const data = parsed.data as Record<string, unknown>;
        if (data.schoolId && data.schoolId !== schoolId && req.body.allowCrossTenantRekey !== true) {
          perCollectionCounts[colName].invalid += 1;
          errors.push({
            collection: colName,
            index: i,
            id: String(data.id),
            reason: 'Record belongs to another school tenant (rejected to prevent cross-tenant import).',
          });
          continue;
        }

        // Track incoming parent IDs for relational checks
        if (colName === 'students') validStudentIds.add(String(data.id));
        if (colName === 'staff') validStaffIds.add(String(data.id));
        if (colName === 'exams') validExamIds.add(String(data.id));

        if (colName === 'fee_challans' && Number(data.paidAmount) > Number(data.totalAmount)) {
          perCollectionCounts[colName].invalid += 1;
          errors.push({
            collection: colName,
            index: i,
            id: String(data.id),
            reason: 'paidAmount cannot exceed totalAmount.',
          });
          continue;
        }

        const existingAny = await db.getById<StoredDoc>(colName, String(data.id));
        const rekey = Boolean(existingAny && existingAny.schoolId && existingAny.schoolId !== schoolId);
        if (rekey) {
          warnings.push(`ID conflict on ${colName}/${data.id} with external tenant; will assign a fresh ID inside your school.`);
        }
        const exists = Boolean(existingAny && existingAny.schoolId === schoolId);
        if (exists && !overwriteExisting) {
          perCollectionCounts[colName].duplicates += 1;
          continue;
        }
        perCollectionCounts[colName].valid += 1;
        staged.push({ col: colName, doc: data as StoredDoc, exists, rekey });
      }
    }

    // Referential integrity validation on staged child records
    const validStaged = staged.filter((item) => {
      const d = item.doc;
      if ((item.col === 'attendance' || item.col === 'fee_challans' || item.col === 'exam_results' || item.col === 'certificates') && !validStudentIds.has(String(d.studentId || ''))) {
        errors.push({ collection: item.col, index: -1, id: d.id, reason: `Missing referenced studentId "${d.studentId}".` });
        if (perCollectionCounts[item.col]) {
          perCollectionCounts[item.col].valid = Math.max(0, perCollectionCounts[item.col].valid - 1);
          perCollectionCounts[item.col].invalid += 1;
        }
        return false;
      }
      if (item.col === 'payroll' && !validStaffIds.has(String(d.staffId || ''))) {
        errors.push({ collection: item.col, index: -1, id: d.id, reason: `Missing referenced staffId "${d.staffId}".` });
        if (perCollectionCounts[item.col]) {
          perCollectionCounts[item.col].valid = Math.max(0, perCollectionCounts[item.col].valid - 1);
          perCollectionCounts[item.col].invalid += 1;
        }
        return false;
      }
      if (item.col === 'exam_results' && !validExamIds.has(String(d.examId || ''))) {
        errors.push({ collection: item.col, index: -1, id: d.id, reason: `Missing referenced examId "${d.examId}".` });
        if (perCollectionCounts[item.col]) {
          perCollectionCounts[item.col].valid = Math.max(0, perCollectionCounts[item.col].valid - 1);
          perCollectionCounts[item.col].invalid += 1;
        }
        return false;
      }
      return true;
    });

    const totalDuplicates = Object.values(perCollectionCounts).reduce((s, c) => s + c.duplicates, 0);
    const totalInvalid = Object.values(perCollectionCounts).reduce((s, c) => s + c.invalid, 0);

    if (dryRun) {
      res.json({
        ok: errors.length === 0,
        dryRun: true,
        wouldRestoreCount: validStaged.length,
        skippedDuplicates: totalDuplicates,
        invalidCount: totalInvalid,
        perCollectionCounts,
        warnings,
        errors: errors.slice(0, 100),
      });
      return;
    }

    if (errors.length > 0 && req.body.strictRejectOnError !== false) {
      res.status(400).json({
        error: `Restore aborted: ${errors.length} validation error(s) found. Run Dry-Run Preview to inspect details.`,
        invalidCount: totalInvalid,
        warnings,
        errors: errors.slice(0, 100),
      });
      return;
    }

    // Create an automatic pre-restore backup snapshot before writing anything!
    const snapshotTime = new Date().toISOString();
    const snapshotId = crypto.randomUUID();
    const snapshotPayload: Record<string, unknown[]> = {};
    await Promise.all(
      allowedKeys.map(async (k) => {
        snapshotPayload[k] = await db.listBySchool(k, schoolId);
      })
    );
    await db.insert('backup_snapshots', {
      id: snapshotId,
      schoolId,
      createdBy: req.auth!.name,
      reason: 'pre_restore_snapshot',
      collections: snapshotPayload,
      createdAt: snapshotTime,
      updatedAt: snapshotTime,
    });

    let restoredCount = 0;
    for (const item of validStaged) {
      const targetId = item.rekey ? crypto.randomUUID() : item.doc.id;
      const now = new Date().toISOString();
      await db.insert(item.col, {
        ...item.doc,
        id: targetId,
        schoolId,
        createdAt: typeof item.doc.createdAt === 'string' ? item.doc.createdAt : now,
        updatedAt: now,
      });
      restoredCount += 1;
    }

    await logAudit({
      actorRole: 'SCHOOL_ADMIN',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'SCHOOL_BACKUP_RESTORED',
      details: `Restored ${restoredCount}, duplicates skipped ${totalDuplicates}, invalid ${totalInvalid}, snapshot ${snapshotId.slice(0, 8)}`,
    });
    res.json({
      ok: true,
      dryRun: false,
      snapshotId,
      restoredCount,
      skippedDuplicates: totalDuplicates,
      skippedInvalid: totalInvalid,
      perCollectionCounts,
      warnings,
      errors: errors.slice(0, 50),
    });
  }
);
