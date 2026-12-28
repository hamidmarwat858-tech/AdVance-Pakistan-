import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, type StoredDoc } from '../db/store.ts';
import { createSignedPrivateUrl, readObjectBuffer } from '../security/storage.ts';
import { checkRateLimit, logAudit, recordRateLimitFailure, clearRateLimit } from '../security/auth.ts';
import { formatPublicClassConfigs, resolveSchoolClassAndSection } from '../security/classConfig.ts';

export const publicRouter = Router();

interface SchoolDoc extends StoredDoc {
  id: string;
  name: string;
  slug: string;
  schoolCode: string;
  institutionType?: 'school' | 'college' | 'school_and_college' | 'institute';
  city: string;
  address: string;
  primaryMobile: string;
  secondaryMobile?: string;
  email: string;
  academicSession: string;
  classes: string[];
  sections: string[];
  classConfigs?: unknown;
  facilities: string[];
  enabledModules: string[];
  status: string;
  logoMediaId?: string;
}

interface MediaDoc extends StoredDoc {
  id: string;
  schoolId: string;
  kind: string;
  visibility: 'public' | 'private';
  filePath: string;
  storageDriver?: 'local' | 's3';
  mime: string;
}

// Serve ONLY explicitly public media (logos, staff photos, hero banner, gallery). CNIC files are strictly blocked!
publicRouter.get('/media/:mediaId', async (req, res) => {
  const media = await db.getById<MediaDoc>('media_files', req.params.mediaId);
  if (!media || media.visibility !== 'public') {
    res.status(404).json({ error: 'Public asset not found.' });
    return;
  }
  try {
    const driver = media.storageDriver || 'local';
    if (driver === 's3') {
      const signed = await createSignedPrivateUrl(media.filePath, 's3', 600);
      if (signed) {
        res.redirect(302, signed);
        return;
      }
    }
    const buffer = await readObjectBuffer(media.filePath, driver);
    if (!buffer) {
      res.status(404).json({ error: 'Asset file missing.' });
      return;
    }
    res.setHeader('Content-Type', media.mime);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buffer);
  } catch {
    res.status(403).json({ error: 'Access denied.' });
  }
});

// List published active school websites (excludes archived and suspended schools)
publicRouter.get('/schools', async (_req, res) => {
  const schools = await db.listAll<SchoolDoc>('schools');
  const visible = schools
    .filter(
      (s) =>
        (s.enabledModules || []).includes('public_website') &&
        s.status !== 'archived' &&
        s.status !== 'suspended'
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      institutionType: s.institutionType || 'school',
      city: s.city,
      academicSession: s.academicSession,
      logoUrl: s.logoMediaId ? `/api/public/media/${s.logoMediaId}` : '',
      status: s.status === 'overdue' ? 'active' : s.status,
    }));
  res.json({ schools: visible });
});

// Get full public school website data for a single tenant
publicRouter.get('/schools/:slug', async (req, res) => {
  const schools = await db.listAll<SchoolDoc>('schools');
  const school = schools.find((s) => s.slug === req.params.slug);
  if (
    !school ||
    !(school.enabledModules || []).includes('public_website') ||
    school.status === 'archived'
  ) {
    res.status(404).json({ error: 'School website not found or not published.' });
    return;
  }
  if (school.status === 'suspended') {
    res.status(403).json({
      code: 'SCHOOL_SUSPENDED',
      error: 'This institution website is temporarily unavailable.',
    });
    return;
  }

  const siteConfigs = await db.listBySchool<StoredDoc>('public_site_configs', school.id);
  const config = siteConfigs[0] || {};
  const staff = await db.listBySchool<StoredDoc>('staff', school.id);
  const results = await db.listBySchool<StoredDoc>('exam_results', school.id);
  const students = await db.listBySchool<StoredDoc>('students', school.id);

  // Compute Top 3 toppers strictly from real published exam_results
  const studentMap = new Map(students.map((st) => [st.id, st]));
  const toppers = [...results]
    .filter((r) => typeof r.percentage === 'number' && r.published !== false)
    .sort((a, b) => Number(b.percentage) - Number(a.percentage))
    .slice(0, 3)
    .map((r, idx) => {
      const stu = studentMap.get(String(r.studentId || ''));
      return {
        position: idx + 1,
        studentName: String(r.studentName || stu?.name || ''),
        className: String(r.className || stu?.className || ''),
        examTitle: String(r.examTitle || ''),
        percentage: Number(r.percentage || 0),
        obtainedMarks: Number(r.obtainedMarks || 0),
        totalMarks: Number(r.totalMarks || 0),
      };
    });

  const publicStaff = staff
    .filter((st) => st.showOnWebsite !== false)
    .map((st) => ({
      id: st.id,
      name: String(st.name || ''),
      designation: String(st.designation || ''),
      qualification: String(st.qualification || ''),
      subject: String(st.subject || ''),
      photoUrl: st.photoMediaId ? `/api/public/media/${st.photoMediaId}` : '',
    }));

  const gallery = Array.isArray(config.gallery)
    ? (config.gallery as Array<{ mediaId: string; caption?: string }>).map((g) => ({
        mediaId: g.mediaId,
        url: `/api/public/media/${g.mediaId}`,
        caption: String(g.caption || ''),
      }))
    : [];

  const publicClassConfigs = formatPublicClassConfigs(school);

  res.json({
    school: {
      id: school.id,
      name: school.name,
      slug: school.slug,
      schoolCode: school.schoolCode,
      institutionType: school.institutionType || 'school',
      city: school.city,
      address: school.address,
      primaryMobile: school.primaryMobile,
      secondaryMobile: school.secondaryMobile || '',
      email: school.email,
      academicSession: school.academicSession,
      classes: publicClassConfigs.map((c) => c.name),
      classConfigs: publicClassConfigs,
      facilities: school.facilities || [],
      logoUrl: school.logoMediaId ? `/api/public/media/${school.logoMediaId}` : '',
      onlineAdmissionsEnabled: (school.enabledModules || []).includes('online_admissions'),
      status: school.status === 'overdue' ? 'active' : school.status,
    },
    site: {
      tagline: String(config.tagline || 'Building Character & Academic Excellence'),
      taglineUr: String(config.taglineUr || ''),
      aboutText: String(
        config.aboutText ||
          `${school.name} is committed to quality education in ${school.city} for academic session ${school.academicSession}.`
      ),
      aboutTextUr: String(config.aboutTextUr || ''),
      primaryColor: String(config.primaryColor || '#0B4F3F'),
      secondaryColor: String(config.secondaryColor || '#1E293B'),
      heroImageUrl: config.heroMediaId
        ? `/api/public/media/${config.heroMediaId}`
        : String(config.heroImageUrl || ''),
      programs: Array.isArray(config.programs) ? config.programs : [],
      activities: Array.isArray(config.activities) ? config.activities : [],
      gallery,
      contactHours: String(config.contactHours || 'Monday – Saturday, 8:00 AM – 2:00 PM'),
      showToppers: config.showToppers !== false,
      showStaff: config.showStaff !== false,
    },
    staff: publicStaff,
    toppers,
  });
});

// Online admission form submission (rate limited)
const admissionSchema = z.object({
  studentName: z.string().trim().min(2).max(120),
  fatherName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().trim().min(4).max(32),
  classId: z.string().trim().max(80).optional().default(''),
  applyingForClass: z.string().trim().min(1).max(60),
  section: z.string().trim().max(20).optional().default(''),
  sectionId: z.string().trim().max(120).optional().default(''),
  parentMobile: z.string().trim().min(7).max(25),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  previousSchool: z.string().trim().max(150).optional().default(''),
  address: z.string().trim().min(3).max(250),
});

publicRouter.post('/schools/:slug/admissions', async (req, res) => {
  const rateKey = `adm:${req.ip}:${req.params.slug}`;
  const rate = await checkRateLimit(rateKey, 15);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ error: `Too many submissions. Retry in ${rate.retryAfterSec}s.` });
    return;
  }

  const schools = await db.listAll<SchoolDoc>('schools');
  const school = schools.find((s) => s.slug === req.params.slug);
  if (
    !school ||
    school.status === 'archived' ||
    school.status === 'suspended' ||
    !(school.enabledModules || []).includes('public_website') ||
    !(school.enabledModules || []).includes('online_admissions')
  ) {
    res.status(404).json({ error: 'Online admissions are not currently open for this school.' });
    return;
  }
  const parsed = admissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required admission fields.' });
    return;
  }
  const resolved = resolveSchoolClassAndSection(
    school,
    {
      classId: parsed.data.classId,
      className: parsed.data.applyingForClass,
      section: parsed.data.section,
      sectionId: parsed.data.sectionId,
    },
    { requireSection: false, defaultFirstSection: true }
  );
  if (!resolved.ok) {
    res.status(400).json({ error: resolved.error });
    return;
  }
  await recordRateLimitFailure(rateKey, 10 * 60 * 1000);
  const now = new Date().toISOString();
  const refNo = `ADM-${Date.now().toString().slice(-6)}-${crypto.randomInt(10, 99)}`;
  const appRecord = {
    id: crypto.randomUUID(),
    schoolId: school.id,
    referenceNumber: refNo,
    ...parsed.data,
    classId: resolved.classId,
    applyingForClass: resolved.className,
    section: resolved.section,
    sectionId: resolved.sectionId,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  await db.insert('admission_applications', appRecord);
  await logAudit({
    actorRole: 'PUBLIC',
    actorId: 'online-applicant',
    actorName: parsed.data.studentName,
    schoolId: school.id,
    action: 'ONLINE_ADMISSION_SUBMITTED',
    target: refNo,
    ip: req.ip,
  });
  res.status(201).json({ referenceNumber: refNo, status: 'pending' });
});

// Secure Online Results lookup with persistent rate limiting against brute-force guessing
const resultLookupSchema = z.object({
  rollNumber: z.string().trim().min(1).max(40),
  verificationValue: z.string().trim().min(4).max(40),
});

publicRouter.post('/schools/:slug/results/lookup', async (req, res) => {
  const parsed = resultLookupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide both Roll Number and Date of Birth / B-Form / Mobile.' });
    return;
  }
  const rateKey = `res:${req.ip}:${req.params.slug}:${parsed.data.rollNumber.toLowerCase()}`;
  const rate = await checkRateLimit(rateKey, 8);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Too many failed result verification attempts. Try again in ${rate.retryAfterSec} seconds.`,
    });
    return;
  }

  const schools = await db.listAll<SchoolDoc>('schools');
  const school = schools.find((s) => s.slug === req.params.slug);
  if (
    !school ||
    school.status === 'archived' ||
    school.status === 'suspended' ||
    !(school.enabledModules || []).includes('public_website')
  ) {
    res.status(404).json({ error: 'School not found.' });
    return;
  }

  const students = await db.listBySchool<StoredDoc>('students', school.id);
  const student = students.find(
    (st) => String(st.rollNumber || '').toLowerCase() === parsed.data.rollNumber.toLowerCase()
  );
  if (!student) {
    await recordRateLimitFailure(rateKey);
    res.status(404).json({ error: 'No matching student result found.' });
    return;
  }
  const v = parsed.data.verificationValue.trim().toLowerCase();
  const dobMatch = Boolean(student.dateOfBirth) && String(student.dateOfBirth).toLowerCase() === v;
  const digits = v.replace(/\D/g, '');
  const mobileMatch =
    digits.length >= 6 && String(student.parentMobile || '').replace(/\D/g, '').endsWith(digits);
  const bformMatch = Boolean(student.bForm) && String(student.bForm).toLowerCase() === v;

  if (!dobMatch && !mobileMatch && !bformMatch) {
    await recordRateLimitFailure(rateKey);
    res.status(403).json({
      error: 'Verification failed. Enter exact Date of Birth, B-Form, or at least last 6 digits of Parent Mobile.',
    });
    return;
  }

  await clearRateLimit(rateKey);
  const allResults = await db.listBySchool<StoredDoc>('exam_results', school.id);
  const studentResults = allResults.filter((r) => r.studentId === student.id && r.published !== false);

  res.json({
    student: {
      name: student.name,
      fatherName: student.fatherName,
      rollNumber: student.rollNumber,
      className: student.className,
      section: student.section,
    },
    results: studentResults.map((r) => ({
      id: r.id,
      examTitle: r.examTitle,
      subjects: r.subjects,
      obtainedMarks: r.obtainedMarks,
      totalMarks: r.totalMarks,
      percentage: r.percentage,
      grade: r.grade,
      remarks: r.remarks,
    })),
  });
});
