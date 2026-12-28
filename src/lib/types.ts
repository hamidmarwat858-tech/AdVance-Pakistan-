export type UserRole =
  | 'DEVELOPER'
  | 'SCHOOL_ADMIN'
  | 'TEACHER'
  | 'ACCOUNTANT'
  | 'PARENT'
  | 'STUDENT';

export type DeveloperAdminRole = 'SUPER_ADMIN' | 'BILLING_ADMIN' | 'SUPPORT_ADMIN';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  adminRole?: DeveloperAdminRole;
  totpEnabled?: boolean;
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
  queue?: {
    mode: 'bullmq' | 'local_timer';
    redisConfigured: boolean;
    connected: boolean;
    queueName?: string;
  };
  integrations: {
    mongodbConfigured: boolean;
    redisConfigured: boolean;
    smtpConfigured: boolean;
    emailConfigured?: boolean;
    cloudStorageConfigured?: boolean;
    whatsappConfigured: boolean;
    smsConfigured: boolean;
    paymentGatewayConfigured: boolean;
  };
}

export type InstitutionType = 'school' | 'college' | 'school_and_college' | 'institute';

export type ActivationStatus = 'pending_activation' | 'active' | 'pin_expired' | 'pin_revoked';

export interface ClassConfigItem {
  id: string;
  name: string;
  category: 'school' | 'college' | 'custom';
  sections: string[];
  enabled: boolean;
  order: number;
}

export const INSTITUTION_TYPE_OPTIONS: Array<{ value: InstitutionType; label: string; urdu: string }> = [
  { value: 'school', label: 'School', urdu: 'اسکول' },
  { value: 'college', label: 'College', urdu: 'کالج' },
  { value: 'school_and_college', label: 'School & College', urdu: 'اسکول اینڈ کالج' },
  { value: 'institute', label: 'Institute', urdu: 'انسٹی ٹیوٹ' },
];

export const DEFAULT_CLASS_SUGGESTIONS: Record<InstitutionType, Array<{ name: string; category: 'school' | 'college' | 'custom' }>> = {
  school: [
    { name: 'Playgroup', category: 'school' },
    { name: 'Nursery', category: 'school' },
    { name: 'KG', category: 'school' },
    ...Array.from({ length: 12 }, (_, i) => ({ name: `Class ${i + 1}`, category: 'school' as const })),
  ],
  college: [
    { name: 'First Year (11th)', category: 'college' },
    { name: 'Second Year (12th)', category: 'college' },
    { name: 'ADP / BS Program', category: 'college' },
    { name: 'Diploma Program', category: 'college' },
  ],
  school_and_college: [
    { name: 'Playgroup', category: 'school' },
    { name: 'Nursery', category: 'school' },
    { name: 'KG', category: 'school' },
    ...Array.from({ length: 10 }, (_, i) => ({ name: `Class ${i + 1}`, category: 'school' as const })),
    { name: 'First Year (11th)', category: 'college' },
    { name: 'Second Year (12th)', category: 'college' },
  ],
  institute: [
    { name: 'Foundation Level', category: 'custom' },
    { name: 'Intermediate Level', category: 'custom' },
    { name: 'Advanced Diploma', category: 'custom' },
    { name: 'Certification Batch', category: 'custom' },
  ],
};

export interface SchoolSummary {
  id: string;
  schoolCode: string;
  slug: string;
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
  status: 'pending_agreement' | 'active' | 'overdue' | 'suspended' | 'archived';
  activationStatus?: ActivationStatus;
  adminFullName?: string;
  adminUsername?: string;
  adminEmail?: string;
  adminPrimaryMobile?: string;
  adminSecondaryMobile?: string;
  pinExpiresAt?: string;
  pinRevoked?: boolean;
  pinActivatedAt?: string;
  mustChangePinOrPassword?: boolean;
  archivedAt?: string;
  archiveReason?: string;
  previousStatus?: string;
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
  pending_activation: { label: 'Pending Activation', colorClass: 'text-[#B45309]' },
  pin_expired: { label: 'PIN Expired', colorClass: 'text-[#C2410C]' },
  pin_revoked: { label: 'PIN Revoked', colorClass: 'text-[#B91C1C]' },
  overdue: { label: 'Overdue', colorClass: 'text-[#C2410C]' },
  suspended: { label: 'Suspended', colorClass: 'text-[#B91C1C]' },
  archived: { label: 'Archived', colorClass: 'text-slate-600' },
  paid: { label: 'Paid', colorClass: 'text-[#15803D]' },
  partial: { label: 'Partial', colorClass: 'text-[#B45309]' },
  unpaid: { label: 'Unpaid', colorClass: 'text-[#B91C1C]' },
  waived: { label: 'Waived', colorClass: 'text-[#0369A1]' },
  voided: { label: 'Voided', colorClass: 'text-slate-500' },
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
    search: 'Search...',
    previous: 'Previous',
    next: 'Next',
    page: 'Page',
    of: 'of',
    total: 'Total',
    uploadLogo: 'Update School Logo',
    logoUpdated: 'School logo updated successfully.',
    editAccount: 'Edit Account',
    resetPassword: 'Reset Password',
    newPassword: 'New Password (min. 8 chars)',
    linkedStudents: 'Linked Students',
    assignedClasses: 'Assigned Classes (comma separated)',
    accountActive: 'Account Active',
    paymentHistory: 'Payment History',
    paymentMethod: 'Payment Method',
    referenceNo: 'Reference / Receipt #',
    notes: 'Notes',
    remainingBalance: 'Remaining Balance',
    recordPayment: 'Record Payment',
    editPayroll: 'Edit Payroll Record',
    editExam: 'Edit Exam',
    editResult: 'Edit Exam Result',
    editHomework: 'Edit Homework',
    editTimetable: 'Edit Timetable Slot',
    dryRunPreview: 'Dry-Run Validate Backup',
    confirmRestore: 'Restore Validated Backup',
    restoreWarnings: 'Validation Warnings',
    restoreErrors: 'Validation Errors',
    snapshotSaved: 'Pre-restore backup snapshot saved',
    archivedNotice: 'This school is archived (read-only mode). Mutations are locked until unarchived.',
    confirmAction: 'Confirm',
    loading: 'Loading...',
    noRecords: 'No records found.',
    qrScanning: 'Scanning camera feed...',
    qrFallbackReady: 'Cross-browser QR decoder active',
    manualStudentCode: 'Or enter Admission / Student Code',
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
    search: 'تلاش کریں...',
    previous: 'پچھلا',
    next: 'اگلا',
    page: 'صفحہ',
    of: 'از',
    total: 'کل',
    uploadLogo: 'اسکول لوگو تبدیل کریں',
    logoUpdated: 'اسکول کا لوگو کامیابی سے اپڈیٹ ہوگیا۔',
    editAccount: 'اکاؤنٹ میں ترمیم',
    resetPassword: 'پاس ورڈ ری سیٹ کریں',
    newPassword: 'نیا پاس ورڈ (کم از کم 8 حروف)',
    linkedStudents: 'منسلک طلبہ',
    assignedClasses: 'تفویض کردہ کلاسز (کوما سے الگ کریں)',
    accountActive: 'اکاؤنٹ فعال ہے',
    paymentHistory: 'ادائیگی کی تاریخ',
    paymentMethod: 'ادائیگی کا طریقہ',
    referenceNo: 'ریفرنس / رسید نمبر',
    notes: 'نوٹس',
    remainingBalance: 'بقایا رقم',
    recordPayment: 'ادائیگی درج کریں',
    editPayroll: 'تنخواہ ریکارڈ میں ترمیم',
    editExam: 'امتحان میں ترمیم',
    editResult: 'نتیجے میں ترمیم',
    editHomework: 'ہوم ورک میں ترمیم',
    editTimetable: 'ٹائم ٹیبل میں ترمیم',
    dryRunPreview: 'بیک اپ کی جانچ (ڈرائی رن)',
    confirmRestore: 'بیک اپ بحال کریں',
    restoreWarnings: 'انتباہات',
    restoreErrors: 'خرابیاں',
    snapshotSaved: 'بحالی سے پہلے بیک اپ محفوظ ہوگیا',
    archivedNotice: 'یہ اسکول آرکائیو ہے (صرف پڑھنے کی اجازت)۔ تبدیلیاں بند ہیں۔',
    confirmAction: 'تصدیق کریں',
    loading: 'لوڈ ہو رہا ہے...',
    noRecords: 'کوئی ریکارڈ موجود نہیں۔',
    qrScanning: 'کیمرہ اسکین جاری ہے...',
    qrFallbackReady: 'کراس براؤزر کیو آر اسکینر فعال ہے',
    manualStudentCode: 'یا داخلہ / طالب علم کوڈ درج کریں',
  },
};

export function formatPkr(amount: number): string {
  return `PKR ${Number(amount || 0).toLocaleString('en-PK')}`;
}
