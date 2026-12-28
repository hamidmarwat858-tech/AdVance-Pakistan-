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
import { apiRequest, downloadAuthorizedFile, setSchoolToken } from '../lib/api';
import { ERP_LABELS, formatPkr, type AuthUser } from '../lib/types';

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
  const [partialPay, setPartialPay] = useState<{ id: string; challanNumber: string; remaining: number; amount: string } | null>(null);
  const [enrollModal, setEnrollModal] = useState<{ id: string; studentName: string; applyingForClass: string; rollNumber: string; section: string; monthlyFeePkr: string } | null>(null);

  // Backup restore state
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [restoreReport, setRestoreReport] = useState<{
    restoredCount: number;
    skippedDuplicates: number;
    skippedInvalid: number;
    warnings: string[];
  } | null>(null);

  // Camera QR Scanner state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerStatus, setScannerStatus] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  // Forms
  const [stuForm, setStuForm] = useState({
    name: '', fatherName: '', rollNumber: '', className: 'Grade 1', section: 'A',
    dateOfBirth: '', bForm: '', parentMobile: '', monthlyFeePkr: '2500',
  });
  const [staffForm, setStaffForm] = useState({
    name: '', designation: 'Teacher', qualification: '', subject: '', mobile: '', salaryPkr: '35000',
  });
  const [staffPhoto, setStaffPhoto] = useState<File | null>(null);
  const [userForm, setUserForm] = useState({
    name: '',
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
    title: '', className: 'Grade 1', session: '2026-2027', date: new Date().toISOString().slice(0, 10),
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
    className: 'Grade 1', section: 'A', subject: '', title: '', description: '', dueDate: new Date().toISOString().slice(0, 10),
  });
  const [ttForm, setTtForm] = useState({
    className: 'Grade 1', day: 'Monday', periodTime: '08:00 - 08:45', subject: '', teacherName: '',
  });

  const t = ERP_LABELS[lang];
  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  const enabledModules = dash?.school?.enabledModules || user.enabledModules || [];
  const hasModule = (key: string) => enabledModules.includes(key);

  const loadDashboard = useCallback(async () => {
    try {
      const data = await apiRequest<typeof dash>('/api/school/dashboard', { scope: 'school' });
      setDash(data);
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
          ? (isUr ? 'کیمرہ فعال ہے — QR کوڈ سامنے رکھیں۔' : 'Camera active — point at a student QR ID badge.')
          : (isUr
              ? 'کیمرہ آن ہے لیکن یہ براؤزر براہ راست QR اسکیننگ سپورٹ نہیں کرتا۔ براہ کرم Chrome/Edge استعمال کریں یا کوڈ ٹائپ کریں۔'
              : 'Camera preview open, but this browser does not support native BarcodeDetector. Use Chrome/Edge or paste the QR token below.')
      );
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);

      if (BarcodeDetectorCtor) {
        const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
        let lastCode = '';
        let lastTime = 0;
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
        }, 550);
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
        const r = await apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students', { scope: 'school' });
        setStudents(r.students || []);
      } else if (currentTab === 'staff' && hasModule('staff')) {
        const r = await apiRequest<{ staff: Array<Record<string, unknown>> }>('/api/school/staff', { scope: 'school' });
        setStaff(r.staff || []);
        if (user.role === 'SCHOOL_ADMIN') {
          const [u, st] = await Promise.all([
            apiRequest<{ users: Array<Record<string, unknown>> }>('/api/school/users', { scope: 'school' }),
            apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students', { scope: 'school' }).catch(() => ({ students: [] })),
          ]);
          setPortalUsers(u.users || []);
          setStudents(st.students || []);
        }
      } else if (currentTab === 'attendance' && hasModule('attendance')) {
        const [a, s] = await Promise.all([
          apiRequest<{ attendance: Array<Record<string, unknown>> }>(`/api/school/attendance?date=${attDate}`, { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students', { scope: 'school' }),
        ]);
        setAttendance(a.attendance || []);
        setStudents(s.students || []);
      } else if (currentTab === 'fees' && hasModule('fees')) {
        const [f, s] = await Promise.all([
          apiRequest<{ challans: Array<Record<string, unknown>> }>('/api/school/fees', { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students', { scope: 'school' }),
        ]);
        setChallans(f.challans || []);
        setStudents(s.students || []);
      } else if (currentTab === 'payroll' && hasModule('payroll')) {
        const [p, st] = await Promise.all([
          apiRequest<{ payroll: Array<Record<string, unknown>> }>('/api/school/payroll', { scope: 'school' }),
          apiRequest<{ staff: Array<Record<string, unknown>> }>('/api/school/staff', { scope: 'school' }),
        ]);
        setPayroll(p.payroll || []);
        setStaff(st.staff || []);
      } else if (currentTab === 'exams' && hasModule('exams')) {
        const [e, s] = await Promise.all([
          apiRequest<{ exams: Array<Record<string, unknown>>; results: Array<Record<string, unknown>> }>('/api/school/exams', { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students', { scope: 'school' }),
        ]);
        setExams(e.exams || []);
        setResults(e.results || []);
        setStudents(s.students || []);
      } else if (currentTab === 'certificates' && hasModule('certificates')) {
        const [c, s] = await Promise.all([
          apiRequest<{ certificates: Array<Record<string, unknown>> }>('/api/school/certificates', { scope: 'school' }),
          apiRequest<{ students: Array<Record<string, unknown>> }>('/api/school/students', { scope: 'school' }),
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
  }, [attDate, user.role, enabledModules.join(','), notify]);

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
                  <Field label={isUr ? 'کلاس *' : 'Class *'} value={stuForm.className} onChange={(v) => setStuForm({ ...stuForm, className: v })} required />
                  <Field label={isUr ? 'سیکشن *' : 'Section *'} value={stuForm.section} onChange={(v) => setStuForm({ ...stuForm, section: v })} required />
                  <Field label={isUr ? 'تاریخ پیدائش' : 'Date of Birth'} type="date" value={stuForm.dateOfBirth} onChange={(v) => setStuForm({ ...stuForm, dateOfBirth: v })} />
                  <Field label={isUr ? 'ب فارم' : 'B-Form'} value={stuForm.bForm} onChange={(v) => setStuForm({ ...stuForm, bForm: v })} />
                  <Field label={isUr ? 'والدین کا موبائل *' : 'Parent Mobile *'} value={stuForm.parentMobile} onChange={(v) => setStuForm({ ...stuForm, parentMobile: v })} required />
                  <Field label={isUr ? 'ماہانہ فیس (PKR)' : 'Monthly Fee (PKR)'} type="number" value={stuForm.monthlyFeePkr} onChange={(v) => setStuForm({ ...stuForm, monthlyFeePkr: v })} />
                  <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
                    {isUr ? 'طالب علم شامل کریں' : 'Add Student'}
                  </button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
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
                                    onClick={() => setEditStudent({
                                      id: String(st.id),
                                      name: String(st.name || ''),
                                      fatherName: String(st.fatherName || ''),
                                      rollNumber: String(st.rollNumber || ''),
                                      className: String(st.className || ''),
                                      section: String(st.section || ''),
                                      parentMobile: String(st.parentMobile || ''),
                                      monthlyFeePkr: String(st.monthlyFeePkr || 0),
                                    })}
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
                          name: '', email: '', password: '', role: 'TEACHER',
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
                      <Field label={isUr ? 'ای میل *' : 'Email *'} type="email" value={userForm.email} onChange={(v) => setUserForm({ ...userForm, email: v })} required />
                      <Field label={isUr ? 'پاس ورڈ (کم از کم 8) *' : 'Password (min 8) *'} type="password" value={userForm.password} onChange={(v) => setUserForm({ ...userForm, password: v })} required />
                    </div>

                    {userForm.role === 'TEACHER' && (
                      <Field
                        label={isUr ? 'تفویض کردہ کلاسز (کوما سے الگ کریں)' : 'Assigned Classes (comma-separated, e.g. Grade 1, Grade 2)'}
                        value={userForm.assignedClassesText}
                        onChange={(v) => setUserForm({ ...userForm, assignedClassesText: v })}
                        placeholder="Grade 1, Grade 2"
                      />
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
                      <div className="pt-3 border-t border-slate-100 text-xs space-y-1.5 max-h-36 overflow-y-auto">
                        {portalUsers.map((u) => {
                          const delKey = `usr:${u.id}`;
                          return (
                            <div key={String(u.id)} className="flex items-center justify-between gap-2">
                              <span className="truncate">{String(u.name)} ({String(u.email)}) · <span className="font-mono text-slate-500">{String(u.role)}</span></span>
                              <button
                                type="button"
                                onClick={() => handleConfirmedDelete(delKey, async () => {
                                  await apiRequest(`/api/school/users/${u.id}`, { method: 'DELETE', scope: 'school' });
                                  notify('ok', 'Portal account deleted.');
                                  loadTabData('staff');
                                })}
                                className={`text-[11px] font-semibold cursor-pointer shrink-0 ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                              >
                                {confirmDeleteKey === delKey ? 'Confirm?' : t.delete}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </form>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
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

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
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
                                    })
                                  }
                                  className="text-[#0B4F3F] font-semibold cursor-pointer"
                                >
                                  {isUr ? 'ادائیگی درج کریں' : 'Record Payment'}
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
                                  {confirmDeleteKey === delKey ? 'Confirm?' : <Trash2 className="w-3.5 h-3.5" />}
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
              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3">{isUr ? 'عملہ' : 'Staff'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'مہینہ' : 'Month'}</th>
                      <th className="text-right px-4 py-3">{isUr ? 'خالص تنخواہ' : 'Net Salary'}</th>
                      <th className="text-left px-4 py-3">{isUr ? 'حالت' : 'Status'}</th>
                      {user.role === 'SCHOOL_ADMIN' && <th className="text-right px-4 py-3">{isUr ? 'عمل' : 'Actions'}</th>}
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
                          {user.role === 'SCHOOL_ADMIN' && (
                            <td className="px-4 py-3 text-right">
                              <button
                                onClick={() => handleConfirmedDelete(delKey, async () => {
                                  await apiRequest(`/api/school/payroll/${p.id}`, { method: 'DELETE', scope: 'school' });
                                  notify('ok', 'Payroll record deleted.');
                                  loadTabData('payroll');
                                })}
                                className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                              >
                                {confirmDeleteKey === delKey ? 'Confirm?' : <Trash2 className="w-3.5 h-3.5 inline" />}
                              </button>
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
                      <Field label={isUr ? 'کلاس *' : 'Class *'} value={examForm.className} onChange={(v) => setExamForm({ ...examForm, className: v })} required />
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

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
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
                                  {confirmDeleteKey === delKey ? 'Confirm?' : <Trash2 className="w-3.5 h-3.5" />}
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
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Field label={isUr ? 'کلاس *' : 'Class *'} value={hwForm.className} onChange={(v) => setHwForm({ ...hwForm, className: v })} required />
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
                        <button
                          onClick={() => handleConfirmedDelete(delKey, async () => {
                            await apiRequest(`/api/school/homework/${h.id}`, { method: 'DELETE', scope: 'school' });
                            notify('ok', 'Homework deleted.');
                            loadTabData('homework');
                          })}
                          className={`font-semibold cursor-pointer shrink-0 ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                        >
                          {confirmDeleteKey === delKey ? 'Confirm?' : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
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
                  <Field label={isUr ? 'کلاس *' : 'Class *'} value={ttForm.className} onChange={(v) => setTtForm({ ...ttForm, className: v })} required />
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
                          <button
                            onClick={() => handleConfirmedDelete(delKey, async () => {
                              await apiRequest(`/api/school/timetable/${slot.id}`, { method: 'DELETE', scope: 'school' });
                              notify('ok', 'Timetable slot removed.');
                              loadTabData('timetable');
                            })}
                            className={`font-semibold cursor-pointer ${confirmDeleteKey === delKey ? 'text-[#B91C1C]' : 'text-slate-400 hover:text-[#B91C1C]'}`}
                          >
                            {confirmDeleteKey === delKey ? 'Confirm?' : <Trash2 className="w-3.5 h-3.5" />}
                          </button>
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
                                onClick={() =>
                                  setEnrollModal({
                                    id: String(a.id),
                                    studentName: String(a.studentName),
                                    applyingForClass: String(a.applyingForClass),
                                    rollNumber: '',
                                    section: 'A',
                                    monthlyFeePkr: '2500',
                                  })
                                }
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
                        const res = await apiRequest<{
                          restoredCount: number;
                          skippedDuplicates: number;
                          skippedInvalid: number;
                          warnings: string[];
                        }>('/api/school/restore', {
                          method: 'POST',
                          body: { ...json, overwriteExisting },
                          scope: 'school',
                        });
                        setRestoreReport(res);
                        notify('ok', `Restored ${res.restoredCount} records safely.`);
                        loadDashboard();
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Invalid backup file.');
                      }
                    }}
                    className="text-xs"
                  />
                </div>
                {restoreReport && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1.5">
                    <p className="font-semibold text-[#0F172A]">
                      Restored: {restoreReport.restoredCount} · Duplicates skipped: {restoreReport.skippedDuplicates} · Invalid skipped: {restoreReport.skippedInvalid}
                    </p>
                    {restoreReport.warnings.map((w, i) => (
                      <p key={i} className="text-[#B45309]">Warning: {w}</p>
                    ))}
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
                    className: editStudent.className,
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
              <Field label="Class *" value={editStudent.className} onChange={(v) => setEditStudent({ ...editStudent, className: v })} required />
              <Field label="Section *" value={editStudent.section} onChange={(v) => setEditStudent({ ...editStudent, section: v })} required />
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

      {/* Partial / Full Fee Payment Modal */}
      {partialPay && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/school/fees/${partialPay.id}/pay`, {
                  method: 'PATCH',
                  body: { amount: Number(partialPay.amount) },
                  scope: 'school',
                });
                notify('ok', 'Payment recorded.');
                setPartialPay(null);
                loadTabData('fees');
                loadDashboard();
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Payment failed.');
              }
            }}
            className="bg-white rounded-xl p-6 max-w-sm w-full space-y-3"
          >
            <h3 className="font-display text-base font-bold">Record Fee Payment</h3>
            <p className="text-xs text-slate-500">
              Challan <span className="font-mono">{partialPay.challanNumber}</span> · Remaining balance{' '}
              <span className="font-mono font-semibold">{formatPkr(partialPay.remaining)}</span>
            </p>
            <Field label="Amount Received (PKR) *" type="number" value={partialPay.amount} onChange={(v) => setPartialPay({ ...partialPay, amount: v })} required />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPartialPay(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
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
                    rollNumber: enrollModal.rollNumber,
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
            <h3 className="font-display text-base font-bold">Enroll {enrollModal.studentName}</h3>
            <p className="text-xs text-slate-500">Applying for {enrollModal.applyingForClass}. Duplicate student checks run automatically.</p>
            <Field label="Roll Number (leave blank to auto-generate)" value={enrollModal.rollNumber} onChange={(v) => setEnrollModal({ ...enrollModal, rollNumber: v })} />
            <Field label="Section *" value={enrollModal.section} onChange={(v) => setEnrollModal({ ...enrollModal, section: v })} required />
            <Field label="Monthly Fee (PKR)" type="number" value={enrollModal.monthlyFeePkr} onChange={(v) => setEnrollModal({ ...enrollModal, monthlyFeePkr: v })} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEnrollModal(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">{t.cancel}</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">Confirm Enroll</button>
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
