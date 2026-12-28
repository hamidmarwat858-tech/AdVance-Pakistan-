import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db, type StoredDoc } from '../db/store.ts';
import { MAX_UPLOAD_BYTES } from '../config.ts';
import { hashSecret, isValidSafeUrl, sanitizeCsvCell } from '../security/crypto.ts';
import { deleteStoredFile, savePrivateImage } from '../security/storage.ts';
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
  classes: string[];
  sections: string[];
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

// School Overview Dashboard — strictly role-scoped!
schoolRouter.get('/dashboard', async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const role = req.auth!.role;
  const school = await getSchool(schoolId);
  const [students, staff, attendance, challans, payroll, exams, admissions, homework] =
    await Promise.all([
      db.listBySchool<StoredDoc>('students', schoolId),
      db.listBySchool<StoredDoc>('staff', schoolId),
      db.listBySchool<StoredDoc>('attendance', schoolId),
      db.listBySchool<StoredDoc>('fee_challans', schoolId),
      db.listBySchool<StoredDoc>('payroll', schoolId),
      db.listBySchool<StoredDoc>('exams', schoolId),
      db.listBySchool<StoredDoc>('admission_applications', schoolId),
      db.listBySchool<StoredDoc>('homework', schoolId),
    ]);

  const today = new Date().toISOString().slice(0, 10);
  const visibleStudents = students.filter((s) => canAccessStudent(req, s));
  const visibleIds = new Set(visibleStudents.map((s) => s.id));
  const visibleClasses = new Set(visibleStudents.map((s) => String(s.className || '')));

  const todayPresent = attendance.filter(
    (a) => a.date === today && a.status === 'present' && visibleIds.has(String(a.studentId || ''))
  ).length;

  const showFinance = role === 'SCHOOL_ADMIN' || role === 'ACCOUNTANT';
  const feeCollected = showFinance
    ? challans
        .filter((c) => c.status === 'paid' || Number(c.paidAmount || 0) > 0)
        .reduce((sum, c) => sum + Number(c.paidAmount || 0), 0)
    : 0;
  const feePending = showFinance
    ? challans
        .filter((c) => c.status !== 'paid')
        .reduce((sum, c) => sum + Math.max(0, Number(c.totalAmount || 0) - Number(c.paidAmount || 0)), 0)
    : 0;

  res.json({
    school: school
      ? {
          id: school.id,
          name: school.name,
          schoolCode: school.schoolCode,
          slug: school.slug,
          status: school.status,
          city: school.city,
          academicSession: school.academicSession,
          classes: school.classes || [],
          sections: school.sections || [],
          enabledModules: school.enabledModules || [],
          logoUrl: school.logoMediaId ? `/api/public/media/${school.logoMediaId}` : '',
        }
      : null,
    stats: {
      totalStudents: visibleStudents.length,
      totalStaff: role === 'SCHOOL_ADMIN' || role === 'ACCOUNTANT' ? staff.length : 0,
      todayPresent,
      feeCollectedPkr: feeCollected,
      feePendingPkr: feePending,
      payrollEntries: role === 'SCHOOL_ADMIN' || role === 'ACCOUNTANT' ? payroll.length : 0,
      examsCount: exams.length,
      pendingAdmissions:
        role === 'SCHOOL_ADMIN' ? admissions.filter((a) => a.status === 'pending').length : 0,
      homeworkCount:
        role === 'SCHOOL_ADMIN'
          ? homework.length
          : homework.filter((h) => visibleClasses.has(String(h.className || ''))).length,
    },
  });
});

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
    const [students, attendance, challans, payroll, results] = await Promise.all([
      db.listBySchool<StoredDoc>('students', schoolId),
      db.listBySchool<StoredDoc>('attendance', schoolId),
      db.listBySchool<StoredDoc>('fee_challans', schoolId),
      db.listBySchool<StoredDoc>('payroll', schoolId),
      db.listBySchool<StoredDoc>('exam_results', schoolId),
    ]);

    const totalAttendance = attendance.length;
    const presentCount = attendance.filter((a) => a.status === 'present').length;
    const attendanceRate = totalAttendance > 0 ? Number(((presentCount / totalAttendance) * 100).toFixed(1)) : 0;

    const totalBilled = challans.reduce((s, c) => s + Number(c.totalAmount || 0), 0);
    const totalCollected = challans.reduce((s, c) => s + Number(c.paidAmount || 0), 0);
    const totalPayroll = payroll.reduce((s, p) => s + Number(p.netSalary || 0), 0);

    const avgExamScore =
      results.length > 0
        ? Number((results.reduce((s, r) => s + Number(r.percentage || 0), 0) / results.length).toFixed(1))
        : 0;

    // Class-wise breakdown
    const classCounts = new Map<string, number>();
    for (const st of students) {
      const cls = String(st.className || 'Unassigned');
      classCounts.set(cls, (classCounts.get(cls) || 0) + 1);
    }

    res.json({
      studentsCount: students.length,
      attendanceRecords: totalAttendance,
      attendanceRate,
      totalBilledPkr: totalBilled,
      totalCollectedPkr: totalCollected,
      totalOutstandingPkr: Math.max(0, totalBilled - totalCollected),
      totalPayrollPkr: totalPayroll,
      averageExamPercentage: avgExamScore,
      classBreakdown: [...classCounts.entries()].map(([className, count]) => ({ className, count })),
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
  className: z.string().trim().min(1).max(60),
  section: z.string().trim().min(1).max(20),
  dateOfBirth: z.string().trim().max(30).optional().default(''),
  bForm: z.string().trim().max(30).optional().default(''),
  parentMobile: z.string().trim().min(7).max(25),
  address: z.string().trim().max(250).optional().default(''),
  monthlyFeePkr: z.coerce.number().min(0).max(500000).optional().default(0),
});

schoolRouter.get('/students', requireModule('students'), async (req: AuthenticatedRequest, res) => {
  const schoolId = req.auth!.schoolId!;
  const all = await db.listBySchool<StoredDoc>('students', schoolId);
  const filtered = all.filter((s) => canAccessStudent(req, s));
  // Strip sensitive personal identifiers for Accountant billing-only view
  if (req.auth!.role === 'ACCOUNTANT') {
    res.json({
      students: filtered.map((s) => ({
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
    });
    return;
  }
  res.json({ students: filtered });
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
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, parsed.data.className)) {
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
    const updated = await db.update('students', existing.id, parsed.data, schoolId);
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
    const staff = await db.listBySchool<StoredDoc>('staff', req.auth!.schoolId!);
    res.json({ staff });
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
        const saved = savePrivateImage(schoolId, req.file.buffer, 'staff-photo');
        photoMediaId = crypto.randomUUID();
        await db.insert('media_files', {
          id: photoMediaId,
          schoolId,
          kind: 'staff_photo',
          visibility: 'public',
          filePath: saved.filePath,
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
  const existing = await db.listBySchool<StoredDoc>('school_users', schoolId);
  if (existing.some((u) => String(u.email).toLowerCase() === parsed.data.email.toLowerCase())) {
    res.status(409).json({ error: 'An account with this email already exists in your school.' });
    return;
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
    email: parsed.data.email.toLowerCase(),
    passwordHash: hashSecret(parsed.data.password),
    role: parsed.data.role,
    permissions: parsed.data.permissions,
    linkedStudentIds: safeLinkedIds,
    assignedClasses: parsed.data.assignedClasses,
    active: true,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('school_users', user);
  await logAudit({
    actorRole: 'SCHOOL_ADMIN',
    actorId: req.auth!.userId,
    actorName: req.auth!.name,
    schoolId,
    action: 'SCHOOL_USER_CREATED',
    target: user.email,
    details: `Role: ${user.role}, linked: ${safeLinkedIds.length}, classes: ${parsed.data.assignedClasses.join(',')}`,
  });
  const { passwordHash: _pw, ...safe } = user;
  res.status(201).json({ user: safe });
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
      className: student.className,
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
    const challans = await db.listBySchool<StoredDoc>('fee_challans', schoolId);
    if (req.auth!.role === 'PARENT' || req.auth!.role === 'STUDENT') {
      const linked = new Set(req.auth!.linkedStudentIds || []);
      res.json({ challans: challans.filter((c) => linked.has(String(c.studentId || ''))) });
      return;
    }
    res.json({ challans });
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
      className: student.className,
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
    const amount = Number(req.body.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Enter a valid payment amount.' });
      return;
    }
    const challan = await db.getById<StoredDoc>('fee_challans', req.params.id, schoolId);
    if (!challan) {
      res.status(404).json({ error: 'Fee challan not found.' });
      return;
    }
    const newPaid = Number(challan.paidAmount || 0) + amount;
    const status = newPaid >= Number(challan.totalAmount || 0) ? 'paid' : 'partial';
    const updated = await db.update(
      'fee_challans',
      challan.id,
      { paidAmount: newPaid, status, paidAt: new Date().toISOString() },
      schoolId
    );
    res.json({ challan: updated });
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
    const records = await db.listBySchool<StoredDoc>('payroll', req.auth!.schoolId!);
    res.json({ payroll: records });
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
    const [exams, results, students] = await Promise.all([
      db.listBySchool<StoredDoc>('exams', schoolId),
      db.listBySchool<StoredDoc>('exam_results', schoolId),
      db.listBySchool<StoredDoc>('students', schoolId),
    ]);
    if (req.auth!.role === 'SCHOOL_ADMIN') {
      res.json({ exams, results });
      return;
    }
    const allowedIds = new Set(students.filter((s) => canAccessStudent(req, s)).map((s) => s.id));
    res.json({
      exams:
        req.auth!.role === 'TEACHER'
          ? exams.filter((e) => (req.auth!.assignedClasses || []).includes(String(e.className || '')))
          : exams,
      results: results.filter(
        (r) =>
          allowedIds.has(String(r.studentId || '')) &&
          (req.auth!.role === 'TEACHER' || r.published !== false)
      ),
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
      className: z.string().trim().min(1).max(60),
      session: z.string().trim().min(4).max(30),
      date: z.string().trim().min(4).max(20),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid exam details.' });
      return;
    }
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, parsed.data.className)) {
      res.status(403).json({ error: 'Teachers can only create exams for their assigned classes.' });
      return;
    }
    const now = new Date().toISOString();
    const exam = { id: crypto.randomUUID(), schoolId, ...parsed.data, createdAt: now, updatedAt: now };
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
      className: student.className,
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
      className: student.className,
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
      className: z.string().trim().min(1).max(60),
      section: z.string().trim().max(20).optional().default('A'),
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
    if (req.auth!.role === 'TEACHER' && !canAccessClass(req, parsed.data.className)) {
      res.status(403).json({ error: 'Teachers can only assign homework to assigned classes.' });
      return;
    }
    const now = new Date().toISOString();
    const hw = {
      id: crypto.randomUUID(),
      schoolId,
      ...parsed.data,
      assignedBy: req.auth!.name,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('homework', hw);
    res.status(201).json({ homework: hw });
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
      className: z.string().trim().min(1).max(60),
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
    const now = new Date().toISOString();
    const slot = { id: crypto.randomUUID(), schoolId, ...parsed.data, createdAt: now, updatedAt: now };
    await db.insert('timetable', slot);
    res.status(201).json({ slot });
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
      className: String(appRec.applyingForClass || 'Grade 1'),
      section: typeof req.body.section === 'string' && req.body.section.trim() ? req.body.section.trim() : 'A',
      dateOfBirth: String(appRec.dateOfBirth || ''),
      bForm: '',
      parentMobile: String(appRec.parentMobile || ''),
      address: String(appRec.address || ''),
      monthlyFeePkr: Number(req.body.monthlyFeePkr || 0),
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('students', student);
    await db.update('admission_applications', appRec.id, { status: 'enrolled', enrolledStudentId: studentId }, schoolId);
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
    try {
      const saved = savePrivateImage(schoolId, req.file.buffer, kind);
      const mediaId = crypto.randomUUID();
      const now = new Date().toISOString();
      await db.insert('media_files', {
        id: mediaId,
        schoolId,
        kind: `website_${kind}`,
        visibility: 'public',
        filePath: saved.filePath,
        mime: saved.mime,
        size: saved.size,
        sha256: saved.sha256,
        createdAt: now,
        updatedAt: now,
      });

      const configs = await db.listBySchool<StoredDoc>('public_site_configs', schoolId);
      const existing = configs[0];
      if (kind === 'hero') {
        if (existing?.heroMediaId) {
          const oldMedia = await db.getById<StoredDoc>('media_files', String(existing.heroMediaId), schoolId);
          if (oldMedia?.filePath) deleteStoredFile(String(oldMedia.filePath));
        }
        if (existing) {
          await db.update('public_site_configs', existing.id, { heroMediaId: mediaId }, schoolId);
        }
      } else {
        const gallery = Array.isArray(existing?.gallery) ? [...existing.gallery] : [];
        gallery.push({ mediaId, caption });
        if (existing) {
          await db.update('public_site_configs', existing.id, { gallery: gallery.slice(0, 16) }, schoolId);
        }
      }
      res.status(201).json({ mediaId, url: `/api/public/media/${mediaId}`, kind, caption });
    } catch (err) {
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
      deleteStoredFile(String(media.filePath));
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

schoolRouter.post(
  '/restore',
  requireModule('backup'),
  requireRoles(['SCHOOL_ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const schoolId = req.auth!.schoolId!;
    const collections = req.body?.collections;
    const overwriteExisting = Boolean(req.body?.overwriteExisting);
    if (!collections || typeof collections !== 'object') {
      res.status(400).json({ error: 'Invalid backup JSON payload.' });
      return;
    }
    const warnings: string[] = [];
    if (req.body.schoolId && req.body.schoolId !== schoolId) {
      warnings.push('Backup file originated from a different school ID. All restored items were re-bound to your school.');
    }
    if (req.body.schemaVersion && req.body.schemaVersion !== 2) {
      warnings.push(`Backup schema version (${req.body.schemaVersion}) differs from current version (2).`);
    }
    const allowed = [
      'students',
      'staff',
      'attendance',
      'fee_challans',
      'payroll',
      'exams',
      'exam_results',
      'homework',
      'timetable',
      'certificates',
    ] as const;

    let restoredCount = 0;
    let skippedDuplicates = 0;
    let skippedInvalid = 0;

    for (const colName of allowed) {
      const items = collections[colName];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) {
          skippedInvalid += 1;
          continue;
        }
        const existingAny = await db.getById<StoredDoc>(colName, item.id);
        if (existingAny && existingAny.schoolId && existingAny.schoolId !== schoolId) {
          // Never overwrite another tenant's document — re-key safely into the restoring school
          await db.insert(colName, { ...item, id: crypto.randomUUID(), schoolId });
          warnings.push(`Re-keyed conflicting ${colName} record ID into your school to prevent overwriting external records.`);
          restoredCount += 1;
          continue;
        }
        if (existingAny && !overwriteExisting) {
          skippedDuplicates += 1;
          continue;
        }
        // Strictly overwrite schoolId to authenticated tenant!
        await db.insert(colName, { ...item, schoolId });
        restoredCount += 1;
      }
    }

    await logAudit({
      actorRole: 'SCHOOL_ADMIN',
      actorId: req.auth!.userId,
      actorName: req.auth!.name,
      schoolId,
      action: 'SCHOOL_BACKUP_RESTORED',
      details: `Restored ${restoredCount}, duplicates skipped ${skippedDuplicates}, invalid ${skippedInvalid}`,
    });
    res.json({ ok: true, restoredCount, skippedDuplicates, skippedInvalid, warnings });
  }
);
