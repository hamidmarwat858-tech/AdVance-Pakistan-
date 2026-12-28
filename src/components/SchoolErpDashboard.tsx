import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  Camera,
  ClipboardCheck,
  Database,
  Download,
  ExternalLink,
  Globe,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import jsQR from 'jsqr';
import { apiRequest, downloadAuthorizedFile, setSchoolToken } from '../lib/api';
import { ERP_LABELS, formatPkr, type AuthUser } from '../lib/types';

interface PaginationMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface SchoolErpDashboardProps {
  user: AuthUser;
  onLogout: () => void;
  onOpenWebsite: (slug: string) => void;
}

type ErpTab =
  | 'overview'
  | 'parent_portal'
  | 'reports'
  | 'students'
  | 'staff'
  | 'attendance'
  | 'fees'
  | 'payroll'
  | 'exams'
  | 'certificates'
  | 'homework'
  | 'timetable'
  | 'admissions'
  | 'website'
  | 'backup';

interface SubjectRow {
  name: string;
  obtained: string;
  total: string;
}

interface ParentOverviewPayload {
  students: Array<{ id: string; name: string; fatherName: string; rollNumber: string; className: string; section: string }>;
  attendance: Array<Record<string, unknown>>;
  challans: Array<Record<string, unknown>>;
  results: Array<Record<string, unknown>>;
  homework: Array<Record<string, unknown>>;
  timetable: Array<Record<string, unknown>>;
}

interface ReportsSummary {
  studentsCount: number;
  attendanceRecords: number;
  attendanceRate: number;
  totalBilledPkr: number;
  totalCollectedPkr: number;
  totalOutstandingPkr: number;
  totalPayrollPkr: number;
  averageExamPercentage: number;
  classBreakdown: Array<{ className: string; count: number }>;
}

const isParentOrStudentRole = (role: string) => role === 'PARENT' || role === 'STUDENT';

export const SchoolErpDashboard: React.FC<SchoolErpDashboardProps> = ({
  user,
  onLogout,
  onOpenWebsite,
}) => {
  const isUrInit = false;
  const [lang, setLang] = useState<'en' | 'ur'>(isUrInit ? 'ur' : 'en');
  const isUr = lang === 'ur';
  const [tab, setTab] = useState<ErpTab>(
    isParentOrStudentRole(user.role) ? 'parent_portal' : 'overview'
  );

  const [dash, setDash] = useState<{
    school: {
      id: string;
      name: string;
      schoolCode: string;
      slug: string;
      status: string;
      city: string;
      academicSession: string;
      institutionType?: 'school' | 'college' | 'school_and_college' | 'institute';
      classConfigs?: Array<{
        id: string;
        name: string;
        category: string;
        sections: string[];
        sectionItems?: Array<{ id: string; name: string }>;
        enabled: boolean;
        order: number;
      }>;
      totalClasses?: number;
      totalSections?: number;
      enabledModules: string[];
      logoUrl?: string;
    } | null;
    stats: {
      totalStudents: number;
      totalStaff: number;
      todayPresent: number;
      feeCollectedPkr: number;
      feePendingPkr: number;
      pendingAdmissions: number;
      examsCount: number;
      homeworkCount: number;
    };
  } | null>(null);

  const [parentData, setParentData] = useState<ParentOverviewPayload | null>(null);
  const [reportData, setReportData] = useState<ReportsSummary | null>(null);
  const [students, setStudents] = useState<Array<Record<string, unknown>>>([]);
  const [staff, setStaff] = useState<Array<Record<string, unknown>>>([]);
  const [portalUsers, setPortalUsers] = useState<Array<Record<string, unknown>>>([]);
  const [attendance, setAttendance] = useState<Array<Record<string, unknown>>>([]);
  const [challans, setChallans] = useState<Array<Record<string, unknown>>>([]);
  const [payroll, setPayroll] = useState<Array<Record<string, unknown>>>([]);
  const [exams, setExams] = useState<Array<Record<string, unknown>>>([]);
  const [results, setResults] = useState<Array<Record<string, unknown>>>([]);
  const [certificates, setCertificates] = useState<Array<Record<string, unknown>>>([]);
  const [homework, setHomework] = useState<Array<Record<string, unknown>>>([]);
  const [timetable, setTimetable] = useState<Array<Record<string, unknown>>>([]);
  const [admissions, setAdmissions] = useState<Array<Record<string, unknown>>>([]);
  const [siteCfg, setSiteCfg] = useState({
    tagline: '',
    taglineUr: '',
    aboutText: '',
    aboutTextUr: '',
    primaryColor: '#0B4F3F',
    heroImageUrl: '',
    contactHours: '',
    programsText: '',
    activitiesText: '',
    showToppers: true,
    showStaff: true,
    gallery: [] as Array<{ mediaId: string; url: string; caption: string }>,
  });
  const [galleryCaption, setGalleryCaption] = useState('');

  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [qrModal, setQrModal] = useState<{ dataUrl: string; studentName: string; rollNumber: string; qrToken: string } | null>(null);
  const [printResult, setPrintResult] = useState<Record<string, unknown> | null>(null);

  // Edit modals
  const [editStudent, setEditStudent] = useState<Record<string, string> | null>(null);
  const [editStaff, setEditStaff] = useState<Record<string, string> | null>(null);
  const [editUser, setEditUser] = useState<{
    id: string;
    name: string;
    username: string;
    email: string;
    role: 'TEACHER' | 'ACCOUNTANT' | 'PARENT' | 'STUDENT';
    active: boolean;
    assignedClassesText: string;
    linkedStudentIds: string[];
    newPassword: string;
  } | null>(null);
  const [editPayroll, setEditPayroll] = useState<{
    id: string;
    staffName: string;
    month: string;
    baseSalary: string;
    allowance: string;
    deduction: string;
    status: string;
  } | null>(null);
  const [editExam, setEditExam] = useState<{
    id: string;
    title: string;
    classId: string;
    className: string;
    session: string;
    date: string;
  } | null>(null);
  const [editResult, setEditResult] = useState<{
    id: string;
    studentName: string;
    examTitle: string;
    remarks: string;
    published: boolean;
    subjects: SubjectRow[];
  } | null>(null);
  const [editHomework, setEditHomework] = useState<{
    id: string;
    classId: string;
    className: string;
    sectionId: string;
    section: string;
    subject: string;
    title: string;
    description: string;
    dueDate: string;
  } | null>(null);
  const [editTimetable, setEditTimetable] = useState<{
    id: string;
    classId: string;
    className: string;
    day: string;
    periodTime: string;
    subject: string;
    teacherName: string;
  } | null>(null);

  const [partialPay, setPartialPay] = useState<{
    id: string;
    challanNumber: string;
    remaining: number;
    amount: string;
    method: string;
    referenceNo: string;
    notes: string;
    paymentHistory: Array<{
      id?: string;
      amount: number;
      method?: string;
      referenceNo?: string;
      notes?: string;
      recordedBy?: string;
      paidAt?: string;
    }>;
  } | null>(null);
  const [enrollModal, setEnrollModal] = useState<{
    id: string;
    studentName: string;
    classId: string;
    applyingForClass: string;
    rollNumber: string;
    sectionId: string;
    section: string;
    monthlyFeePkr: string;
  } | null>(null);

  // Server-side search & pagination states
  const [stuSearch, setStuSearch] = useState('');
  const [stuPage, setStuPage] = useState(1);
  const [stuPagination, setStuPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  const [staffSearch, setStaffSearch] = useState('');
  const [staffPage, setStaffPage] = useState(1);
  const [staffPagination, setStaffPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  const [feeSearch, setFeeSearch] = useState('');
  const [feePage, setFeePage] = useState(1);
  const [feePagination, setFeePagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  const [paySearch, setPaySearch] = useState('');
  const [payPage, setPayPage] = useState(1);
  const [payPagination, setPayPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  const [examSearch, setExamSearch] = useState('');
  const [examPage, setExamPage] = useState(1);
  const [resultsPagination, setResultsPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  // Backup restore state (with strict Zod dry-run preview)
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [stagedBackup, setStagedBackup] = useState<Record<string, unknown> | null>(null);
  const [restoreReport, setRestoreReport] = useState<{
    dryRun?: boolean;
    ok?: boolean;
    snapshotId?: string;
    restoredCount?: number;
    wouldRestoreCount?: number;
    skippedDuplicates: number;
    skippedInvalid?: number;
    invalidCount?: number;
    perCollectionCounts?: Record<string, { valid: number; invalid: number; duplicates: number }>;
    warnings: string[];
    errors?: Array<{ collection: string; index: number; id?: string; reason: string }>;
  } | null>(null);

  // Camera QR Scanner state (BarcodeDetector + bundled jsQR fallback)
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerStatus, setScannerStatus] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  // Forms
  const [stuForm, setStuForm] = useState({
    name: '', fatherName: '', rollNumber: '', classId: '', className: '', sectionId: '', section: 'A',
    dateOfBirth: '', bForm: '', parentMobile: '', monthlyFeePkr: '2500',
  });
  const [staffForm, setStaffForm] = useState({
    name: '', designation: 'Teacher', qualification: '', subject: '', mobile: '', salaryPkr: '35000',
  });
  const [staffPhoto, setStaffPhoto] = useState<File | null>(null);
  const [userForm, setUserForm] = useState({
    name: '',
    username: '',
    email: '',
    password: '',
    role: 'TEACHER' as 'TEACHER' | 'ACCOUNTANT' | 'PARENT' | 'STUDENT',
    assignedClassesText: '',
    linkedStudentIds: [] as string[],
  });
  const [qrInput, setQrInput] = useState('');
  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));
  const [feeForm, setFeeForm] = useState({
    studentId: '', month: new Date().toISOString().slice(0, 7), tuitionFee: '2500', otherCharges: '0', discount: '0', dueDate: new Date().toISOString().slice(0, 10),
  });
  const [payForm, setPayForm] = useState({
    staffId: '', month: new Date().toISOString().slice(0, 7), baseSalary: '35000', allowance: '0', deduction: '0',
  });
  const [examForm, setExamForm] = useState({
    title: '', classId: '', className: '', session: '2026-2027', date: new Date().toISOString().slice(0, 10),
  });
  const [resForm, setResForm] = useState({
    examId: '', studentId: '', remarks: '',
  });
  const [subjectRows, setSubjectRows] = useState<SubjectRow[]>([
    { name: 'Mathematics', obtained: '85', total: '100' },
    { name: 'English', obtained: '80', total: '100' },
  ]);
  const [certForm, setCertForm] = useState({
    studentId: '', type: 'bonafide', notes: '',
  });
  const [hwForm, setHwForm] = useState({
    classId: '', className: '', sectionId: '', section: 'A', subject: '', title: '', description: '', dueDate: new Date().toISOString().slice(0, 10),
  });
  const [ttForm, setTtForm] = useState({
    classId: '', className: '', day: 'Monday', periodTime: '08:00 - 08:45', subject: '', teacherName: '',
  });

  const t = ERP_LABELS[lang];
  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  const enabledModules = dash?.school?.enabledModules || user.enabledModules || [];
  const hasModule = (key: string) => enabledModules.includes(key);

  const allClassConfigs = dash?.school?.classConfigs || [];
  const activeClassConfigs = allClassConfigs.filter((c) => c.enabled);
  const findClassCfg = (classIdOrName: string) =>
    allClassConfigs.find((c) => c.id === classIdOrName || c.name.toLowerCase() === classIdOrName.toLowerCase());
  const getSectionsForClass = (classIdOrName: string): Array<{ id: string; name: string }> => {
    const cfg = findClassCfg(classIdOrName);
    if (!cfg) return [];
    if (cfg.sectionItems && cfg.sectionItems.length > 0) return cfg.sectionItems;
    return (cfg.sections || []).map((name) => ({ id: `${cfg.id}__${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, name }));
  };

  const loadDashboard = useCallback(async () => {
    try {
      const data = await apiRequest<typeof dash>('/api/school/dashboard', { scope: 'school' });
      setDash(data);
      const firstActive = data?.school?.classConfigs?.find((c) => c.enabled) || data?.school?.classConfigs?.[0];
      if (firstActive) {
        const firstSecName = firstActive.sections?.[0] || 'A';
        const firstSecId = firstActive.sectionItems?.[0]?.id || '';
        setStuForm((p) => (p.classId ? p : { ...p, classId: firstActive.id, className: firstActive.name, sectionId: firstSecId, section: firstSecName }));
        setExamForm((p) => (p.classId ? p : { ...p, classId: firstActive.id, className: firstActive.name }));
        setHwForm((p) => (p.classId ? p : { ...p, classId: firstActive.id, className: firstActive.name, sectionId: firstSecId, section: firstSecName }));
        setTtForm((p) => (p.classId ? p : { ...p, classId: firstActive.id, className: firstActive.name }));
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Unable to load dashboard.');
    }
  }, [notify]);

  const stopCameraScanner = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setScannerOpen(false);
  }, []);

  useEffect(() => {
    return () => stopCameraScanner();
  }, [stopCameraScanner]);

  const markQrAttendance = useCallback(
    async (rawCode: string) => {
      const token = rawCode.trim();
      if (!token) return;
      try {
        await apiRequest('/api/school/attendance', {
          method: 'POST',
          body: { qrToken: token, date: attDate, status: 'present', method: 'qr' },
          scope: 'school',
        });
        notify('ok', isUr ? 'حاضری لگ گئی۔' : `QR attendance marked present (${token.slice(0, 20)}).`);
        setQrInput('');
        const a = await apiRequest<{ attendance: Array<Record<string, unknown>> }>(
          `/api/school/attendance?date=${attDate}`,
          { scope: 'school' }
        );
        setAttendance(a.attendance || []);
        loadDashboard();
      } catch (err) {
        notify('err', err instanceof Error ? err.message : 'QR attendance failed.');
      }
    },
    [attDate, isUr, loadDashboard, notify]
  );

  const startCameraScanner = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setScannerStatus(
        isUr
          ? 'اس براؤزر میں کیمرہ دستیاب نہیں۔ نیچے دستی QR ٹوکن یا رول نمبر درج کریں۔'
          : 'Camera access is not available in this browser. Use manual QR token or roll number entry below.'
      );
      setScannerOpen(true);
      return;
    }
    const BarcodeDetectorCtor = (window as unknown as {
      BarcodeDetector?: new (opts: { formats: string[] }) => {
        detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
      };
    }).BarcodeDetector;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setScannerOpen(true);
      setScannerStatus(
        BarcodeDetectorCtor
          ? (isUr ? 'کیمرہ فعال ہے — QR کوڈ سامنے رکھیں۔' : 'Camera active (native detector) — point at a student QR ID badge.')
          : (isUr
              ? 'کیمرہ فعال ہے (کراس براؤزر jsQR ڈیکوڈر) — QR کوڈ سامنے رکھیں۔'
              : `Camera active (${t.qrFallbackReady}) — point at a student QR ID badge.`)
      );
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);

      let lastCode = '';
      let lastTime = 0;
      if (BarcodeDetectorCtor) {
        const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
        scanTimerRef.current = window.setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const val = codes[0]?.rawValue?.trim();
            if (val && (val !== lastCode || Date.now() - lastTime > 4000)) {
              lastCode = val;
              lastTime = Date.now();
              setQrInput(val);
              await markQrAttendance(val);
            }
          } catch {
            // ignore transient frame errors
          }
        }, 500);
      } else {
        // Cross-browser jsQR canvas fallback (Safari, iOS, Firefox)
        scanTimerRef.current = window.setInterval(async () => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
          try {
            const w = Math.min(640, video.videoWidth);
            const h = Math.round((video.videoHeight / video.videoWidth) * w);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return;
            ctx.drawImage(video, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
            const val = decoded?.data?.trim();
            if (val && (val !== lastCode || Date.now() - lastTime > 4000)) {
              lastCode = val;
              lastTime = Date.now();
              setQrInput(val);
              await markQrAttendance(val);
            }
          } catch {
            // ignore transient frame errors
          }
        }, 350);
      }
    } catch (err) {
      setScannerOpen(true);
      setScannerStatus(
        err instanceof Error ? err.message : 'Camera permission denied. Enter the QR token manually below.'
      );
    }
  };

  const loadTabData = useCallback(async (currentTab: ErpTab) => {
    try {
      if (currentTab === 'parent_portal') {
        const p = await apiRequest<ParentOverviewPayload>('/api/school/parent/overview', { scope: 'school' });
        setParentData(p);
      } else if (currentTab === 'reports' && hasModule('reports')) {
        const r = await apiRequest<ReportsSummary>('/api/school/reports/summary', { scope: 'school' });
        setReportData(r);
      } else if (currentTab === 'students' && hasModule('students')) {
        const qs = new URLSearchParams({ page: String(stuPage), pageSize: '20' });
        if (stuSearch.trim()) qs.set('search', stuSearch.trim());
        const r = await apiRequest<{ students: Array<Record<string, unknown>>; pagination?: PaginationMeta }>(
          `/api/school/students?${qs.toString()}`,
          { scope: 'school' }
        );
        setStudents(r.students || []);
        if (r.pagination) setStuPagination(r.pagination);
      } else if (currentTab === 'staff' && hasModule('staff')) {
        const qs = new URLSearchParams({ page: String(staffPage), pageSize: '20' });
        if (staffSearch.trim()) qs.set('search', staffSearch.trim());
        const r = await apiRequest<{ staff: Array<Record<string, unknown>>; pagination?: PaginationMeta }>(
          `/api/school/staff?${qs.toString()}`,
          { scope: 'school' }
        );
        setStaff(r.staff || []);
        if (r.pagination) setStaffPagination(r.pagination);
        if (user.role === 'SCHOOL_ADMIN') {
          const [u, st] = await Promise.all([
            apiRequest<{ users: Array<Record<string, unknown>> }>('/api/school/users', { scope: 'school' }),
            apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students?pageSize=200', { scope: 'school' }).catch(() => ({ students: [] })),
          ]);
          setPortalUsers(u.users || []);
          setStudents(st.students || []);
        }
      } else if (currentTab === 'attendance' && hasModule('attendance')) {
        const [a, s] = await Promise.all([
          apiRequest<{ attendance: Array<Record<string, unknown>> }>(`/api/school/attendance?date=${attDate}`, { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students?pageSize=100', { scope: 'school' }),
        ]);
        setAttendance(a.attendance || []);
        setStudents(s.students || []);
      } else if (currentTab === 'fees' && hasModule('fees')) {
        const qs = new URLSearchParams({ page: String(feePage), pageSize: '20' });
        if (feeSearch.trim()) qs.set('search', feeSearch.trim());
        const [f, s] = await Promise.all([
          apiRequest<{ challans: Array<Record<string, unknown>>; pagination?: PaginationMeta }>(
            `/api/school/fees?${qs.toString()}`,
            { scope: 'school' }
          ),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students?pageSize=100', { scope: 'school' }),
        ]);
        setChallans(f.challans || []);
        if (f.pagination) setFeePagination(f.pagination);
        setStudents(s.students || []);
      } else if (currentTab === 'payroll' && hasModule('payroll')) {
        const qs = new URLSearchParams({ page: String(payPage), pageSize: '20' });
        if (paySearch.trim()) qs.set('search', paySearch.trim());
        const [p, st] = await Promise.all([
          apiRequest<{ payroll: Array<Record<string, unknown>>; pagination?: PaginationMeta }>(
            `/api/school/payroll?${qs.toString()}`,
            { scope: 'school' }
          ),
          apiRequest<{ staff: Array<Record<string, unknown>> }>('/api/school/staff?pageSize=100', { scope: 'school' }),
        ]);
        setPayroll(p.payroll || []);
        if (p.pagination) setPayPagination(p.pagination);
        setStaff(st.staff || []);
      } else if (currentTab === 'exams' && hasModule('exams')) {
        const qs = new URLSearchParams({ page: String(examPage), pageSize: '20' });
        if (examSearch.trim()) qs.set('search', examSearch.trim());
        const [e, s] = await Promise.all([
          apiRequest<{
            exams: Array<Record<string, unknown>>;
            results: Array<Record<string, unknown>>;
            resultsPagination?: PaginationMeta;
          }>(`/api/school/exams?${qs.toString()}`, { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students?pageSize=100', { scope: 'school' }),
        ]);
        setExams(e.exams || []);
        setResults(e.results || []);
        if (e.resultsPagination) setResultsPagination(e.resultsPagination);
        setStudents(s.students || []);
      } else if (currentTab === 'certificates' && hasModule('certificates')) {
        const [c, s] = await Promise.all([
          apiRequest<{ certificates: Array<Record<string, unknown>> }>('/api/school/certificates', { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students?pageSize=100', { scope: 'school' }),
        ]);
        setCertificates(c.certificates || []);
        setStudents(s.students || []);
      } else if (currentTab === 'homework' && hasModule('homework')) {
        const h = await apiRequest<{ homework: Array<Record<string, unknown>> }>('/api/school/homework', { scope: 'school' });
        setHomework(h.homework || []);
      } else if (currentTab === 'timetable' && hasModule('timetable')) {
        const tt = await apiRequest<{ timetable: Array<Record<string, unknown>> }>('/api/school/timetable', { scope: 'school' });
        setTimetable(tt.timetable || []);
      } else if (currentTab === 'admissions' && hasModule('online_admissions')) {
        const adm = await apiRequest<{ admissions: Array<Record<string, unknown>> }>('/api/school/admissions', { scope: 'school' });
        setAdmissions(adm.admissions || []);
      } else if (currentTab === 'website' && hasModule('public_website')) {
        const w = await apiRequest<{ siteConfig: Record<string, unknown> | null }>('/api/school/website', { scope: 'school' });
        if (w.siteConfig) {
          setSiteCfg({
            tagline: String(w.siteConfig.tagline || ''),
            taglineUr: String(w.siteConfig.taglineUr || ''),
            aboutText: String(w.siteConfig.aboutText || ''),
            aboutTextUr: String(w.siteConfig.aboutTextUr || ''),
            primaryColor: String(w.siteConfig.primaryColor || '#0B4F3F'),
            heroImageUrl: String(w.siteConfig.heroImageUrl || ''),
            contactHours: String(w.siteConfig.contactHours || ''),
            programsText: Array.isArray(w.siteConfig.programs) ? w.siteConfig.programs.join('\n') : '',
            activitiesText: Array.isArray(w.siteConfig.activities) ? w.siteConfig.activities.join('\n') : '',
            showToppers: w.siteConfig.showToppers !== false,
            showStaff: w.siteConfig.showStaff !== false,
            gallery: Array.isArray(w.siteConfig.gallery)
              ? (w.siteConfig.gallery as Array<{ mediaId: string; url: string; caption: string }>)
              : [],
          });
        }
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Unable to load section.');
    }
  }, [
    attDate,
    examPage,
    examSearch,
    feePage,
    feeSearch,
    payPage,
    paySearch,
    staffPage,
    staffSearch,
    stuPage,
    stuSearch,
    user.role,
    enabledModules.join(','),
    notify,
  ]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (dash) loadTabData(tab);
  }, [tab, dash, loadTabData]);

  const handleLogout = async () => {
    stopCameraScanner();
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', scope: 'school' });
    } catch {
      // ignore
    }
    setSchoolToken(null);
    onLogout();
  };

  const handleConfirmedDelete = async (key: string, fn: () => Promise<void>) => {
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      window.setTimeout(() => setConfirmDeleteKey((k) => (k === key ? null : k)), 4000);
      return;
    }
    setConfirmDeleteKey(null);
    try {
      await fn();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const allNavItems: Array<{
    key: ErpTab;
    label: string;
    module?: string;
    roles: string[];
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'parent_portal', label: t.parentPortal, roles: ['PARENT', 'STUDENT'], icon: UserCheck },
    { key: 'overview', label: t.overview, roles: ['SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT'], icon: LayoutDashboard },
    { key: 'reports', label: t.reports, module: 'reports', roles: ['SCHOOL_ADMIN', 'ACCOUNTANT'], icon: BarChart3 },
    { key: 'students', label: t.students, module: 'students', roles: ['SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT'], icon: GraduationCap },
    { key: 'staff', label: t.staff, module: 'staff', roles: ['SCHOOL_ADMIN', 'ACCOUNTANT'], icon: Users },
    { key: 'attendance', label: t.attendance, module: 'attendance', roles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], icon: ClipboardCheck },
    { key: 'fees', label: t.fees, module: 'fees', roles: ['SCHOOL_ADMIN', 'ACCOUNTANT', 'PARENT', 'STUDENT'], icon: Receipt },
    { key: 'payroll', label: t.payroll, module: 'payroll', roles: ['SCHOOL_ADMIN', 'ACCOUNTANT'], icon: Wallet },
    { key: 'exams', label: t.exams, module: 'exams', roles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], icon: Award },
    { key: 'certificates', label: t.certificates, module: 'certificates', roles: ['SCHOOL_ADMIN', 'PARENT', 'STUDENT'], icon: Award },
    { key: 'homework', label: t.homework, module: 'homework', roles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], icon: BookOpen },
    { key: 'timetable', label: t.timetable, module: 'timetable', roles: ['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'], icon: Calendar },
    { key: 'admissions', label: t.admissions, module: 'online_admissions', roles: ['SCHOOL_ADMIN'], icon: UserPlus },
    { key: 'website', label: t.website, module: 'public_website', roles: ['SCHOOL_ADMIN'], icon: Globe },
    { key: 'backup', label: t.backup, module: 'backup', roles: ['SCHOOL_ADMIN'], icon: Database },
  ];
  const navItems = allNavItems.filter(
    (n) => n.roles.includes(user.role) && (!n.module || hasModule(n.module))
  );

  const canManageFees = user.role === 'SCHOOL_ADMIN' || user.role === 'ACCOUNTANT';
  const canManageAcademics = user.role === 'SCHOOL_ADMIN' || user.role === 'TEACHER';

  return (
    <div dir={isUr ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0 print:hidden">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-3">
          {dash?.school?.logoUrl ? (
            <img src={dash.school.logoUrl} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-lg object-contain border border-slate-200" />
          ) : (
            <div className="w-9 h-9 rounded-lg bg-[#ECF4F1] text-[#0B4F3F] font-bold flex items-center justify-center text-sm shrink-0">
              {(dash?.school?.name || user.schoolName || 'SC').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="font-display text-sm font-bold text-[#0F172A] truncate">
              {dash?.school?.name || user.schoolName}
            </p>
            <p className="text-[11px] font-mono text-slate-500 ltr-force">{dash?.school?.schoolCode || user.schoolCode}</p>
          </div>
        </div>
        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                onClick={() => {
                  if (tab === 'attendance' && item.key !== 'attendance') stopCameraScanner();
                  setTab(item.key);
                }}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === item.key ? 'bg-[#ECF4F1] text-[#0B4F3F]' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto p-4 border-t border-slate-200 hidden lg:block space-y-2">
          <p className="text-xs font-medium text-[#0F172A] truncate">{user.name}</p>
          <p className="text-[11px] text-slate-500">{user.role.replace('_', ' ')}</p>
          <button
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t.logout}
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 print:hidden">
          <h1 className="font-display text-base font-semibold text-[#0F172A] truncate">
            {navItems.find((n) => n.key === tab)?.label || t.overview}
          </h1>
          <div className="flex items-center gap-2 shrink-0">
            {dash?.school?.slug && hasModule('public_website') && (
              <button
                onClick={() => onOpenWebsite(dash.school!.slug)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B4F3F] border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {t.viewWebsite}
              </button>
            )}
            {user.role === 'SCHOOL_ADMIN' && (
              <label className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                {t.uploadLogo}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      const fd = new FormData();
                      fd.append('logo', file);
                      const res = await apiRequest<{ logoUrl: string }>('/api/school/logo', {
                        method: 'POST',
                        body: fd,
                        scope: 'school',
                        isFormData: true,
                      });
                      setDash((prev) =>
                        prev && prev.school
                          ? { ...prev, school: { ...prev.school, logoUrl: `${res.logoUrl}?t=${Date.now()}` } }
                          : prev
                      );
                      notify('ok', t.logoUpdated);
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Logo upload failed.');
                    }
                  }}
                />
              </label>
            )}
            <button
              onClick={() => setLang((l) => (l === 'en' ? 'ur' : 'en'))}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              {t.switchLang}
            </button>
            <button
              onClick={handleLogout}
              className="lg:hidden px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              {t.logout}
            </button>
          </div>
        </header>

        {dash?.school?.status === 'archived' && (
          <div className="mx-6 mt-4 p-3.5 text-xs text-slate-700 bg-slate-100 border border-slate-300 rounded-lg print:hidden">
            {t.archivedNotice}
          </div>
        )}

        {dash?.school?.status === 'suspended' && (
          <div className="mx-6 mt-4 p-3.5 text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg print:hidden">
            {isUr
              ? 'ادائیگی باقی ہونے کی وجہ سے یہ اسکول اکاؤنٹ فی الحال معطل ہے۔ تمام پرانا ڈیٹا محفوظ اور ریڈ اونلی موڈ میں ہے۔'
              : 'This school account is currently suspended due to unpaid subscription dues. All historical data is safely preserved in read-only mode until payment is verified.'}
          </div>
        )}

        {toast && (
          <div
            className={`mx-6 mt-4 px-4 py-2.5 text-xs font-medium rounded-lg border print:hidden ${
              toast.type === 'ok'
                ? 'bg-[#ECF4F1] text-[#0B4F3F] border-[#0B4F3F]/20'
                : 'bg-red-50 text-[#B91C1C] border-red-200'
            }`}
          >
            {toast.text}
          </div>
        )}

        <main className="p-6 max-w-[1200px] w-full mx-auto space-y-6 print:hidden">
          {/* DEDICATED PARENT / STUDENT PORTAL */}
          {tab === 'parent_portal' && (
            <div className="space-y-6">
              {!parentData || parentData.students.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  {isUr
                    ? 'آپ کے اکاؤنٹ سے ابھی تک کوئی طالب علم منسلک نہیں ہے۔ براہ کرم اسکول انتظامیہ سے رابطہ کریں۔'
                    : 'No student record is linked to this account yet. Please ask the School Admin to link your child’s record.'}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {parentData.students.map((st) => (
                      <div key={st.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                        <p className="text-xs font-mono text-slate-500 ltr-force">{st.rollNumber}</p>
                        <h2 className="font-display text-base font-bold text-[#0F172A]">{st.name}</h2>
                        <p className="text-xs text-slate-600">{st.fatherName} · {st.className} ({st.section})</p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold">{t.fees}</h3>
                      {parentData.challans.length === 0 ? (
                        <p className="text-xs text-slate-500">{isUr ? 'کوئی فیس چالان نہیں۔' : 'No fee challans issued yet.'}</p>
                      ) : (
                        <div className="divide-y divide-slate-100 text-xs">
                          {parentData.challans.slice(0, 6).map((c) => (
                            <div key={String(c.id)} className="py-2.5 flex items-center justify-between gap-2">
                              <div>
                                <p className="font-mono font-medium">{String(c.challanNumber)} · {String(c.month)}</p>
                                <p className="text-slate-500 capitalize">{String(c.status)}</p>
                              </div>
                              <div className="text-right">
                                <p className="font-mono tabular-nums ltr-force">
                                  {formatPkr(Number(c.paidAmount || 0))} / {formatPkr(Number(c.totalAmount || 0))}
                                </p>
                                <button
                                  onClick={() => downloadAuthorizedFile(`/api/school/fees/${c.id}/pdf`, `${c.challanNumber}.pdf`, 'school')}
                                  className="text-[#0B4F3F] font-semibold cursor-pointer"
                                >
                                  PDF
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold">{t.exams}</h3>
                      {parentData.results.length === 0 ? (
                        <p className="text-xs text-slate-500">{isUr ? 'کوئی شائع شدہ نتیجہ نہیں۔' : 'No published exam results yet.'}</p>
                      ) : (
                        <div className="divide-y divide-slate-100 text-xs">
                          {parentData.results.slice(0, 6).map((r) => (
                            <div key={String(r.id)} className="py-2.5 flex items-center justify-between gap-2">
                              <div>
                                <p className="font-semibold">{String(r.examTitle)}</p>
                                <p className="text-slate-500">{String(r.studentName)} · Grade {String(r.grade)}</p>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="font-mono tabular-nums ltr-force">{String(r.percentage)}%</span>
                                <button
                                  onClick={() => setPrintResult(r)}
                                  className="text-slate-600 hover:text-[#0F172A] cursor-pointer"
                                  title={isUr ? 'پرنٹ DMC' : 'Print Urdu-Friendly DMC'}
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => downloadAuthorizedFile(`/api/school/exams/results/${r.id}/dmc`, `DMC-${r.rollNumber}.pdf`, 'school')}
                                  className="text-[#0B4F3F] font-semibold cursor-pointer"
                                >
                                  DMC
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold">{t.homework}</h3>
                      {parentData.homework.length === 0 ? (
                        <p className="text-xs text-slate-500">{isUr ? 'کوئی ہوم ورک نہیں۔' : 'No homework assigned yet.'}</p>
                      ) : (
                        <div className="divide-y divide-slate-100 text-xs">
                          {parentData.homework.slice(0, 5).map((h) => (
                            <div key={String(h.id)} className="py-2">
                              <p className="font-semibold">{String(h.title)} ({String(h.subject)})</p>
                              <p className="text-slate-500">{String(h.description)} · Due {String(h.dueDate)}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold">{t.attendance}</h3>
                      <p className="text-xs text-slate-500">
                        {isUr ? 'کل ریکارڈز' : 'Total recorded days'}: {parentData.attendance.length} ·{' '}
                        {isUr ? 'حاضر' : 'Present'}: {parentData.attendance.filter((a) => a.status === 'present').length}
                      </p>
                      <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
                        {parentData.attendance.slice(0, 10).map((a) => (
                          <div key={String(a.id)} className="py-1.5 flex justify-between">
                            <span className="font-mono ltr-force">{String(a.date)}</span>
                            <span className="capitalize font-medium">{String(a.status)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* OVERVIEW */}
          {tab === 'overview' && (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                { label: t.totalStudents, value: dash?.stats.totalStudents ?? 0 },
                { label: t.totalStaff, value: dash?.stats.totalStaff ?? 0 },
                { label: t.presentToday, value: dash?.stats.todayPresent ?? 0 },
                { label: t.feesCollected, value: formatPkr(dash?.stats.feeCollectedPkr ?? 0) },
                { label: t.feesPending, value: formatPkr(dash?.stats.feePendingPkr ?? 0) },
                { label: t.pendingAdmissions, value: dash?.stats.pendingAdmissions ?? 0 },
              ].map((s) => (
                <div key={s.label} className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">{s.label}</p>
                  <p className="font-display text-2xl font-bold text-[#0F172A] mt-1 tabular-nums ltr-force">
                    {s.value}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* REPORTS & CSV EXPORT */}
          {tab === 'reports' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">{t.reports}</h2>
                <div className="flex flex-wrap gap-2">
                  {(['students', 'fees', 'payroll'] as const).map((kind) => (
                    <button
                      key={kind}
                      onClick={async () => {
                        try {
                          await downloadAuthorizedFile(
                            `/api/school/reports/export.csv?kind=${kind}`,
                            `edvance-${kind}-${new Date().toISOString().slice(0, 10)}.csv`,
                            'school'
                          );
                        } catch (err) {
                          notify('err', err instanceof Error ? err.message : 'Export failed.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0B4F3F] bg-white border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer capitalize"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t.exportCsv}: {kind}
                    </button>
                  ))}
                </div>
              </div>

              {reportData && (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      { label: isUr ? 'حاضری کی شرح' : 'Attendance Rate', value: `${reportData.attendanceRate}%` },
                      { label: isUr ? 'کل بل شدہ فیس' : 'Total Billed', value: formatPkr(reportData.totalBilledPkr) },
                      { label: isUr ? 'وصول شدہ فیس' : 'Total Collected', value: formatPkr(reportData.totalCollectedPkr) },
                      { label: isUr ? 'بقایا فیس' : 'Outstanding Dues', value: formatPkr(reportData.totalOutstandingPkr) },
                      { label: isUr ? 'کل تنخواہیں' : 'Total Payroll', value: formatPkr(reportData.totalPayrollPkr) },
                      { label: isUr ? 'اوسط امتحانی فیصد' : 'Avg. Exam Score', value: `${reportData.averageExamPercentage}%` },
                      { label: isUr ? 'کل طلبہ' : 'Enrolled Students', value: reportData.studentsCount },
                      { label: isUr ? 'حاضری ریکارڈز' : 'Attendance Entries', value: reportData.attendanceRecords },
                    ].map((card) => (
                      <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
                        <p className="text-xs text-slate-500">{card.label}</p>
                        <p className="font-display text-xl font-bold mt-1 tabular-nums ltr-force">{card.value}</p>
                      </div>
                    ))}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-5">
                    <h3 className="font-display text-sm font-semibold mb-3">
                      {isUr ? 'کلاس کے لحاظ سے طلبہ کی تعداد' : 'Class-Wise Enrollment Breakdown'}
                    </h3>
                    {reportData.classBreakdown.length === 0 ? (
                      <p className="text-xs text-slate-500">{isUr ? 'ابھی کوئی ڈیٹا نہیں۔' : 'No students enrolled yet.'}</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        {reportData.classBreakdown.map((c) => (
                          <div key={c.className} className="border border-slate-200 rounded-lg p-3 flex justify-between">
                            <span className="font-medium">{c.className}</span>
                            <span className="font-mono font-bold tabular-nums">{c.count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* STUDENTS */}
          {tab === 'students' && (
            <div className="space-y-6">
              {canManageAcademics && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/school/students', {
                        method: 'POST',
                        body: { ...stuForm, monthlyFeePkr: Number(stuForm.monthlyFeePkr) },
                        scope: 'school',
                      });
                      notify('ok', isUr ? 'طالب علم شامل کر دیا گیا۔' : 'Student added successfully.');
                      setStuForm({ ...stuForm, name: '', fatherName: '', rollNumber: '', dateOfBirth: '', bForm: '', parentMobile: '' });
                      loadTabData('students');
                      loadDashboard();
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Unable to add student.');
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3 items-end"
                >
                  <Field label={isUr ? 'طالب علم کا نام *' : 'Student Name *'} value={stuForm.name} onChange={(v) => setStuForm({ ...stuForm, name: v })} required />
                  <Field label={isUr ? 'والد کا نام *' : 'Father Name *'} value={stuForm.fatherName} onChange={(v) => setStuForm({ ...stuForm, fatherName: v })} required />
                  <Field label={isUr ? 'رول نمبر *' : 'Roll Number *'} value={stuForm.rollNumber} onChange={(v) => setStuForm({ ...stuForm, rollNumber: v })} required />
                  <SelectField
                    label={isUr ? 'کلاس *' : 'Class *'}
                    value={stuForm.classId}
                    onChange={(v) => {
                      const cfg = findClassCfg(v);
                      const secs = getSectionsForClass(v);
                      setStuForm({
                        ...stuForm,
                        classId: cfg?.id || v,
                        className: cfg?.name || '',
                        sectionId: secs[0]?.id || '',
                        section: secs[0]?.name || 'A',
                      });
                    }}
                    options={activeClassConfigs.map((c) => ({ value: c.id, label: c.name }))}
                    placeholder={isUr ? 'کلاس منتخب کریں' : 'Select class'}
                    required
                  />
                  <SelectField
                    label={isUr ? 'سیکشن *' : 'Section *'}
                    value={stuForm.section}
                    onChange={(v) => {
                      const sec = getSectionsForClass(stuForm.classId).find((s) => s.name === v);
                      setStuForm({ ...stuForm, section: v, sectionId: sec?.id || '' });
                    }}
                    options={getSectionsForClass(stuForm.classId).map((s) => ({ value: s.name, label: s.name }))}
                    placeholder={isUr ? 'سیکشن منتخب کریں' : 'Select section'}
                    required
                  />
                  <Field label={isUr ? 'تاریخ پیدائش' : 'Date of Birth'} type="date" value={stuForm.dateOfBirth} onChange={(v) => setStuForm({ ...stuForm, dateOfBirth: v })} />
                  <Field label={isUr ? 'ب فارم' : 'B-Form'} value={stuForm.bForm} onChange={(v) => setStuForm({ ...stuForm, bForm: v })} />
                  <Field label={isUr ? 'والدین کا موبائل *' : 'Parent Mobile *'} value={stuForm.parentMobile} onChange={(v) => setStuForm({ ...stuForm, parentMobile: v })} required />
                  <Field label={isUr ? 'ماہانہ فیس (PKR)' : 'Monthly Fee (PKR)'} type="number" value={stuForm.monthlyFeePkr} onChange={(v) => setStuForm({ ...stuForm, monthlyFeePkr: v })} />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'طالب علم شامل کریں' : 'Add Student'}
                  </button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">{t.students} ({stuPagination.total || students.length})</span>
                  <input
                    placeholder={t.search}
                    value={stuSearch}
                    onChange={(e) => {
                      setStuSearch(e.target.value);
                      setStuPage(1);
                    }}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'رول نمبر / طالب علم' : 'Roll / Student'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'کلاس' : 'Class'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'موبائل' : 'Parent Mobile'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'فیس' : 'Fee'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'عمل' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {students.length === 0 ? (
                      <tr><td colSpan={5} className="p-8 text-center text-slate-500">{isUr ? 'کوئی طالب علم درج نہیں۔' : 'No students enrolled yet.'}</td></tr>
                    ) : students.map((st) => {
                      const delKey = `stu:${st.id}`;
                      return (
                        <tr key={String(st.id)}>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[#0F172A]">{String(st.name)} <span className="text-slate-400 font-normal">S/D {String(st.fatherName)}</span></p>
                            <p className="font-mono text-slate-500 ltr-force">{String(st.rollNumber)}</p>
                          </td>
                          <td className="px-4 py-3">{String(st.className)} — {String(st.section)}</td>
                          <td className="px-4 py-3 font-mono ltr-force">{String(st.parentMobile)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums ltr-force">{formatPkr(Number(st.monthlyFeePkr || 0))}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-3">
                              <button
                                onClick={async () => {
                                  try {
                                    const qr = await apiRequest<{ dataUrl: string; studentName: string; rollNumber: string; qrToken: string }>(
                                      `/api/school/students/${st.id}/qr`, { scope: 'school' }
                                    );
                                    setQrModal(qr);
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'QR unavailable');
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-[#0B4F3F] font-semibold cursor-pointer"
                              >
                                <QrCode className="w-3.5 h-3.5" /> QR
                              </button>
                              {user.role === 'SCHOOL_ADMIN' && (
                                <>
                                  <button
                                    onClick={() => {
                                      const cfg = findClassCfg(String(st.classId || st.className || ''));
                                      setEditStudent({
                                        id: String(st.id),
                                        name: String(st.name || ''),
                                        fatherName: String(st.fatherName || ''),
                                        rollNumber: String(st.rollNumber || ''),
                                        classId: String(st.classId || cfg?.id || ''),
                                        className: String(st.className || cfg?.name || ''),
                                        sectionId: String(st.sectionId || ''),
                                        section: String(st.section || ''),
                                        parentMobile: String(st.parentMobile || ''),
                                        monthlyFeePkr: String(st.monthlyFeePkr || 0),
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 text-slate-600 hover:text-[#0F172A] cursor-pointer"
                                    title={t.edit}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => handleConfirmedDelete(delKey, async () => {
                                      await apiRequest(`/api/school/students/${st.id}`, { method: 'DELETE', scope: 'school' });
                                      notify('ok', 'Student removed.');
                                      loadTabData('students');
                                      loadDashboard();
                                    })}
                                    className={`inline-flex items-center gap-1 cursor-pointer font-semibold ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    {confirmDeleteKey === delKey ? (isUr ? 'پکا؟' : 'Confirm?') : ''}
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {stuPagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>{t.page} {stuPagination.page} {t.of} {stuPagination.totalPages} ({t.total}: {stuPagination.total})</span>
                    <div className="flex gap-2">
                      <button disabled={stuPage <= 1} onClick={() => setStuPage((p) => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.previous}</button>
                      <button disabled={stuPage >= stuPagination.totalPages} onClick={() => setStuPage((p) => p + 1)} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.next}</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STAFF & PORTAL ACCOUNTS */}
          {tab === 'staff' && (
            <div className="space-y-6">
              {user.role === 'SCHOOL_ADMIN' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const fd = new FormData();
                        Object.entries(staffForm).forEach(([k, v]) => fd.append(k, v));
                        if (staffPhoto) fd.append('photo', staffPhoto);
                        await apiRequest('/api/school/staff', { method: 'POST', body: fd, scope: 'school', isFormData: true });
                        notify('ok', 'Staff profile added.');
                        setStaffForm({ ...staffForm, name: '', qualification: '', subject: '', mobile: '' });
                        setStaffPhoto(null);
                        loadTabData('staff');
                        loadDashboard();
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Unable to add staff.');
                      }
                    }}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <h2 className="font-display text-sm font-semibold">
                      {isUr ? 'استاد / عملہ شامل کریں' : 'Add Teacher / Staff Profile'}
                    </h2>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={isUr ? 'نام *' : 'Name *'} value={staffForm.name} onChange={(v) => setStaffForm({ ...staffForm, name: v })} required />
                      <Field label={isUr ? 'عہدہ *' : 'Designation *'} value={staffForm.designation} onChange={(v) => setStaffForm({ ...staffForm, designation: v })} required />
                      <Field label={isUr ? 'تعلیمی قابلیت *' : 'Qualification *'} value={staffForm.qualification} onChange={(v) => setStaffForm({ ...staffForm, qualification: v })} required />
                      <Field label={isUr ? 'مضمون' : 'Subject'} value={staffForm.subject} onChange={(v) => setStaffForm({ ...staffForm, subject: v })} />
                      <Field label={isUr ? 'موبائل *' : 'Mobile *'} value={staffForm.mobile} onChange={(v) => setStaffForm({ ...staffForm, mobile: v })} required />
                      <Field label={isUr ? 'تنخواہ (PKR)' : 'Salary (PKR)'} type="number" value={staffForm.salaryPkr} onChange={(v) => setStaffForm({ ...staffForm, salaryPkr: v })} />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">
                        {isUr ? 'تصویر (ویب سائٹ کے لیے)' : 'Staff Photograph (Public Website)'}
                      </label>
                      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setStaffPhoto(e.target.files?.[0] || null)} className="text-xs" />
                    </div>
                    <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                      {t.save}
                    </button>
                  </form>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const assignedClasses = userForm.assignedClassesText
                          .split(',')
                          .map((c) => c.trim())
                          .filter(Boolean);
                        await apiRequest('/api/school/users', {
                          method: 'POST',
                          body: {
                            name: userForm.name,
                            username: userForm.username.trim() || undefined,
                            email: userForm.email,
                            password: userForm.password,
                            role: userForm.role,
                            assignedClasses,
                            linkedStudentIds: userForm.linkedStudentIds,
                          },
                          scope: 'school',
                        });
                        notify('ok', `Portal account created for ${userForm.role}.`);
                        setUserForm({
                          name: '', username: '', email: '', password: '', role: 'TEACHER',
                          assignedClassesText: '', linkedStudentIds: [],
                        });
                        loadTabData('staff');
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Unable to create login account.');
                      }
                    }}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <h2 className="font-display text-sm font-semibold">
                      {isUr ? 'پورٹل لاگ ان اکاؤنٹ بنائیں' : 'Create Portal Login Account'}
                    </h2>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={isUr ? 'مکمل نام *' : 'Full Name *'} value={userForm.name} onChange={(v) => setUserForm({ ...userForm, name: v })} required />
                      <div>
                        <label className="block text-xs text-slate-700 mb-1">{isUr ? 'کردار' : 'Role'}</label>
                        <select
                          value={userForm.role}
                          onChange={(e) => setUserForm({ ...userForm, role: e.target.value as typeof userForm.role, linkedStudentIds: [] })}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="TEACHER">Teacher</option>
                          <option value="ACCOUNTANT">Accountant</option>
                          <option value="PARENT">Parent</option>
                          <option value="STUDENT">Student</option>
                        </select>
                      </div>
                      <Field label={isUr ? 'یوزرنام (اختیاری)' : 'Username (optional)'} value={userForm.username} onChange={(v) => setUserForm({ ...userForm, username: v.toLowerCase().replace(/[^a-z0-9._-]/g, '') })} placeholder="e.g., ali.teacher" />
                      <Field label={isUr ? 'ای میل *' : 'Email *'} type="email" value={userForm.email} onChange={(v) => setUserForm({ ...userForm, email: v })} required />
                      <div className="col-span-2">
                        <Field label={isUr ? 'پاس ورڈ (کم از کم 8) *' : 'Password (min 8) *'} type="password" value={userForm.password} onChange={(v) => setUserForm({ ...userForm, password: v })} required />
                      </div>
                    </div>

                    {userForm.role === 'TEACHER' && (
                      <div>
                        <p className="text-xs font-medium text-slate-700 mb-1">
                          {isUr ? 'تفویض کردہ کلاسز منتخب کریں' : 'Assign Configured Classes'}
                        </p>
                        {activeClassConfigs.length > 0 ? (
                          <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg p-2 flex flex-wrap gap-2 text-xs">
                            {activeClassConfigs.map((c) => {
                              const current = userForm.assignedClassesText.split(',').map((x) => x.trim()).filter(Boolean);
                              const checked = current.includes(c.name);
                              return (
                                <label key={c.id} className="inline-flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded cursor-pointer hover:bg-slate-50">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const next = checked ? current.filter((x) => x !== c.name) : [...current, c.name];
                                      setUserForm({ ...userForm, assignedClassesText: next.join(', ') });
                                    }}
                                    className="accent-[#0B4F3F]"
                                  />
                                  <span>{c.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <Field
                            label={t.assignedClasses}
                            value={userForm.assignedClassesText}
                            onChange={(v) => setUserForm({ ...userForm, assignedClassesText: v })}
                          />
                        )}
                      </div>
                    )}

                    {(userForm.role === 'PARENT' || userForm.role === 'STUDENT') && (
                      <div>
                        <p className="text-xs font-medium text-slate-700 mb-1">
                          {isUr ? 'منسلک طلبہ منتخب کریں' : 'Link Student Record(s)'}
                        </p>
                        <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 text-xs">
                          {students.length === 0 ? (
                            <p className="text-slate-400">Add students first to link them.</p>
                          ) : students.map((st) => {
                            const sid = String(st.id);
                            const checked = userForm.linkedStudentIds.includes(sid);
                            return (
                              <label key={sid} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setUserForm((p) => ({
                                      ...p,
                                      linkedStudentIds: checked
                                        ? p.linkedStudentIds.filter((id) => id !== sid)
                                        : [...p.linkedStudentIds, sid],
                                    }))
                                  }
                                />
                                <span>{String(st.name)} ({String(st.rollNumber)} · {String(st.className)})</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                      {isUr ? 'اکاؤنٹ بنائیں' : 'Create Login Account'}
                    </button>

                    {portalUsers.length > 0 && (
                      <div className="pt-3 border-t border-slate-100 text-xs space-y-1.5 max-h-40 overflow-y-auto">
                        {portalUsers.map((u) => {
                          const delKey = `usr:${u.id}`;
                          const uRole = String(u.role) as 'TEACHER' | 'ACCOUNTANT' | 'PARENT' | 'STUDENT';
                          return (
                            <div key={String(u.id)} className="flex items-center justify-between gap-2">
                              <span className="truncate">
                                {String(u.name)} ({String(u.email)}) · <span className="font-mono text-slate-500">{String(u.role)}</span>
                                {u.active === false && <span className="text-[#B91C1C]"> · Disabled</span>}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                {u.role !== 'SCHOOL_ADMIN' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditUser({
                                        id: String(u.id),
                                        name: String(u.name || ''),
                                        username: String(u.username || ''),
                                        email: String(u.email || ''),
                                        role: uRole,
                                        active: u.active !== false,
                                        assignedClassesText: Array.isArray(u.assignedClasses) ? u.assignedClasses.join(', ') : '',
                                        linkedStudentIds: Array.isArray(u.linkedStudentIds) ? u.linkedStudentIds.map(String) : [],
                                        newPassword: '',
                                      })
                                    }
                                    className="text-[11px] font-semibold text-[#0B4F3F] hover:underline cursor-pointer"
                                  >
                                    {t.edit}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleConfirmedDelete(delKey, async () => {
                                    await apiRequest(`/api/school/users/${u.id}`, { method: 'DELETE', scope: 'school' });
                                    notify('ok', 'Portal account deleted.');
                                    loadTabData('staff');
                                  })}
                                  className={`text-[11px] font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                                >
                                  {confirmDeleteKey === delKey ? t.confirmAction + '?' : t.delete}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </form>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">{t.staff} ({staffPagination.total || staff.length})</span>
                  <input
                    placeholder={t.search}
                    value={staffSearch}
                    onChange={(e) => {
                      setStaffSearch(e.target.value);
                      setStaffPage(1);
                    }}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'رکن عملہ' : 'Staff Member'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'قابلیت / مضمون' : 'Qualification / Subject'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'موبائل' : 'Mobile'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'تنخواہ' : 'Salary'}</th>
                      {user.role === 'SCHOOL_ADMIN' && <th className="text-right px-4 py-3">{isUr ? 'عمل' : 'Actions'}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {staff.map((s) => {
                      const delKey = `stf:${s.id}`;
                      return (
                        <tr key={String(s.id)}>
                          <td className="px-4 py-3 flex items-center gap-2.5">
                            {s.photoUrl ? (
                              <img src={String(s.photoUrl)} alt="" referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover border border-slate-200" />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-[10px] font-bold">
                                {String(s.name).slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div>
                              <p className="font-semibold">{String(s.name)}</p>
                              <p className="text-slate-500">{String(s.designation)}</p>
                            </div>
                          </td>
                          <td className="px-4 py-3">{String(s.qualification)} {s.subject ? `· ${s.subject}` : ''}</td>
                          <td className="px-4 py-3 font-mono ltr-force">{String(s.mobile)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums ltr-force">{formatPkr(Number(s.salaryPkr || 0))}</td>
                          {user.role === 'SCHOOL_ADMIN' && (
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-3">
                                <button
                                  onClick={() => setEditStaff({
                                    id: String(s.id),
                                    name: String(s.name || ''),
                                    designation: String(s.designation || ''),
                                    qualification: String(s.qualification || ''),
                                    subject: String(s.subject || ''),
                                    mobile: String(s.mobile || ''),
                                    salaryPkr: String(s.salaryPkr || 0),
                                  })}
                                  className="text-slate-600 hover:text-[#0F172A] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleConfirmedDelete(delKey, async () => {
                                    await apiRequest(`/api/school/staff/${s.id}`, { method: 'DELETE', scope: 'school' });
                                    notify('ok', 'Staff member deleted.');
                                    loadTabData('staff');
                                    loadDashboard();
                                  })}
                                  className={`inline-flex items-center gap-1 cursor-pointer font-semibold ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  {confirmDeleteKey === delKey ? 'Confirm?' : ''}
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {staffPagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>{t.page} {staffPagination.page} {t.of} {staffPagination.totalPages} ({t.total}: {staffPagination.total})</span>
                    <div className="flex gap-2">
                      <button disabled={staffPage <= 1} onClick={() => setStaffPage((p) => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.previous}</button>
                      <button disabled={staffPage >= staffPagination.totalPages} onClick={() => setStaffPage((p) => p + 1)} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.next}</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ATTENDANCE (WITH LIVE CAMERA QR SCANNER) */}
          {tab === 'attendance' && (
            <div className="space-y-5">
              {canManageAcademics && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label={isUr ? 'تاریخ' : 'Date'} type="date" value={attDate} onChange={setAttDate} />
                    <div className="flex-1 min-w-[200px]">
                      <Field label={isUr ? 'QR ٹوکن یا رول نمبر' : 'QR Token or Roll Number Check-In'} value={qrInput} onChange={setQrInput} placeholder="EDVQR:... or Roll No" />
                    </div>
                    <button
                      onClick={() => markQrAttendance(qrInput)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer"
                    >
                      {isUr ? 'حاضر لگائیں (QR)' : 'Mark Present (QR)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => (scannerOpen ? stopCameraScanner() : startCameraScanner())}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0B4F3F] border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {scannerOpen ? (isUr ? 'کیمرہ بند کریں' : 'Stop Camera') : (isUr ? 'لائیو QR کیمرہ' : 'Live QR Camera')}
                    </button>
                  </div>

                  {scannerOpen && (
                    <div className="bg-slate-950 rounded-lg p-3 space-y-2 max-w-md">
                      <video ref={videoRef} playsInline muted className="w-full rounded bg-slate-900 max-h-60 object-cover" />
                      <canvas ref={canvasRef} className="hidden" />
                      <p className="text-[11px] text-slate-300">{scannerStatus}</p>
                    </div>
                  )}
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'طالب علم' : 'Student'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'کلاس' : 'Class'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'حاضری کی صورتحال' : 'Status'}</th>
                      {canManageAcademics && <th className="text-right px-4 py-3">{isUr ? 'دستی اندراج' : 'Manual Mark'}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {students.map((st) => {
                      const rec = attendance.find((a) => a.studentId === st.id);
                      return (
                        <tr key={String(st.id)}>
                          <td className="px-4 py-3 font-medium">{String(st.name)} <span className="font-mono text-slate-400 ltr-force">({String(st.rollNumber)})</span></td>
                          <td className="px-4 py-3">{String(st.className)}</td>
                          <td className="px-4 py-3 capitalize font-semibold">
                            {rec ? `${String(rec.status)} (${String(rec.method)})` : (isUr ? 'درج نہیں' : 'Not marked')}
                          </td>
                          {canManageAcademics && (
                            <td className="px-4 py-3 text-right space-x-2">
                              {(['present', 'absent', 'late'] as const).map((status) => (
                                <button
                                  key={status}
                                  onClick={async () => {
                                    try {
                                      await apiRequest('/api/school/attendance', {
                                        method: 'POST',
                                        body: { studentId: st.id, date: attDate, status, method: 'manual' },
                                        scope: 'school',
                                      });
                                      loadTabData('attendance');
                                      loadDashboard();
                                    } catch (err) {
                                      notify('err', err instanceof Error ? err.message : 'Unable to save attendance.');
                                    }
                                  }}
                                  className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 capitalize cursor-pointer"
                                >
                                  {status}
                                </button>
                              ))}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* FEES & CHALLANS (WITH PARTIAL PAYMENT & DELETE) */}
          {tab === 'fees' && (
            <div className="space-y-5">
              {canManageFees && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/school/fees', {
                        method: 'POST',
                        body: {
                          ...feeForm,
                          tuitionFee: Number(feeForm.tuitionFee),
                          otherCharges: Number(feeForm.otherCharges),
                          discount: Number(feeForm.discount),
                        },
                        scope: 'school',
                      });
                      notify('ok', isUr ? 'فیس چالان جاری کر دیا گیا۔' : 'Fee challan issued.');
                      loadTabData('fees');
                      loadDashboard();
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Unable to issue challan.');
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 lg:grid-cols-6 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs text-slate-700 mb-1">{isUr ? 'طالب علم' : 'Student'}</label>
                    <select required value={feeForm.studentId} onChange={(e) => setFeeForm({ ...feeForm, studentId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="">Select</option>
                      {students.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)} ({String(s.rollNumber)})</option>)}
                    </select>
                  </div>
                  <Field label={isUr ? 'مہینہ' : 'Month'} type="month" value={feeForm.month} onChange={(v) => setFeeForm({ ...feeForm, month: v })} />
                  <Field label={isUr ? 'ٹیوشن فیس' : 'Tuition (PKR)'} type="number" value={feeForm.tuitionFee} onChange={(v) => setFeeForm({ ...feeForm, tuitionFee: v })} />
                  <Field label={isUr ? 'رعایت' : 'Discount'} type="number" value={feeForm.discount} onChange={(v) => setFeeForm({ ...feeForm, discount: v })} />
                  <Field label={isUr ? 'آخری تاریخ' : 'Due Date'} type="date" value={feeForm.dueDate} onChange={(v) => setFeeForm({ ...feeForm, dueDate: v })} />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'چالان جاری کریں' : 'Issue Challan'}
                  </button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">{t.fees} ({feePagination.total || challans.length})</span>
                  <input
                    placeholder={t.search}
                    value={feeSearch}
                    onChange={(e) => {
                      setFeeSearch(e.target.value);
                      setFeePage(1);
                    }}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'چالان / طالب علم' : 'Challan / Student'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'مہینہ' : 'Month'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'کل / ادا شدہ' : 'Total / Paid'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'حالت' : 'Status'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'عمل' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {challans.map((c) => {
                      const remaining = Math.max(0, Number(c.totalAmount || 0) - Number(c.paidAmount || 0));
                      const delKey = `fee:${c.id}`;
                      return (
                        <tr key={String(c.id)}>
                          <td className="px-4 py-3">
                            <p className="font-mono font-medium ltr-force">{String(c.challanNumber)}</p>
                            <p className="text-slate-500">{String(c.studentName)} ({String(c.rollNumber)})</p>
                          </td>
                          <td className="px-4 py-3">{String(c.month)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums ltr-force">
                            {formatPkr(Number(c.totalAmount))} / {formatPkr(Number(c.paidAmount))}
                          </td>
                          <td className="px-4 py-3 capitalize font-semibold">{String(c.status)}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-3">
                              {c.status !== 'paid' && canManageFees && (
                                <button
                                  onClick={() =>
                                    setPartialPay({
                                      id: String(c.id),
                                      challanNumber: String(c.challanNumber),
                                      remaining,
                                      amount: String(remaining),
                                      method: 'Cash / Counter',
                                      referenceNo: '',
                                      notes: '',
                                      paymentHistory: Array.isArray(c.paymentHistory)
                                        ? (c.paymentHistory as Array<{
                                            id?: string;
                                            amount: number;
                                            method?: string;
                                            referenceNo?: string;
                                            notes?: string;
                                            recordedBy?: string;
                                            paidAt?: string;
                                          }>)
                                        : [],
                                    })
                                  }
                                  className="text-[#0B4F3F] font-semibold cursor-pointer"
                                >
                                  {t.recordPayment}
                                </button>
                              )}
                              <button
                                onClick={() => downloadAuthorizedFile(`/api/school/fees/${c.id}/pdf`, `${c.challanNumber}.pdf`, 'school')}
                                className="inline-flex items-center gap-1 text-slate-700 font-medium cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" /> PDF
                              </button>
                              {user.role === 'SCHOOL_ADMIN' && (
                                <button
                                  onClick={() => handleConfirmedDelete(delKey, async () => {
                                    await apiRequest(`/api/school/fees/${c.id}`, { method: 'DELETE', scope: 'school' });
                                    notify('ok', 'Challan deleted.');
                                    loadTabData('fees');
                                    loadDashboard();
                                  })}
                                  className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                                >
                                  {confirmDeleteKey === delKey ? t.confirmAction + '?' : <Trash2 className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {feePagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>{t.page} {feePagination.page} {t.of} {feePagination.totalPages} ({t.total}: {feePagination.total})</span>
                    <div className="flex gap-2">
                      <button disabled={feePage <= 1} onClick={() => setFeePage((p) => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.previous}</button>
                      <button disabled={feePage >= feePagination.totalPages} onClick={() => setFeePage((p) => p + 1)} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.next}</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PAYROLL */}
          {tab === 'payroll' && (
            <div className="space-y-5">
              {canManageFees && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/school/payroll', {
                        method: 'POST',
                        body: {
                          ...payForm,
                          baseSalary: Number(payForm.baseSalary),
                          allowance: Number(payForm.allowance),
                          deduction: Number(payForm.deduction),
                        },
                        scope: 'school',
                      });
                      notify('ok', isUr ? 'تنخواہ کا ریکارڈ محفوظ ہو گیا۔' : 'Salary slip recorded.');
                      loadTabData('payroll');
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Unable to record salary.');
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 lg:grid-cols-6 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs text-slate-700 mb-1">{isUr ? 'عملہ' : 'Staff'}</label>
                    <select required value={payForm.staffId} onChange={(e) => setPayForm({ ...payForm, staffId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="">Select</option>
                      {staff.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
                    </select>
                  </div>
                  <Field label={isUr ? 'مہینہ' : 'Month'} type="month" value={payForm.month} onChange={(v) => setPayForm({ ...payForm, month: v })} />
                  <Field label={isUr ? 'بنیادی تنخواہ' : 'Base Salary'} type="number" value={payForm.baseSalary} onChange={(v) => setPayForm({ ...payForm, baseSalary: v })} />
                  <Field label={isUr ? 'الاؤنس' : 'Allowance'} type="number" value={payForm.allowance} onChange={(v) => setPayForm({ ...payForm, allowance: v })} />
                  <Field label={isUr ? 'کٹوتی' : 'Deduction'} type="number" value={payForm.deduction} onChange={(v) => setPayForm({ ...payForm, deduction: v })} />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'محفوظ کریں' : 'Record Salary'}
                  </button>
                </form>
              )}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">{t.payroll} ({payPagination.total || payroll.length})</span>
                  <input
                    placeholder={t.search}
                    value={paySearch}
                    onChange={(e) => {
                      setPaySearch(e.target.value);
                      setPayPage(1);
                    }}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'عملہ' : 'Staff'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'مہینہ' : 'Month'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'خالص تنخواہ' : 'Net Salary'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'حالت' : 'Status'}</th>
                      {canManageFees && <th className="text-right px-4 py-3">{isUr ? 'عمل' : 'Actions'}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payroll.map((p) => {
                      const delKey = `pay:${p.id}`;
                      return (
                        <tr key={String(p.id)}>
                          <td className="px-4 py-3 font-medium">{String(p.staffName)} ({String(p.designation)})</td>
                          <td className="px-4 py-3">{String(p.month)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold ltr-force">{formatPkr(Number(p.netSalary))}</td>
                          <td className="px-4 py-3 capitalize">{String(p.status)}</td>
                          {canManageFees && (
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-3">
                                <button
                                  onClick={() =>
                                    setEditPayroll({
                                      id: String(p.id),
                                      staffName: String(p.staffName || ''),
                                      month: String(p.month || ''),
                                      baseSalary: String(p.baseSalary || 0),
                                      allowance: String(p.allowance || 0),
                                      deduction: String(p.deduction || 0),
                                      status: String(p.status || 'paid'),
                                    })
                                  }
                                  className="text-slate-600 hover:text-[#0F172A] cursor-pointer"
                                  title={t.edit}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {user.role === 'SCHOOL_ADMIN' && (
                                  <button
                                    onClick={() => handleConfirmedDelete(delKey, async () => {
                                      await apiRequest(`/api/school/payroll/${p.id}`, { method: 'DELETE', scope: 'school' });
                                      notify('ok', 'Payroll record deleted.');
                                      loadTabData('payroll');
                                    })}
                                    className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                                  >
                                    {confirmDeleteKey === delKey ? t.confirmAction + '?' : <Trash2 className="w-3.5 h-3.5 inline" />}
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {payPagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>{t.page} {payPagination.page} {t.of} {payPagination.totalPages} ({t.total}: {payPagination.total})</span>
                    <div className="flex gap-2">
                      <button disabled={payPage <= 1} onClick={() => setPayPage((p) => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.previous}</button>
                      <button disabled={payPage >= payPagination.totalPages} onClick={() => setPayPage((p) => p + 1)} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.next}</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* EXAMS & MULTI-SUBJECT DMC */}
          {tab === 'exams' && (
            <div className="space-y-5">
              {canManageAcademics && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest('/api/school/exams', { method: 'POST', body: examForm, scope: 'school' });
                        notify('ok', 'Exam created.');
                        setExamForm({ ...examForm, title: '' });
                        loadTabData('exams');
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Unable to create exam.');
                      }
                    }}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <h2 className="font-display text-sm font-semibold">{isUr ? 'نیا امتحان بنائیں' : 'Create Examination'}</h2>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={isUr ? 'امتحان کا نام *' : 'Exam Title *'} value={examForm.title} onChange={(v) => setExamForm({ ...examForm, title: v })} placeholder="Annual Exam 2026" required />
                      <SelectField
                        label={isUr ? 'کلاس *' : 'Class *'}
                        value={examForm.classId}
                        onChange={(v) => {
                          const cfg = findClassCfg(v);
                          setExamForm({ ...examForm, classId: cfg?.id || v, className: cfg?.name || '' });
                        }}
                        options={activeClassConfigs.map((c) => ({ value: c.id, label: c.name }))}
                        placeholder={isUr ? 'کلاس منتخب کریں' : 'Select class'}
                        required
                      />
                      <Field label={isUr ? 'سیشن *' : 'Session *'} value={examForm.session} onChange={(v) => setExamForm({ ...examForm, session: v })} required />
                      <Field label={isUr ? 'تاریخ *' : 'Date *'} type="date" value={examForm.date} onChange={(v) => setExamForm({ ...examForm, date: v })} required />
                    </div>
                    <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                      {isUr ? 'امتحان محفوظ کریں' : 'Create Exam'}
                    </button>
                  </form>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const validSubjects = subjectRows
                        .filter((r) => r.name.trim())
                        .map((r) => ({ name: r.name.trim(), obtained: Number(r.obtained), total: Number(r.total) }));
                      if (validSubjects.length === 0) {
                        notify('err', 'Add at least one subject mark row.');
                        return;
                      }
                      try {
                        await apiRequest('/api/school/exams/results', {
                          method: 'POST',
                          body: {
                            examId: resForm.examId,
                            studentId: resForm.studentId,
                            subjects: validSubjects,
                            remarks: resForm.remarks,
                            published: true,
                          },
                          scope: 'school',
                        });
                        notify('ok', 'Multi-subject result published and ready for DMC.');
                        setResForm({ ...resForm, remarks: '' });
                        loadTabData('exams');
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Unable to save exam result.');
                      }
                    }}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <h2 className="font-display text-sm font-semibold">
                      {isUr ? 'نتیجہ درج کریں اور DMC شائع کریں' : 'Enter Multi-Subject Result & Publish DMC'}
                    </h2>
                    <div className="grid grid-cols-2 gap-3">
                      <select required value={resForm.examId} onChange={(e) => setResForm({ ...resForm, examId: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                        <option value="">{isUr ? 'امتحان منتخب کریں' : 'Select Exam'}</option>
                        {exams.map((ex) => <option key={String(ex.id)} value={String(ex.id)}>{String(ex.title)}</option>)}
                      </select>
                      <select required value={resForm.studentId} onChange={(e) => setResForm({ ...resForm, studentId: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                        <option value="">{isUr ? 'طالب علم منتخب کریں' : 'Select Student'}</option>
                        {students.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)} ({String(s.rollNumber)})</option>)}
                      </select>
                    </div>

                    <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                      {subjectRows.map((row, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                          <input
                            required
                            placeholder="Subject"
                            value={row.name}
                            onChange={(e) =>
                              setSubjectRows((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                            }
                            className="col-span-6 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                          <input
                            required
                            type="number"
                            placeholder="Obt"
                            value={row.obtained}
                            onChange={(e) =>
                              setSubjectRows((prev) => prev.map((r, i) => (i === idx ? { ...r, obtained: e.target.value } : r)))
                            }
                            className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                          <input
                            required
                            type="number"
                            placeholder="Tot"
                            value={row.total}
                            onChange={(e) =>
                              setSubjectRows((prev) => prev.map((r, i) => (i === idx ? { ...r, total: e.target.value } : r)))
                            }
                            className="col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                          {subjectRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setSubjectRows((prev) => prev.filter((_, i) => i !== idx))}
                              className="col-span-1 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSubjectRows((prev) => [...prev, { name: '', obtained: '0', total: '100' }])}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0B4F3F] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> {isUr ? 'مزید مضمون شامل کریں' : 'Add Subject Row'}
                      </button>
                      <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                        {isUr ? 'نتیجہ شائع کریں' : 'Save & Publish Result'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {exams.length > 0 && canManageAcademics && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-2 text-xs">
                  {exams.map((ex) => (
                    <button
                      key={String(ex.id)}
                      onClick={() => {
                        const cfg = findClassCfg(String(ex.classId || ex.className || ''));
                        setEditExam({
                          id: String(ex.id),
                          title: String(ex.title || ''),
                          classId: String(ex.classId || cfg?.id || ''),
                          className: String(ex.className || cfg?.name || ''),
                          session: String(ex.session || ''),
                          date: String(ex.date || ''),
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3 text-slate-500" />
                      {String(ex.title)} ({String(ex.className)})
                    </button>
                  ))}
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">{t.exams} ({resultsPagination.total || results.length})</span>
                  <input
                    placeholder={t.search}
                    value={examSearch}
                    onChange={(e) => {
                      setExamSearch(e.target.value);
                      setExamPage(1);
                    }}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'طالب علم' : 'Student'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'امتحان' : 'Exam'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'نمبر' : 'Marks'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'گریڈ' : 'Grade'}</th>
                      <th className="text-right px-4 py-3">DMC</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {results.map((r) => {
                      const delKey = `res:${r.id}`;
                      return (
                        <tr key={String(r.id)}>
                          <td className="px-4 py-3 font-medium">{String(r.studentName)} ({String(r.rollNumber)})</td>
                          <td className="px-4 py-3">{String(r.examTitle)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums ltr-force">
                            {String(r.obtainedMarks)} / {String(r.totalMarks)} ({String(r.percentage)}%)
                          </td>
                          <td className="px-4 py-3 font-bold text-[#0B4F3F]">{String(r.grade)}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-3">
                              {canManageAcademics && (
                                <button
                                  onClick={() =>
                                    setEditResult({
                                      id: String(r.id),
                                      studentName: String(r.studentName || ''),
                                      examTitle: String(r.examTitle || ''),
                                      remarks: String(r.remarks || ''),
                                      published: r.published !== false,
                                      subjects: Array.isArray(r.subjects)
                                        ? (r.subjects as Array<{ name: string; obtained: number; total: number }>).map((s) => ({
                                            name: s.name,
                                            obtained: String(s.obtained),
                                            total: String(s.total),
                                          }))
                                        : [],
                                    })
                                  }
                                  className="text-slate-600 hover:text-[#0F172A] cursor-pointer"
                                  title={t.edit}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                onClick={() => setPrintResult(r)}
                                className="inline-flex items-center gap-1 text-slate-600 hover:text-[#0F172A] cursor-pointer"
                                title={isUr ? 'پرنٹ DMC (اردو سپورٹ)' : 'Print Urdu-Friendly DMC'}
                              >
                                <Printer className="w-3.5 h-3.5" /> {isUr ? 'پرنٹ' : 'Print'}
                              </button>
                              <button
                                onClick={() => downloadAuthorizedFile(`/api/school/exams/results/${r.id}/dmc`, `DMC-${r.rollNumber}.pdf`, 'school')}
                                className="inline-flex items-center gap-1 text-[#0B4F3F] font-semibold cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" /> PDF
                              </button>
                              {user.role === 'SCHOOL_ADMIN' && (
                                <button
                                  onClick={() => handleConfirmedDelete(delKey, async () => {
                                    await apiRequest(`/api/school/exams/results/${r.id}`, { method: 'DELETE', scope: 'school' });
                                    notify('ok', 'Exam result deleted.');
                                    loadTabData('exams');
                                  })}
                                  className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                                >
                                  {confirmDeleteKey === delKey ? t.confirmAction + '?' : <Trash2 className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {resultsPagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>{t.page} {resultsPagination.page} {t.of} {resultsPagination.totalPages} ({t.total}: {resultsPagination.total})</span>
                    <div className="flex gap-2">
                      <button disabled={examPage <= 1} onClick={() => setExamPage((p) => Math.max(1, p - 1))} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.previous}</button>
                      <button disabled={examPage >= resultsPagination.totalPages} onClick={() => setExamPage((p) => p + 1)} className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer">{t.next}</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* CERTIFICATES */}
          {tab === 'certificates' && (
            <div className="space-y-5">
              {user.role === 'SCHOOL_ADMIN' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/school/certificates', { method: 'POST', body: certForm, scope: 'school' });
                      notify('ok', 'Certificate issued.');
                      setCertForm({ ...certForm, notes: '' });
                      loadTabData('certificates');
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Unable to issue certificate.');
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs text-slate-700 mb-1">{isUr ? 'طالب علم' : 'Student'}</label>
                    <select required value={certForm.studentId} onChange={(e) => setCertForm({ ...certForm, studentId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="">Select</option>
                      {students.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-700 mb-1">{isUr ? 'دستاویز کی قسم' : 'Document Type'}</label>
                    <select value={certForm.type} onChange={(e) => setCertForm({ ...certForm, type: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="admission_slip">Admission Slip</option>
                      <option value="bonafide">Bonafide Certificate</option>
                      <option value="character_certificate">Character Certificate</option>
                      <option value="school_leaving">School Leaving Certificate</option>
                    </select>
                  </div>
                  <Field label={isUr ? 'نوٹس' : 'Notes'} value={certForm.notes} onChange={(v) => setCertForm({ ...certForm, notes: v })} />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'جاری کریں' : 'Issue Document'}
                  </button>
                </form>
              )}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {certificates.map((c) => (
                  <div key={String(c.id)} className="px-5 py-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-semibold">{String(c.studentName)} — {String(c.type).replace(/_/g, ' ')}</p>
                      <p className="font-mono text-slate-500 ltr-force">{String(c.certificateNumber)}</p>
                    </div>
                    <button onClick={() => downloadAuthorizedFile(`/api/school/certificates/${c.id}/pdf`, `${c.certificateNumber}.pdf`, 'school')} className="inline-flex items-center gap-1 text-[#0B4F3F] font-semibold cursor-pointer">
                      <Download className="w-3.5 h-3.5" /> PDF
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* HOMEWORK */}
          {tab === 'homework' && (
            <div className="space-y-5">
              {canManageAcademics && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/school/homework', { method: 'POST', body: hwForm, scope: 'school' });
                      notify('ok', 'Homework assigned.');
                      setHwForm({ ...hwForm, title: '', description: '', subject: '' });
                      loadTabData('homework');
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Unable to assign homework.');
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <SelectField
                      label={isUr ? 'کلاس *' : 'Class *'}
                      value={hwForm.classId}
                      onChange={(v) => {
                        const cfg = findClassCfg(v);
                        const secs = getSectionsForClass(v);
                        setHwForm({
                          ...hwForm,
                          classId: cfg?.id || v,
                          className: cfg?.name || '',
                          sectionId: secs[0]?.id || '',
                          section: secs[0]?.name || 'A',
                        });
                      }}
                      options={activeClassConfigs.map((c) => ({ value: c.id, label: c.name }))}
                      placeholder={isUr ? 'کلاس منتخب کریں' : 'Select class'}
                      required
                    />
                    <SelectField
                      label={isUr ? 'سیکشن *' : 'Section *'}
                      value={hwForm.section}
                      onChange={(v) => {
                        const sec = getSectionsForClass(hwForm.classId).find((s) => s.name === v);
                        setHwForm({ ...hwForm, section: v, sectionId: sec?.id || '' });
                      }}
                      options={getSectionsForClass(hwForm.classId).map((s) => ({ value: s.name, label: s.name }))}
                      placeholder={isUr ? 'سیکشن منتخب کریں' : 'Select section'}
                      required
                    />
                    <Field label={isUr ? 'مضمون *' : 'Subject *'} value={hwForm.subject} onChange={(v) => setHwForm({ ...hwForm, subject: v })} required />
                    <Field label={isUr ? 'عنوان *' : 'Title *'} value={hwForm.title} onChange={(v) => setHwForm({ ...hwForm, title: v })} required />
                    <Field label={isUr ? 'آخری تاریخ *' : 'Due Date *'} type="date" value={hwForm.dueDate} onChange={(v) => setHwForm({ ...hwForm, dueDate: v })} required />
                  </div>
                  <Field label={isUr ? 'ہدایات *' : 'Instructions *'} value={hwForm.description} onChange={(v) => setHwForm({ ...hwForm, description: v })} required />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'ہوم ورک تفویض کریں' : 'Assign Homework'}
                  </button>
                </form>
              )}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {homework.map((h) => {
                  const delKey = `hw:${h.id}`;
                  return (
                    <div key={String(h.id)} className="p-4 text-xs flex items-start justify-between gap-4">
                      <div>
                        <p className="font-semibold text-[#0F172A]">{String(h.title)} · {String(h.className)} · {String(h.subject)}</p>
                        <p className="text-slate-600 mt-1">{String(h.description)}</p>
                        <p className="text-slate-400 mt-1">Due {String(h.dueDate)} · {String(h.assignedBy)}</p>
                      </div>
                      {canManageAcademics && (
                        <div className="inline-flex items-center gap-3 shrink-0">
                          <button
                            onClick={() => {
                              const cfg = findClassCfg(String(h.classId || h.className || ''));
                              setEditHomework({
                                id: String(h.id),
                                classId: String(h.classId || cfg?.id || ''),
                                className: String(h.className || cfg?.name || ''),
                                sectionId: String(h.sectionId || ''),
                                section: String(h.section || 'A'),
                                subject: String(h.subject || ''),
                                title: String(h.title || ''),
                                description: String(h.description || ''),
                                dueDate: String(h.dueDate || ''),
                              });
                            }}
                            className="text-slate-600 hover:text-[#0F172A] cursor-pointer"
                            title={t.edit}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleConfirmedDelete(delKey, async () => {
                              await apiRequest(`/api/school/homework/${h.id}`, { method: 'DELETE', scope: 'school' });
                              notify('ok', 'Homework deleted.');
                              loadTabData('homework');
                            })}
                            className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                          >
                            {confirmDeleteKey === delKey ? t.confirmAction + '?' : <Trash2 className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TIMETABLE */}
          {tab === 'timetable' && (
            <div className="space-y-5">
              {user.role === 'SCHOOL_ADMIN' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiRequest('/api/school/timetable', { method: 'POST', body: ttForm, scope: 'school' });
                      notify('ok', 'Period added.');
                      setTtForm({ ...ttForm, subject: '', teacherName: '' });
                      loadTabData('timetable');
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Unable to add period.');
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 lg:grid-cols-6 gap-3 items-end"
                >
                  <SelectField
                    label={isUr ? 'کلاس *' : 'Class *'}
                    value={ttForm.classId}
                    onChange={(v) => {
                      const cfg = findClassCfg(v);
                      setTtForm({ ...ttForm, classId: cfg?.id || v, className: cfg?.name || '' });
                    }}
                    options={activeClassConfigs.map((c) => ({ value: c.id, label: c.name }))}
                    placeholder={isUr ? 'کلاس منتخب کریں' : 'Select class'}
                    required
                  />
                  <Field label={isUr ? 'دن *' : 'Day *'} value={ttForm.day} onChange={(v) => setTtForm({ ...ttForm, day: v })} required />
                  <Field label={isUr ? 'وقت *' : 'Time *'} value={ttForm.periodTime} onChange={(v) => setTtForm({ ...ttForm, periodTime: v })} required />
                  <Field label={isUr ? 'مضمون *' : 'Subject *'} value={ttForm.subject} onChange={(v) => setTtForm({ ...ttForm, subject: v })} required />
                  <Field label={isUr ? 'استاد *' : 'Teacher *'} value={ttForm.teacherName} onChange={(v) => setTtForm({ ...ttForm, teacherName: v })} required />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'شامل کریں' : 'Add Slot'}
                  </button>
                </form>
              )}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {timetable.map((slot) => {
                  const delKey = `tt:${slot.id}`;
                  return (
                    <div key={String(slot.id)} className="px-5 py-3 text-xs flex items-center justify-between gap-4">
                      <span className="font-medium">{String(slot.className)} · {String(slot.day)} · {String(slot.periodTime)}</span>
                      <div className="flex items-center gap-3">
                        <span className="text-slate-600">{String(slot.subject)} — {String(slot.teacherName)}</span>
                        {user.role === 'SCHOOL_ADMIN' && (
                          <div className="inline-flex items-center gap-3">
                            <button
                              onClick={() => {
                                const cfg = findClassCfg(String(slot.classId || slot.className || ''));
                                setEditTimetable({
                                  id: String(slot.id),
                                  classId: String(slot.classId || cfg?.id || ''),
                                  className: String(slot.className || cfg?.name || ''),
                                  day: String(slot.day || ''),
                                  periodTime: String(slot.periodTime || ''),
                                  subject: String(slot.subject || ''),
                                  teacherName: String(slot.teacherName || ''),
                                });
                              }}
                              className="text-slate-600 hover:text-[#0F172A] cursor-pointer"
                              title={t.edit}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleConfirmedDelete(delKey, async () => {
                                await apiRequest(`/api/school/timetable/${slot.id}`, { method: 'DELETE', scope: 'school' });
                                notify('ok', 'Timetable slot removed.');
                                loadTabData('timetable');
                              })}
                              className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                            >
                              {confirmDeleteKey === delKey ? t.confirmAction + '?' : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ONLINE ADMISSIONS (WITH ONE-CLICK ENROLL) */}
          {tab === 'admissions' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-3">{isUr ? 'درخواست گزار' : 'Applicant'}</th>
                    <th className="text-left px-4 py-3">{isUr ? 'کلاس' : 'Class'}</th>
                    <th className="text-left px-4 py-3">{isUr ? 'موبائل' : 'Mobile'}</th>
                    <th className="text-left px-4 py-3">{isUr ? 'حالت' : 'Status'}</th>
                    <th className="text-right px-4 py-3">{isUr ? 'عمل' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {admissions.length === 0 ? (
                    <tr><td colSpan={5} className="p-8 text-center text-slate-500">{isUr ? 'کوئی آن لائن داخلہ درخواست نہیں ہے۔' : 'No online admission applications yet.'}</td></tr>
                  ) : admissions.map((a) => (
                    <tr key={String(a.id)}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{String(a.studentName)}</p>
                        <p className="font-mono text-slate-500 ltr-force">{String(a.referenceNumber)}</p>
                      </td>
                      <td className="px-4 py-3">{String(a.applyingForClass)}</td>
                      <td className="px-4 py-3 font-mono ltr-force">{String(a.parentMobile)}</td>
                      <td className="px-4 py-3 capitalize font-semibold">{String(a.status)}</td>
                      <td className="px-4 py-3 text-right">
                        {user.role === 'SCHOOL_ADMIN' && (
                          <div className="inline-flex items-center gap-3">
                            {(a.status === 'pending' || a.status === 'approved') && (
                              <button
                                onClick={() => {
                                  const cfg = findClassCfg(String(a.classId || a.applyingForClass || ''));
                                  const secs = cfg ? getSectionsForClass(cfg.id) : [];
                                  const matchedSec = secs.find((s) => s.id === String(a.sectionId || '') || s.name.toLowerCase() === String(a.section || '').toLowerCase()) || secs[0];
                                  setEnrollModal({
                                    id: String(a.id),
                                    studentName: String(a.studentName),
                                    classId: String(a.classId || cfg?.id || ''),
                                    applyingForClass: String(cfg?.name || a.applyingForClass || ''),
                                    rollNumber: '',
                                    sectionId: matchedSec?.id || String(a.sectionId || ''),
                                    section: matchedSec?.name || String(a.section || 'A'),
                                    monthlyFeePkr: '2500',
                                  });
                                }}
                                className="text-[#0B4F3F] font-semibold cursor-pointer"
                              >
                                {isUr ? 'طالب علم بنائیں' : 'Enroll Student'}
                              </button>
                            )}
                            {a.status === 'pending' && (
                              <>
                                <button
                                  onClick={async () => {
                                    try {
                                      await apiRequest(`/api/school/admissions/${a.id}`, { method: 'PATCH', body: { status: 'approved' }, scope: 'school' });
                                      notify('ok', 'Application approved.');
                                      loadTabData('admissions');
                                      loadDashboard();
                                    } catch (err) {
                                      notify('err', err instanceof Error ? err.message : 'Update failed.');
                                    }
                                  }}
                                  className="text-slate-700 font-medium cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={async () => {
                                    try {
                                      await apiRequest(`/api/school/admissions/${a.id}`, { method: 'PATCH', body: { status: 'rejected' }, scope: 'school' });
                                      notify('ok', 'Application rejected.');
                                      loadTabData('admissions');
                                      loadDashboard();
                                    } catch (err) {
                                      notify('err', err instanceof Error ? err.message : 'Update failed.');
                                    }
                                  }}
                                  className="text-[#B91C1C] font-semibold cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* PUBLIC WEBSITE EDITOR (HERO, GALLERY, URDU COPY) */}
          {tab === 'website' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/school/website', {
                      method: 'PUT',
                      body: {
                        tagline: siteCfg.tagline,
                        taglineUr: siteCfg.taglineUr,
                        aboutText: siteCfg.aboutText,
                        aboutTextUr: siteCfg.aboutTextUr,
                        primaryColor: siteCfg.primaryColor,
                        heroImageUrl: siteCfg.heroImageUrl,
                        contactHours: siteCfg.contactHours,
                        programs: siteCfg.programsText.split('\n').map((s) => s.trim()).filter(Boolean),
                        activities: siteCfg.activitiesText.split('\n').map((s) => s.trim()).filter(Boolean),
                        showToppers: siteCfg.showToppers,
                        showStaff: siteCfg.showStaff,
                      },
                      scope: 'school',
                    });
                    notify('ok', isUr ? 'ویب سائٹ اپڈیٹ ہو گئی۔' : 'Public website updated.');
                  } catch (err) {
                    notify('err', err instanceof Error ? err.message : 'Unable to save website settings.');
                  }
                }}
                className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-base font-semibold">
                  {isUr ? 'اسکول ویب سائٹ کی ترتیبات' : 'Customize Your School Public Website'}
                </h2>
                <Field label="Tagline (English)" value={siteCfg.tagline} onChange={(v) => setSiteCfg({ ...siteCfg, tagline: v })} />
                <Field label="ٹیگ لائن (Urdu Tagline)" value={siteCfg.taglineUr} onChange={(v) => setSiteCfg({ ...siteCfg, taglineUr: v })} />
                <div>
                  <label className="block text-xs text-slate-700 mb-1">About School (English)</label>
                  <textarea rows={3} value={siteCfg.aboutText} onChange={(e) => setSiteCfg({ ...siteCfg, aboutText: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs text-slate-700 mb-1">اسکول کا تعارف (About School - Urdu)</label>
                  <textarea dir="rtl" rows={3} value={siteCfg.aboutTextUr} onChange={(e) => setSiteCfg({ ...siteCfg, aboutTextUr: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-700 mb-1">Primary Brand Color</label>
                    <input type="color" value={siteCfg.primaryColor} onChange={(e) => setSiteCfg({ ...siteCfg, primaryColor: e.target.value })} className="h-10 w-full border border-slate-300 rounded-lg p-1" />
                  </div>
                  <Field label="Office Hours" value={siteCfg.contactHours} onChange={(v) => setSiteCfg({ ...siteCfg, contactHours: v })} />
                </div>
                <div>
                  <label className="block text-xs text-slate-700 mb-1">Academic Programs (one per line)</label>
                  <textarea rows={3} value={siteCfg.programsText} onChange={(e) => setSiteCfg({ ...siteCfg, programsText: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs text-slate-700 mb-1">Co-Curricular Activities (one per line)</label>
                  <textarea rows={3} value={siteCfg.activitiesText} onChange={(e) => setSiteCfg({ ...siteCfg, activitiesText: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div className="flex flex-wrap gap-6 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={siteCfg.showToppers} onChange={(e) => setSiteCfg({ ...siteCfg, showToppers: e.target.checked })} />
                    Show Top 3 School Toppers
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={siteCfg.showStaff} onChange={(e) => setSiteCfg({ ...siteCfg, showStaff: e.target.checked })} />
                    Show Staff Profiles
                  </label>
                </div>
                <button type="submit" className="px-5 py-2.5 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                  {isUr ? 'تبدیلیاں شائع کریں' : 'Publish Website Updates'}
                </button>
              </form>

              <div className="lg:col-span-5 space-y-5">
                {/* Hero Banner Upload */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="font-display text-sm font-semibold">{isUr ? 'ہیرو بینر تصویر' : 'Hero Banner Image'}</h3>
                  {siteCfg.heroImageUrl && (
                    <img src={siteCfg.heroImageUrl} alt="School hero" referrerPolicy="no-referrer" className="w-full h-36 object-cover rounded-lg border border-slate-200" />
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const fd = new FormData();
                        fd.append('kind', 'hero');
                        fd.append('image', file);
                        const res = await apiRequest<{ url: string }>('/api/school/website/media', {
                          method: 'POST', body: fd, scope: 'school', isFormData: true,
                        });
                        setSiteCfg((p) => ({ ...p, heroImageUrl: res.url }));
                        notify('ok', 'Hero banner uploaded.');
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Hero upload failed.');
                      }
                    }}
                    className="text-xs"
                  />
                </div>

                {/* Photo Gallery Upload & Management */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="font-display text-sm font-semibold">{isUr ? 'کیمپس فوٹو گیلری' : 'Campus Photo Gallery'}</h3>
                  <Field label={isUr ? 'تصویر کا عنوان (اختیاری)' : 'Caption (Optional)'} value={galleryCaption} onChange={setGalleryCaption} placeholder="Science Lab" />
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const fd = new FormData();
                        fd.append('kind', 'gallery');
                        fd.append('caption', galleryCaption);
                        fd.append('image', file);
                        const res = await apiRequest<{ mediaId: string; url: string; caption: string }>(
                          '/api/school/website/media',
                          { method: 'POST', body: fd, scope: 'school', isFormData: true }
                        );
                        setSiteCfg((p) => ({
                          ...p,
                          gallery: [...p.gallery, { mediaId: res.mediaId, url: res.url, caption: res.caption }],
                        }));
                        setGalleryCaption('');
                        notify('ok', 'Gallery photo added.');
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Gallery upload failed.');
                      }
                    }}
                    className="text-xs"
                  />
                  {siteCfg.gallery.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      {siteCfg.gallery.map((g) => (
                        <div key={g.mediaId} className="border border-slate-200 rounded-lg overflow-hidden">
                          <img src={g.url} alt={g.caption} referrerPolicy="no-referrer" className="w-full h-24 object-cover" />
                          <div className="p-2 flex items-center justify-between gap-2 text-[11px]">
                            <span className="truncate text-slate-600">{g.caption || 'Campus'}</span>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiRequest(`/api/school/website/gallery/${g.mediaId}`, {
                                    method: 'DELETE', scope: 'school',
                                  });
                                  setSiteCfg((p) => ({
                                    ...p,
                                    gallery: p.gallery.filter((x) => x.mediaId !== g.mediaId),
                                  }));
                                  notify('ok', 'Photo removed.');
                                } catch (err) {
                                  notify('err', err instanceof Error ? err.message : 'Delete failed.');
                                }
                              }}
                              className="text-[#B91C1C] font-semibold cursor-pointer"
                            >
                              {t.delete}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SAFE BACKUP & RESTORE */}
          {tab === 'backup' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl space-y-5">
              <div>
                <h2 className="font-display text-base font-semibold">
                  {isUr ? 'بیک اپ اور بحالی' : 'Tenant Backup & Safe Restore'}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Exports only your school’s isolated records as JSON (schema v2). Restoring checks for duplicates, mismatched schema versions, and external ID conflicts before writing.
                </p>
              </div>
              <button
                onClick={async () => {
                  try {
                    await downloadAuthorizedFile('/api/school/backup', `edvance-backup-${dash?.school?.schoolCode || 'school'}.json`, 'school');
                  } catch (err) {
                    notify('err', err instanceof Error ? err.message : 'Backup download failed.');
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {isUr ? 'بیک اپ ڈاؤن لوڈ کریں (JSON)' : 'Download School Backup (JSON)'}
              </button>
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                  />
                  Overwrite existing records with matching IDs inside this school
                </label>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-2">
                    {isUr ? 'بیک اپ فائل منتخب کریں' : 'Restore from Backup JSON'}
                  </label>
                  <input
                    type="file"
                    accept="application/json"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const text = await file.text();
                        const json = JSON.parse(text);
                        setStagedBackup(json);
                        setRestoreReport(null);
                        notify('ok', isUr ? 'بیک اپ فائل لوڈ ہوگئی۔ پہلے ڈرائی رن جانچ چلائیں۔' : 'Backup file loaded. Run Dry-Run Validate before restoring.');
                      } catch {
                        notify('err', isUr ? 'غلط JSON بیک اپ فائل۔' : 'Invalid JSON backup file.');
                      }
                    }}
                    className="text-xs"
                  />
                </div>
                {stagedBackup && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiRequest<NonNullable<typeof restoreReport>>('/api/school/restore', {
                            method: 'POST',
                            body: { ...stagedBackup, overwriteExisting, dryRun: true },
                            scope: 'school',
                          });
                          setRestoreReport(res);
                          notify(res.ok ? 'ok' : 'err', res.ok ? 'Dry-run validation passed.' : 'Validation found errors — review below.');
                        } catch (err) {
                          notify('err', err instanceof Error ? err.message : 'Dry-run failed.');
                        }
                      }}
                      className="px-4 py-2 text-xs font-semibold text-[#0B4F3F] border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer"
                    >
                      {t.dryRunPreview}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiRequest<NonNullable<typeof restoreReport>>('/api/school/restore', {
                            method: 'POST',
                            body: { ...stagedBackup, overwriteExisting, dryRun: false },
                            scope: 'school',
                          });
                          setRestoreReport(res);
                          setStagedBackup(null);
                          notify('ok', `Restored ${res.restoredCount ?? 0} records safely.`);
                          loadDashboard();
                        } catch (err) {
                          notify('err', err instanceof Error ? err.message : 'Restore aborted.');
                        }
                      }}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                    >
                      {t.confirmRestore}
                    </button>
                  </div>
                )}
                {restoreReport && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-2">
                    <p className="font-semibold text-[#0F172A]">
                      {restoreReport.dryRun
                        ? `Dry-Run Preview — Would restore: ${restoreReport.wouldRestoreCount ?? 0} · Duplicates: ${restoreReport.skippedDuplicates} · Invalid: ${restoreReport.invalidCount ?? 0}`
                        : `Restored: ${restoreReport.restoredCount ?? 0} · Duplicates skipped: ${restoreReport.skippedDuplicates} · Invalid: ${restoreReport.skippedInvalid ?? 0}`}
                    </p>
                    {restoreReport.snapshotId && (
                      <p className="text-[#15803D] font-mono text-[11px]">
                        {t.snapshotSaved}: {restoreReport.snapshotId.slice(0, 12)}
                      </p>
                    )}
                    {restoreReport.perCollectionCounts && (
                      <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600">
                        {Object.entries(restoreReport.perCollectionCounts).map(([col, c]) => (
                          <span key={col} className="font-mono">
                            {col}: +{c.valid} / dup:{c.duplicates} / err:{c.invalid}
                          </span>
                        ))}
                      </div>
                    )}
                    {restoreReport.warnings.map((w, i) => (
                      <p key={i} className="text-[#B45309]">{t.restoreWarnings}: {w}</p>
                    ))}
                    {restoreReport.errors && restoreReport.errors.length > 0 && (
                      <div className="max-h-32 overflow-y-auto space-y-1">
                        {restoreReport.errors.map((er, i) => (
                          <p key={i} className="text-[#B91C1C]">
                            [{er.collection}{er.id ? `/${er.id.slice(0, 8)}` : ''}] {er.reason}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Urdu-Compatible Printable DMC Area (uses browser print + Noto Nastaliq Urdu font) */}
      {printResult && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className="bg-white rounded-xl p-6 max-w-lg w-full space-y-4 print:shadow-none print:rounded-none">
            <div className="flex justify-between items-center print:hidden">
              <h3 className="font-display text-sm font-bold">{isUr ? 'پرنٹ DMC (اردو سپورٹ)' : 'Printable DMC (Urdu-Compatible)'}</h3>
              <button onClick={() => setPrintResult(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div dir={isUr ? 'rtl' : 'ltr'} className="border border-slate-300 rounded-lg p-5 space-y-3 text-xs">
              <div className="text-center border-b border-slate-200 pb-3">
                <p className="font-display text-lg font-bold">{dash?.school?.name || user.schoolName}</p>
                <p className="text-slate-500">{isUr ? 'تفصیلی مارکس سرٹیفکیٹ (DMC)' : 'Detailed Marks Certificate (DMC)'}</p>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <p><strong>{isUr ? 'نام' : 'Student'}:</strong> {String(printResult.studentName)}</p>
                <p><strong>{isUr ? 'رول نمبر' : 'Roll No'}:</strong> <span className="ltr-force">{String(printResult.rollNumber)}</span></p>
                <p><strong>{isUr ? 'امتحان' : 'Exam'}:</strong> {String(printResult.examTitle)}</p>
                <p><strong>{isUr ? 'کلاس' : 'Class'}:</strong> {String(printResult.className)}</p>
              </div>
              <table className="w-full border border-slate-200 mt-2">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="text-left px-3 py-1.5 border-b border-slate-200">{isUr ? 'مضمون' : 'Subject'}</th>
                    <th className="text-right px-3 py-1.5 border-b border-slate-200">{isUr ? 'حاصل' : 'Obtained'}</th>
                    <th className="text-right px-3 py-1.5 border-b border-slate-200">{isUr ? 'کل' : 'Total'}</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.isArray(printResult.subjects) &&
                    (printResult.subjects as Array<{ name: string; obtained: number; total: number }>).map((sub, i) => (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="px-3 py-1.5">{sub.name}</td>
                        <td className="px-3 py-1.5 text-right font-mono ltr-force">{sub.obtained}</td>
                        <td className="px-3 py-1.5 text-right font-mono ltr-force">{sub.total}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <div className="flex justify-between font-semibold pt-2">
                <span>{isUr ? 'کل' : 'Total'}: <span className="ltr-force">{String(printResult.obtainedMarks)} / {String(printResult.totalMarks)}</span></span>
                <span className="ltr-force">{String(printResult.percentage)}% · Grade {String(printResult.grade)}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button onClick={() => setPrintResult(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button onClick={() => window.print()} className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                {isUr ? 'پرنٹ / Save as PDF' : 'Print / Save as PDF'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Badge Modal */}
      {qrModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-xl p-6 max-w-xs w-full text-center space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-display text-sm font-bold">Student QR ID</h3>
              <button onClick={() => setQrModal(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <img src={qrModal.dataUrl} alt="Student QR Code" className="w-44 h-44 mx-auto border border-slate-200 rounded-lg p-2" />
            <p className="font-semibold text-sm">{qrModal.studentName}</p>
            <p className="font-mono text-xs text-slate-500 ltr-force">{qrModal.rollNumber}</p>
            <p className="font-mono text-[10px] text-slate-400 break-all ltr-force">{qrModal.qrToken}</p>
          </div>
        </div>
      )}

      {/* Edit Student Modal */}
      {editStudent && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/students/${editStudent.id}`, {
                  method: 'PATCH',
                  body: {
                    name: editStudent.name,
                    fatherName: editStudent.fatherName,
                    rollNumber: editStudent.rollNumber,
                    classId: editStudent.classId,
                    className: editStudent.className,
                    sectionId: editStudent.sectionId,
                    section: editStudent.section,
                    parentMobile: editStudent.parentMobile,
                    monthlyFeePkr: Number(editStudent.monthlyFeePkr),
                  },
                  scope: 'school',
                });
                notify('ok', 'Student updated.');
                setEditStudent(null);
                loadTabData('students');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Unable to update student.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-md w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{t.edit} Student</h3>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Name *" value={editStudent.name} onChange={(v) => setEditStudent({ ...editStudent, name: v })} required />
              <Field label="Father Name *" value={editStudent.fatherName} onChange={(v) => setEditStudent({ ...editStudent, fatherName: v })} required />
              <Field label="Roll Number *" value={editStudent.rollNumber} onChange={(v) => setEditStudent({ ...editStudent, rollNumber: v })} required />
              <SelectField
                label={isUr ? 'کلاس *' : 'Class *'}
                value={editStudent.classId}
                onChange={(v) => {
                  const cfg = findClassCfg(v);
                  const secs = getSectionsForClass(v);
                  setEditStudent({
                    ...editStudent,
                    classId: cfg?.id || v,
                    className: cfg?.name || editStudent.className,
                    sectionId: secs[0]?.id || '',
                    section: secs[0]?.name || editStudent.section,
                  });
                }}
                options={allClassConfigs
                  .filter((c) => c.enabled || c.id === editStudent.classId)
                  .map((c) => ({ value: c.id, label: c.enabled ? c.name : `${c.name} (Disabled)` }))}
                required
              />
              <SelectField
                label={isUr ? 'سیکشن *' : 'Section *'}
                value={editStudent.section}
                onChange={(v) => {
                  const sec = getSectionsForClass(editStudent.classId).find((s) => s.name === v);
                  setEditStudent({ ...editStudent, section: v, sectionId: sec?.id || '' });
                }}
                options={getSectionsForClass(editStudent.classId).map((s) => ({ value: s.name, label: s.name }))}
                required
              />
              <Field label="Parent Mobile *" value={editStudent.parentMobile} onChange={(v) => setEditStudent({ ...editStudent, parentMobile: v })} required />
              <Field label="Monthly Fee (PKR)" type="number" value={editStudent.monthlyFeePkr} onChange={(v) => setEditStudent({ ...editStudent, monthlyFeePkr: v })} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditStudent(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editStaff && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/staff/${editStaff.id}`, {
                  method: 'PATCH',
                  body: {
                    name: editStaff.name,
                    designation: editStaff.designation,
                    qualification: editStaff.qualification,
                    subject: editStaff.subject,
                    mobile: editStaff.mobile,
                    salaryPkr: Number(editStaff.salaryPkr),
                  },
                  scope: 'school',
                });
                notify('ok', 'Staff profile updated.');
                setEditStaff(null);
                loadTabData('staff');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Unable to update staff.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-md w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{t.edit} Staff</h3>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Name *" value={editStaff.name} onChange={(v) => setEditStaff({ ...editStaff, name: v })} required />
              <Field label="Designation *" value={editStaff.designation} onChange={(v) => setEditStaff({ ...editStaff, designation: v })} required />
              <Field label="Qualification *" value={editStaff.qualification} onChange={(v) => setEditStaff({ ...editStaff, qualification: v })} required />
              <Field label="Subject" value={editStaff.subject} onChange={(v) => setEditStaff({ ...editStaff, subject: v })} />
              <Field label="Mobile *" value={editStaff.mobile} onChange={(v) => setEditStaff({ ...editStaff, mobile: v })} required />
              <Field label="Salary (PKR)" type="number" value={editStaff.salaryPkr} onChange={(v) => setEditStaff({ ...editStaff, salaryPkr: v })} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditStaff(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Partial / Full Fee Payment Modal (Atomic + Payment History) */}
      {partialPay && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/fees/${partialPay.id}/pay`, {
                  method: 'PATCH',
                  body: {
                    amount: Number(partialPay.amount),
                    method: partialPay.method,
                    referenceNo: partialPay.referenceNo,
                    notes: partialPay.notes,
                  },
                  scope: 'school',
                });
                notify('ok', isUr ? 'ادائیگی محفوظ ہوگئی۔' : 'Payment recorded.');
                setPartialPay(null);
                loadTabData('fees');
                loadDashboard();
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Payment failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-md w-full space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="font-display text-base font-bold">{t.recordPayment}</h3>
            <p className="text-xs text-slate-500">
              Challan <span className="font-mono">{partialPay.challanNumber}</span> · {t.remainingBalance}:{' '}
              <span className="font-mono font-semibold ltr-force">{formatPkr(partialPay.remaining)}</span>
            </p>
            <Field label={`${t.recordPayment} (PKR) *`} type="number" value={partialPay.amount} onChange={(v) => setPartialPay({ ...partialPay, amount: v })} required />
            <Field label={t.paymentMethod} value={partialPay.method} onChange={(v) => setPartialPay({ ...partialPay, method: v })} />
            <Field label={t.referenceNo} value={partialPay.referenceNo} onChange={(v) => setPartialPay({ ...partialPay, referenceNo: v })} />
            <Field label={t.notes} value={partialPay.notes} onChange={(v) => setPartialPay({ ...partialPay, notes: v })} />
            {partialPay.paymentHistory.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1">
                <p className="text-[11px] font-semibold text-slate-700">{t.paymentHistory}</p>
                <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 text-[11px]">
                  {partialPay.paymentHistory.map((h, i) => (
                    <div key={h.id || i} className="py-1 flex justify-between gap-2">
                      <span>{h.paidAt?.slice(0, 10) || ''} · {h.method || 'Cash'} {h.referenceNo ? `(${h.referenceNo})` : ''}</span>
                      <span className="font-mono font-semibold ltr-force">{formatPkr(h.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPartialPay(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Portal User Account Modal + Admin Reset Password */}
      {editUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-xl p-6 max-w-md w-full space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-display text-base font-bold">{t.editAccount}: {editUser.email}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const assignedClasses = editUser.assignedClassesText.split(',').map((s) => s.trim()).filter(Boolean);
                  await apiRequest(`/api/school/users/${editUser.id}`, {
                    method: 'PATCH',
                    body: {
                      name: editUser.name,
                      username: editUser.username.trim() || undefined,
                      role: editUser.role,
                      active: editUser.active,
                      assignedClasses,
                      linkedStudentIds: editUser.linkedStudentIds,
                    },
                    scope: 'school',
                  });
                  notify('ok', 'Account updated and previous sessions refreshed.');
                  setEditUser(null);
                  loadTabData('staff');
                } catch (err) {
                  notify('err', err instanceof Error ? err.message : 'Update failed.');
                }
              }}
              className="space-y-3"
            >
              <Field label="Name *" value={editUser.name} onChange={(v) => setEditUser({ ...editUser, name: v })} required />
              <Field label={isUr ? 'یوزرنام (اختیاری)' : 'Username (optional)'} value={editUser.username} onChange={(v) => setEditUser({ ...editUser, username: v.toLowerCase().replace(/[^a-z0-9._-]/g, '') })} />
              <div>
                <label className="block text-xs text-slate-700 mb-1">Role</label>
                <select
                  value={editUser.role}
                  onChange={(e) => setEditUser({ ...editUser, role: e.target.value as typeof editUser.role })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TEACHER">Teacher</option>
                  <option value="ACCOUNTANT">Accountant</option>
                  <option value="PARENT">Parent</option>
                  <option value="STUDENT">Student</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={editUser.active}
                  onChange={(e) => setEditUser({ ...editUser, active: e.target.checked })}
                />
                {t.accountActive}
              </label>
              {editUser.role === 'TEACHER' && (
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1">
                    {isUr ? 'تفویض کردہ کلاسز منتخب کریں' : 'Assigned Classes'}
                  </p>
                  {allClassConfigs.length > 0 ? (
                    <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg p-2 flex flex-wrap gap-2 text-xs">
                      {allClassConfigs
                        .filter((c) => c.enabled || editUser.assignedClassesText.split(',').map((x) => x.trim()).includes(c.name))
                        .map((c) => {
                          const current = editUser.assignedClassesText.split(',').map((x) => x.trim()).filter(Boolean);
                          const checked = current.includes(c.name);
                          return (
                            <label key={c.id} className="inline-flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded cursor-pointer hover:bg-slate-50">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const next = checked ? current.filter((x) => x !== c.name) : [...current, c.name];
                                  setEditUser({ ...editUser, assignedClassesText: next.join(', ') });
                                }}
                                className="accent-[#0B4F3F]"
                              />
                              <span>{c.enabled ? c.name : `${c.name} (Disabled)`}</span>
                            </label>
                          );
                        })}
                    </div>
                  ) : (
                    <Field
                      label={t.assignedClasses}
                      value={editUser.assignedClassesText}
                      onChange={(v) => setEditUser({ ...editUser, assignedClassesText: v })}
                    />
                  )}
                </div>
              )}
              {(editUser.role === 'PARENT' || editUser.role === 'STUDENT') && (
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1">{t.linkedStudents}</p>
                  <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 text-xs">
                    {students.map((st) => {
                      const sid = String(st.id);
                      const checked = editUser.linkedStudentIds.includes(sid);
                      return (
                        <label key={sid} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setEditUser((p) =>
                                p
                                  ? {
                                      ...p,
                                      linkedStudentIds: checked
                                        ? p.linkedStudentIds.filter((id) => id !== sid)
                                        : [...p.linkedStudentIds, sid],
                                    }
                                  : null
                              )
                            }
                          />
                          <span>{String(st.name)} ({String(st.rollNumber)})</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditUser(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
                <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
              </div>
            </form>
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <p className="text-xs font-semibold text-slate-700">{t.resetPassword}</p>
              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder={t.newPassword}
                  value={editUser.newPassword}
                  onChange={(e) => setEditUser({ ...editUser, newPassword: e.target.value })}
                  className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  disabled={editUser.newPassword.length < 8}
                  onClick={async () => {
                    try {
                      await apiRequest(`/api/school/users/${editUser.id}/reset-password`, {
                        method: 'POST',
                        body: { newPassword: editUser.newPassword },
                        scope: 'school',
                      });
                      notify('ok', 'User password reset and active sessions revoked.');
                      setEditUser({ ...editUser, newPassword: '' });
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Password reset failed.');
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F3F] disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {t.resetPassword}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Payroll Modal */}
      {editPayroll && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/payroll/${editPayroll.id}`, {
                  method: 'PATCH',
                  body: {
                    baseSalary: Number(editPayroll.baseSalary),
                    allowance: Number(editPayroll.allowance),
                    deduction: Number(editPayroll.deduction),
                    status: editPayroll.status,
                  },
                  scope: 'school',
                });
                notify('ok', 'Payroll updated.');
                setEditPayroll(null);
                loadTabData('payroll');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Update failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-sm w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{t.editPayroll}</h3>
            <p className="text-xs text-slate-500">{editPayroll.staffName} · {editPayroll.month}</p>
            <Field label="Base Salary (PKR) *" type="number" value={editPayroll.baseSalary} onChange={(v) => setEditPayroll({ ...editPayroll, baseSalary: v })} required />
            <Field label="Allowance (PKR)" type="number" value={editPayroll.allowance} onChange={(v) => setEditPayroll({ ...editPayroll, allowance: v })} />
            <Field label="Deduction (PKR)" type="number" value={editPayroll.deduction} onChange={(v) => setEditPayroll({ ...editPayroll, deduction: v })} />
            <select
              value={editPayroll.status}
              onChange={(e) => setEditPayroll({ ...editPayroll, status: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditPayroll(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Exam Modal */}
      {editExam && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/exams/${editExam.id}`, {
                  method: 'PATCH',
                  body: {
                    title: editExam.title,
                    classId: editExam.classId,
                    className: editExam.className,
                    session: editExam.session,
                    date: editExam.date,
                  },
                  scope: 'school',
                });
                notify('ok', 'Exam updated.');
                setEditExam(null);
                loadTabData('exams');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Update failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-sm w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{t.editExam}</h3>
            <Field label="Title *" value={editExam.title} onChange={(v) => setEditExam({ ...editExam, title: v })} required />
            <SelectField
              label={isUr ? 'کلاس *' : 'Class *'}
              value={editExam.classId}
              onChange={(v) => {
                const cfg = findClassCfg(v);
                setEditExam({ ...editExam, classId: cfg?.id || v, className: cfg?.name || editExam.className });
              }}
              options={allClassConfigs
                .filter((c) => c.enabled || c.id === editExam.classId)
                .map((c) => ({ value: c.id, label: c.enabled ? c.name : `${c.name} (Disabled)` }))}
              required
            />
            <Field label="Session *" value={editExam.session} onChange={(v) => setEditExam({ ...editExam, session: v })} required />
            <Field label="Date *" type="date" value={editExam.date} onChange={(v) => setEditExam({ ...editExam, date: v })} required />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditExam(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Exam Result Modal */}
      {editResult && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/exams/results/${editResult.id}`, {
                  method: 'PATCH',
                  body: {
                    subjects: editResult.subjects.map((s) => ({
                      name: s.name.trim(),
                      obtained: Number(s.obtained),
                      total: Number(s.total),
                    })),
                    remarks: editResult.remarks,
                    published: editResult.published,
                  },
                  scope: 'school',
                });
                notify('ok', 'Exam result updated.');
                setEditResult(null);
                loadTabData('exams');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Update failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-md w-full space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="font-display text-base font-bold">{t.editResult}</h3>
            <p className="text-xs text-slate-500">{editResult.studentName} · {editResult.examTitle}</p>
            <div className="space-y-2">
              {editResult.subjects.map((row, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <input
                    value={row.name}
                    onChange={(e) =>
                      setEditResult({
                        ...editResult,
                        subjects: editResult.subjects.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)),
                      })
                    }
                    className="col-span-6 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    value={row.obtained}
                    onChange={(e) =>
                      setEditResult({
                        ...editResult,
                        subjects: editResult.subjects.map((s, i) => (i === idx ? { ...s, obtained: e.target.value } : s)),
                      })
                    }
                    className="col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    value={row.total}
                    onChange={(e) =>
                      setEditResult({
                        ...editResult,
                        subjects: editResult.subjects.map((s, i) => (i === idx ? { ...s, total: e.target.value } : s)),
                      })
                    }
                    className="col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              ))}
            </div>
            <Field label="Remarks (Urdu or English)" value={editResult.remarks} onChange={(v) => setEditResult({ ...editResult, remarks: v })} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditResult(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Homework Modal */}
      {editHomework && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/homework/${editHomework.id}`, {
                  method: 'PATCH',
                  body: {
                    classId: editHomework.classId,
                    className: editHomework.className,
                    sectionId: editHomework.sectionId,
                    section: editHomework.section,
                    subject: editHomework.subject,
                    title: editHomework.title,
                    description: editHomework.description,
                    dueDate: editHomework.dueDate,
                  },
                  scope: 'school',
                });
                notify('ok', 'Homework updated.');
                setEditHomework(null);
                loadTabData('homework');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Update failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-md w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{t.editHomework}</h3>
            <div className="grid grid-cols-2 gap-3">
              <SelectField
                label={isUr ? 'کلاس *' : 'Class *'}
                value={editHomework.classId}
                onChange={(v) => {
                  const cfg = findClassCfg(v);
                  const secs = getSectionsForClass(v);
                  setEditHomework({
                    ...editHomework,
                    classId: cfg?.id || v,
                    className: cfg?.name || editHomework.className,
                    sectionId: secs[0]?.id || '',
                    section: secs[0]?.name || editHomework.section,
                  });
                }}
                options={allClassConfigs
                  .filter((c) => c.enabled || c.id === editHomework.classId)
                  .map((c) => ({ value: c.id, label: c.enabled ? c.name : `${c.name} (Disabled)` }))}
                required
              />
              <SelectField
                label={isUr ? 'سیکشن *' : 'Section *'}
                value={editHomework.section}
                onChange={(v) => {
                  const sec = getSectionsForClass(editHomework.classId).find((s) => s.name === v);
                  setEditHomework({ ...editHomework, section: v, sectionId: sec?.id || '' });
                }}
                options={getSectionsForClass(editHomework.classId).map((s) => ({ value: s.name, label: s.name }))}
                required
              />
              <Field label="Subject *" value={editHomework.subject} onChange={(v) => setEditHomework({ ...editHomework, subject: v })} required />
              <Field label="Due Date *" type="date" value={editHomework.dueDate} onChange={(v) => setEditHomework({ ...editHomework, dueDate: v })} required />
            </div>
            <Field label="Title *" value={editHomework.title} onChange={(v) => setEditHomework({ ...editHomework, title: v })} required />
            <Field label="Instructions *" value={editHomework.description} onChange={(v) => setEditHomework({ ...editHomework, description: v })} required />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditHomework(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Timetable Slot Modal */}
      {editTimetable && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/timetable/${editTimetable.id}`, {
                  method: 'PATCH',
                  body: {
                    classId: editTimetable.classId,
                    className: editTimetable.className,
                    day: editTimetable.day,
                    periodTime: editTimetable.periodTime,
                    subject: editTimetable.subject,
                    teacherName: editTimetable.teacherName,
                  },
                  scope: 'school',
                });
                notify('ok', 'Timetable slot updated.');
                setEditTimetable(null);
                loadTabData('timetable');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Update failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-sm w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{t.editTimetable}</h3>
            <SelectField
              label={isUr ? 'کلاس *' : 'Class *'}
              value={editTimetable.classId}
              onChange={(v) => {
                const cfg = findClassCfg(v);
                setEditTimetable({ ...editTimetable, classId: cfg?.id || v, className: cfg?.name || editTimetable.className });
              }}
              options={allClassConfigs
                .filter((c) => c.enabled || c.id === editTimetable.classId)
                .map((c) => ({ value: c.id, label: c.enabled ? c.name : `${c.name} (Disabled)` }))}
              required
            />
            <Field label="Day *" value={editTimetable.day} onChange={(v) => setEditTimetable({ ...editTimetable, day: v })} required />
            <Field label="Period Time *" value={editTimetable.periodTime} onChange={(v) => setEditTimetable({ ...editTimetable, periodTime: v })} required />
            <Field label="Subject *" value={editTimetable.subject} onChange={(v) => setEditTimetable({ ...editTimetable, subject: v })} required />
            <Field label="Teacher *" value={editTimetable.teacherName} onChange={(v) => setEditTimetable({ ...editTimetable, teacherName: v })} required />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTimetable(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{t.save}</button>
            </div>
          </form>
        </div>
      )}

      {/* One-Click Admission Enroll Modal */}
      {enrollModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/admissions/${enrollModal.id}/enroll`, {
                  method: 'POST',
                  body: {
                    classId: enrollModal.classId,
                    className: enrollModal.applyingForClass,
                    rollNumber: enrollModal.rollNumber,
                    sectionId: enrollModal.sectionId,
                    section: enrollModal.section,
                    monthlyFeePkr: Number(enrollModal.monthlyFeePkr || 0),
                  },
                  scope: 'school',
                });
                notify('ok', `${enrollModal.studentName} enrolled as a student.`);
                setEnrollModal(null);
                loadTabData('admissions');
                loadDashboard();
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Enrollment failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-sm w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">{isUr ? 'داخلہ کنفرم کریں:' : 'Enroll'} {enrollModal.studentName}</h3>
            <p className="text-xs text-slate-500">
              {isUr
                ? `مطلوبہ کلاس: ${enrollModal.applyingForClass}۔ ڈپلیکیٹ طالب علم کی جانچ خودکار ہوگی۔`
                : `Applying for ${enrollModal.applyingForClass}. Duplicate student checks run automatically.`}
            </p>
            <SelectField
              label={isUr ? 'کلاس *' : 'Class *'}
              value={enrollModal.classId}
              onChange={(v) => {
                const cfg = findClassCfg(v);
                const secs = getSectionsForClass(v);
                setEnrollModal({
                  ...enrollModal,
                  classId: cfg?.id || v,
                  applyingForClass: cfg?.name || enrollModal.applyingForClass,
                  sectionId: secs[0]?.id || '',
                  section: secs[0]?.name || 'A',
                });
              }}
              options={activeClassConfigs.map((c) => ({ value: c.id, label: c.name }))}
              required
            />
            <Field label={isUr ? 'رول نمبر (خودکار کے لیے خالی چھوڑیں)' : 'Roll Number (leave blank to auto-generate)'} value={enrollModal.rollNumber} onChange={(v) => setEnrollModal({ ...enrollModal, rollNumber: v })} />
            <SelectField
              label={isUr ? 'سیکشن *' : 'Section *'}
              value={enrollModal.section}
              onChange={(v) => {
                const sec = getSectionsForClass(enrollModal.classId).find((s) => s.name === v);
                setEnrollModal({ ...enrollModal, section: v, sectionId: sec?.id || '' });
              }}
              options={getSectionsForClass(enrollModal.classId).map((s) => ({ value: s.name, label: s.name }))}
              required
            />
            <Field label={isUr ? 'ماہانہ فیس (PKR)' : 'Monthly Fee (PKR)'} type="number" value={enrollModal.monthlyFeePkr} onChange={(v) => setEnrollModal({ ...enrollModal, monthlyFeePkr: v })} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEnrollModal(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">{isUr ? 'داخلہ مکمل کریں' : 'Confirm Enroll'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const Field: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
}> = ({ label, value, onChange, type = 'text', placeholder, required }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
    <input
      type={type}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
    />
  </div>
);

const SelectField: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
  required?: boolean;
}> = ({ label, value, onChange, options, placeholder, required }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
    <select
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
    >
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  </div>
);
