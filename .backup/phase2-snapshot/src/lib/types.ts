export type UserRole =
  | 'DEVELOPER'
  | 'SCHOOL_ADMIN'
  | 'TEACHER'
  | 'ACCOUNTANT'
  | 'PARENT'
  | 'STUDENT';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  schoolId?: string;
  schoolName?: string;
  schoolCode?: string;
  schoolSlug?: string;
  schoolStatus?: string;
  enabledModules?: string[];
  permissions?: string[];
  linkedStudentIds?: string[];
  assignedClasses?: string[];
}

export interface SystemStatus {
  setupRequired: boolean;
  developerAuthSource: 'environment' | 'database' | 'unclaimed';
  database: {
    activeBackend: 'mongodb' | 'sqlite';
    mongoConnected: boolean;
    mongodbUriConfigured: boolean;
  };
  integrations: {
    mongodbConfigured: boolean;
    redisConfigured: boolean;
    smtpConfigured: boolean;
    whatsappConfigured: boolean;
    smsConfigured: boolean;
    paymentGatewayConfigured: boolean;
  };
}

export interface SchoolSummary {
  id: string;
  schoolCode: string;
  slug: string;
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
  status: 'pending_agreement' | 'active' | 'overdue' | 'suspended';
  logoUrl?: string;
  hasCnicFront?: boolean;
  hasCnicBack?: boolean;
  outstandingPkr?: number;
  createdAt: string;
}

export interface ModuleItem {
  key: string;
  label: string;
  urdu: string;
}

export const DEFAULT_ERP_MODULES: ModuleItem[] = [
  { key: 'students', label: 'Student Management', urdu: 'طلبہ مینجمنٹ' },
  { key: 'staff', label: 'Teachers & Staff', urdu: 'اساتذہ و عملہ' },
  { key: 'attendance', label: 'QR & Manual Attendance', urdu: 'کیو آر اور حاضری' },
  { key: 'fees', label: 'Fee Management & Challans', urdu: 'فیس اور چالان' },
  { key: 'payroll', label: 'Salary & Payroll', urdu: 'تنخواہیں و پے رول' },
  { key: 'exams', label: 'Exams, Results & DMC', urdu: 'امتحانات و ڈی ایم سی' },
  { key: 'certificates', label: 'Certificates & Slips', urdu: 'سرٹیفکیٹس اور سلپس' },
  { key: 'homework', label: 'Homework & Diary', urdu: 'ہوم ورک' },
  { key: 'timetable', label: 'Timetable', urdu: 'ٹائم ٹیبل' },
  { key: 'parent_portal', label: 'Parent Portal', urdu: 'والدین پورٹل' },
  { key: 'reports', label: 'Reports & Analytics', urdu: 'رپورٹس' },
  { key: 'backup', label: 'Backup & Restore', urdu: 'بیک اپ اور بحالی' },
  { key: 'public_website', label: 'Public School Website', urdu: 'پبلک ویب سائٹ' },
  { key: 'online_admissions', label: 'Online Admissions', urdu: 'آن لائن داخلے' },
];

export const STATUS_LABELS: Record<string, { label: string; colorClass: string }> = {
  active: { label: 'Active', colorClass: 'text-[#15803D]' },
  pending_agreement: { label: 'Pending Agreement', colorClass: 'text-[#B45309]' },
  overdue: { label: 'Overdue', colorClass: 'text-[#C2410C]' },
  suspended: { label: 'Suspended', colorClass: 'text-[#B91C1C]' },
  paid: { label: 'Paid', colorClass: 'text-[#15803D]' },
  partial: { label: 'Partial', colorClass: 'text-[#B45309]' },
  unpaid: { label: 'Unpaid', colorClass: 'text-[#B91C1C]' },
  signed: { label: 'Signed', colorClass: 'text-[#15803D]' },
};

export const ERP_LABELS = {
  en: {
    overview: 'Overview',
    parentPortal: 'My Children',
    reports: 'Reports',
    students: 'Students',
    staff: 'Staff & Accounts',
    attendance: 'Attendance',
    fees: 'Fees & Challans',
    payroll: 'Salary & Payroll',
    exams: 'Exams & DMC',
    certificates: 'Certificates',
    homework: 'Homework',
    timetable: 'Timetable',
    admissions: 'Online Admissions',
    website: 'Public Website',
    backup: 'Backup & Restore',
    logout: 'Sign Out',
    totalStudents: 'Total Students',
    totalStaff: 'Total Staff',
    presentToday: 'Present Today',
    feesCollected: 'Fees Collected',
    feesPending: 'Fees Pending',
    pendingAdmissions: 'Pending Admissions',
    viewWebsite: 'Open Website',
    switchLang: 'اردو',
    save: 'Save',
    delete: 'Delete',
    cancel: 'Cancel',
    edit: 'Edit',
    exportCsv: 'Export CSV',
  },
  ur: {
    overview: 'جائزہ',
    parentPortal: 'میرے بچے',
    reports: 'رپورٹس',
    students: 'طلبہ',
    staff: 'اساتذہ و عملہ',
    attendance: 'حاضری',
    fees: 'فیس اور چالان',
    payroll: 'تنخواہیں و پے رول',
    exams: 'امتحانات و ڈی ایم سی',
    certificates: 'سرٹیفکیٹس',
    homework: 'ہوم ورک',
    timetable: 'ٹائم ٹیبل',
    admissions: 'آن لائن داخلے',
    website: 'پبلک ویب سائٹ',
    backup: 'بیک اپ اور بحالی',
    logout: 'لاگ آؤٹ',
    totalStudents: 'کل طلبہ',
    totalStaff: 'کل عملہ',
    presentToday: 'آج حاضر',
    feesCollected: 'وصول شدہ فیس',
    feesPending: 'بقایا فیس',
    pendingAdmissions: 'زیر التواء داخلے',
    viewWebsite: 'ویب سائٹ دیکھیں',
    switchLang: 'English',
    save: 'محفوظ کریں',
    delete: 'حذف کریں',
    cancel: 'منسوخ',
    edit: 'ترمیم',
    exportCsv: 'CSV ڈاؤنلوڈ',
  },
};

export function formatPkr(amount: number): string {
  return `PKR ${Number(amount || 0).toLocaleString('en-PK')}`;
}
