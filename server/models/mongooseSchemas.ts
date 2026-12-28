import mongoose, { Schema, type Model } from 'mongoose';

const developerAccountSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    adminRole: {
      type: String,
      enum: ['SUPER_ADMIN', 'BILLING_ADMIN', 'SUPPORT_ADMIN'],
      default: 'SUPER_ADMIN',
    },
    active: { type: Boolean, default: true, index: true },
    totpEnabled: { type: Boolean, default: false },
    totpSecretEnc: { type: String, default: '' },
    totpPendingSecretEnc: { type: String, default: '' },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'developer_accounts', versionKey: false, strict: true }
);

const classConfigSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    category: { type: String, enum: ['school', 'college', 'custom'], default: 'school' },
    sections: { type: [String], default: [] },
    enabled: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
  },
  { _id: false }
);

const schoolSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    schoolCode: { type: String, required: true, unique: true, index: true },
    slug: { type: String, required: true, unique: true, index: true },
    pinHash: { type: String, required: true },
    institutionType: {
      type: String,
      enum: ['school', 'college', 'school_and_college', 'institute'],
      default: 'school',
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true, index: true },
    ownerName: { type: String, required: true, trim: true },
    primaryMobile: { type: String, required: true, trim: true },
    secondaryMobile: { type: String, default: '' },
    email: { type: String, required: true, lowercase: true, trim: true },
    academicSession: { type: String, required: true },
    classes: { type: [String], default: [] },
    sections: { type: [String], default: [] },
    classConfigs: { type: [classConfigSchema], default: [] },
    totalClasses: { type: Number, default: 0, min: 0 },
    totalSections: { type: Number, default: 0, min: 0 },
    facilities: { type: [String], default: [] },
    enabledModules: { type: [String], default: [] },
    monthlyFeePkr: { type: Number, required: true, min: 0 },
    paymentDueDay: { type: Number, required: true, min: 1, max: 28 },
    gracePeriodDays: { type: Number, required: true, min: 0, max: 60 },
    status: {
      type: String,
      enum: ['pending_agreement', 'active', 'overdue', 'suspended', 'archived'],
      default: 'pending_agreement',
      index: true,
    },
    activationStatus: {
      type: String,
      enum: ['pending_activation', 'active', 'pin_expired', 'pin_revoked'],
      default: 'pending_activation',
      index: true,
    },
    adminUserId: { type: String, default: '' },
    adminFullName: { type: String, default: '' },
    adminUsername: { type: String, default: '', lowercase: true, trim: true },
    adminEmail: { type: String, default: '', lowercase: true, trim: true },
    adminPrimaryMobile: { type: String, default: '' },
    adminSecondaryMobile: { type: String, default: '' },
    pinExpiresAt: { type: String, default: '' },
    pinRevoked: { type: Boolean, default: false },
    pinActivatedAt: { type: String, default: '' },
    mustChangePinOrPassword: { type: Boolean, default: true },
    archivedAt: { type: String, default: '' },
    archiveReason: { type: String, default: '' },
    previousStatus: { type: String, default: '' },
    logoMediaId: { type: String, default: '' },
    cnicFrontMediaId: { type: String, default: '' },
    cnicBackMediaId: { type: String, default: '' },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'schools', versionKey: false, strict: true }
);

const sessionSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    tokenHash: { type: String, required: true, index: true },
    refreshTokenHash: { type: String, default: '', index: true },
    tokenScope: { type: String, enum: ['developer', 'school'], required: true },
    userId: { type: String, required: true, index: true },
    role: {
      type: String,
      enum: ['DEVELOPER', 'SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT'],
      required: true,
    },
    adminRole: { type: String, default: '' },
    schoolId: { type: String, index: true },
    name: { type: String, required: true },
    email: { type: String, default: '' },
    permissions: { type: [String], default: [] },
    linkedStudentIds: { type: [String], default: [] },
    assignedClasses: { type: [String], default: [] },
    expiresAt: { type: String, required: true, index: true },
    refreshExpiresAt: { type: String, required: true },
    revoked: { type: Boolean, default: false, index: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'sessions', versionKey: false, strict: true }
);

const rateLimitSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    count: { type: Number, required: true, min: 0 },
    resetAt: { type: Number, required: true, index: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'rate_limits', versionKey: false, strict: true }
);

const passwordResetSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true }, // hashed reset token
    scope: { type: String, enum: ['developer', 'school'], required: true },
    userId: { type: String, required: true, index: true },
    schoolId: { type: String, default: '' },
    email: { type: String, required: true, lowercase: true, trim: true },
    expiresAt: { type: String, required: true, index: true },
    usedAt: { type: String, default: '' },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'password_resets', versionKey: false, strict: true }
);

const tenantBase = () => ({
  id: { type: String, required: true, unique: true, index: true },
  schoolId: { type: String, required: true, index: true },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true },
});

const strictModel = (
  name: string,
  collectionName: string,
  fields: Record<string, unknown>,
  indexes: Array<{ spec: Record<string, 1 | -1>; options?: Record<string, unknown> }> = []
) => {
  if (mongoose.models[name]) return mongoose.models[name] as Model<Record<string, unknown>>;
  const schema = new Schema(
    { ...tenantBase(), ...fields },
    { collection: collectionName, versionKey: false, strict: true }
  );
  for (const idx of indexes) {
    schema.index(idx.spec, idx.options || {});
  }
  return mongoose.model(name, schema) as unknown as Model<Record<string, unknown>>;
};

export const DeveloperAccountModel =
  (mongoose.models.DeveloperAccount as Model<Record<string, unknown>>) ||
  mongoose.model('DeveloperAccount', developerAccountSchema);
export const SchoolModel =
  (mongoose.models.School as Model<Record<string, unknown>>) ||
  mongoose.model('School', schoolSchema);
export const SessionModel =
  (mongoose.models.Session as Model<Record<string, unknown>>) ||
  mongoose.model('Session', sessionSchema);
export const RateLimitModel =
  (mongoose.models.RateLimit as Model<Record<string, unknown>>) ||
  mongoose.model('RateLimit', rateLimitSchema);
export const PasswordResetModel =
  (mongoose.models.PasswordReset as Model<Record<string, unknown>>) ||
  mongoose.model('PasswordReset', passwordResetSchema);

export const UserAccountModel = strictModel(
  'UserAccount',
  'school_users',
  {
    name: { type: String, required: true, trim: true },
    username: { type: String, default: '', lowercase: true, trim: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    primaryMobile: { type: String, default: '' },
    secondaryMobile: { type: String, default: '' },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT'],
      required: true,
    },
    isPrimaryAdmin: { type: Boolean, default: false },
    mustChangePassword: { type: Boolean, default: false },
    activatedAt: { type: String, default: '' },
    permissions: { type: [String], default: [] },
    linkedStudentIds: { type: [String], default: [] },
    assignedClasses: { type: [String], default: [] },
    active: { type: Boolean, default: true },
  },
  [
    { spec: { schoolId: 1, email: 1 }, options: { unique: true } },
    {
      spec: { schoolId: 1, username: 1 },
      options: {
        unique: true,
        partialFilterExpression: { username: { $type: 'string', $gt: '' } },
      },
    },
  ]
);

export const AgreementModel = strictModel(
  'Agreement',
  'agreements',
  {
    agreementNumber: { type: String, required: true },
    schoolCode: { type: String, default: '' },
    schoolName: { type: String, default: '' },
    ownerName: { type: String, default: '' },
    signerName: { type: String, required: true },
    monthlyFeePkr: { type: Number, default: 0, min: 0 },
    paymentDueDay: { type: Number, default: 5, min: 1, max: 28 },
    gracePeriodDays: { type: Number, default: 10, min: 0, max: 60 },
    enabledModules: { type: [String], default: [] },
    customNotes: { type: String, default: '' },
    signedAt: { type: String, default: '' },
    signerIp: { type: String, default: '' },
    documentHash: { type: String, default: '' },
    pdfFilePath: { type: String, default: '' },
    status: { type: String, enum: ['draft', 'signed'], default: 'signed' },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

export const StudentModel = strictModel(
  'Student',
  'students',
  {
    name: { type: String, required: true, trim: true },
    fatherName: { type: String, default: '' },
    rollNumber: { type: String, required: true, trim: true },
    classId: { type: String, default: '', index: true },
    className: { type: String, required: true, index: true },
    section: { type: String, default: 'A' },
    sectionId: { type: String, default: '', index: true },
    dateOfBirth: { type: String, default: '' },
    bForm: { type: String, default: '' },
    parentMobile: { type: String, default: '' },
    address: { type: String, default: '' },
    monthlyFeePkr: { type: Number, default: 0, min: 0 },
    qrToken: { type: String, default: '' },
    status: { type: String, enum: ['active', 'inactive', 'graduated'], default: 'active' },
  },
  [
    { spec: { schoolId: 1, rollNumber: 1 }, options: { unique: true } },
    { spec: { schoolId: 1, className: 1, createdAt: -1 } },
    { spec: { schoolId: 1, classId: 1, sectionId: 1 } },
  ]
);

export const StaffModel = strictModel(
  'Staff',
  'staff',
  {
    name: { type: String, required: true, trim: true },
    designation: { type: String, required: true },
    qualification: { type: String, default: '' },
    subject: { type: String, default: '' },
    mobile: { type: String, default: '' },
    email: { type: String, default: '' },
    salaryPkr: { type: Number, default: 0, min: 0 },
    photoMediaId: { type: String, default: '' },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

export const AttendanceModel = strictModel(
  'Attendance',
  'attendance',
  {
    studentId: { type: String, required: true },
    studentName: { type: String, default: '' },
    rollNumber: { type: String, default: '' },
    classId: { type: String, default: '', index: true },
    className: { type: String, default: '' },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    date: { type: String, required: true, index: true },
    status: { type: String, enum: ['present', 'absent', 'late', 'leave'], required: true },
    method: { type: String, enum: ['manual', 'qr'], default: 'manual' },
    markedBy: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, studentId: 1, date: 1 }, options: { unique: true } }]
);

const feePaymentEventSchema = new Schema(
  {
    id: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, default: 'cash' },
    referenceNo: { type: String, default: '' },
    notes: { type: String, default: '' },
    recordedBy: { type: String, default: '' },
    paidAt: { type: String, required: true },
  },
  { _id: false }
);

export const FeeChallanModel = strictModel(
  'FeeChallan',
  'fee_challans',
  {
    challanNumber: { type: String, default: '' },
    studentId: { type: String, required: true, index: true },
    studentName: { type: String, default: '' },
    rollNumber: { type: String, default: '' },
    classId: { type: String, default: '', index: true },
    className: { type: String, default: '' },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    month: { type: String, default: '', index: true },
    tuitionFee: { type: Number, default: 0, min: 0 },
    otherCharges: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    dueDate: { type: String, default: '' },
    paidAt: { type: String, default: '' },
    status: { type: String, enum: ['unpaid', 'partial', 'paid'], default: 'unpaid', index: true },
    paymentHistory: { type: [feePaymentEventSchema], default: [] },
  },
  [{ spec: { schoolId: 1, month: 1, status: 1, createdAt: -1 } }]
);

export const PayrollModel = strictModel(
  'Payroll',
  'payroll',
  {
    staffId: { type: String, required: true, index: true },
    staffName: { type: String, default: '' },
    designation: { type: String, default: '' },
    month: { type: String, default: '', index: true },
    baseSalary: { type: Number, default: 0, min: 0 },
    allowance: { type: Number, default: 0, min: 0 },
    deduction: { type: Number, default: 0, min: 0 },
    netSalary: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['pending', 'paid'], default: 'paid' },
    notes: { type: String, default: '' },
    paidAt: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, month: 1, createdAt: -1 } }]
);

export const ExamModel = strictModel(
  'Exam',
  'exams',
  {
    title: { type: String, required: true },
    classId: { type: String, default: '', index: true },
    className: { type: String, default: '' },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    session: { type: String, default: '' },
    date: { type: String, default: '' },
    published: { type: Boolean, default: true },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

const subjectMarkSchema = new Schema(
  {
    name: { type: String, required: true },
    obtained: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

export const ExamResultModel = strictModel(
  'ExamResult',
  'exam_results',
  {
    examId: { type: String, required: true, index: true },
    examTitle: { type: String, default: '' },
    studentId: { type: String, required: true, index: true },
    studentName: { type: String, default: '' },
    rollNumber: { type: String, default: '' },
    classId: { type: String, default: '', index: true },
    className: { type: String, default: '' },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    subjects: { type: [subjectMarkSchema], default: [] },
    obtainedMarks: { type: Number, default: 0, min: 0 },
    totalMarks: { type: Number, default: 0, min: 0 },
    percentage: { type: Number, default: 0, min: 0 },
    grade: { type: String, default: '' },
    remarks: { type: String, default: '' },
    published: { type: Boolean, default: true },
  },
  [{ spec: { schoolId: 1, examId: 1, studentId: 1 } }]
);

export const HomeworkModel = strictModel(
  'Homework',
  'homework',
  {
    classId: { type: String, default: '', index: true },
    className: { type: String, required: true, index: true },
    section: { type: String, default: 'A' },
    sectionId: { type: String, default: '' },
    subject: { type: String, default: '' },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    dueDate: { type: String, default: '' },
    assignedBy: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, className: 1, createdAt: -1 } }]
);

export const TimetableModel = strictModel(
  'Timetable',
  'timetable',
  {
    classId: { type: String, default: '', index: true },
    className: { type: String, required: true, index: true },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    day: { type: String, required: true },
    periodTime: { type: String, default: '' },
    subject: { type: String, default: '' },
    teacherName: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, className: 1, day: 1 } }]
);

export const CertificateModel = strictModel(
  'Certificate',
  'certificates',
  {
    certificateNumber: { type: String, default: '' },
    studentId: { type: String, required: true },
    studentName: { type: String, default: '' },
    fatherName: { type: String, default: '' },
    rollNumber: { type: String, default: '' },
    classId: { type: String, default: '', index: true },
    className: { type: String, default: '' },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    type: { type: String, required: true },
    notes: { type: String, default: '' },
    issuedBy: { type: String, default: '' },
    issuedAt: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

export const AdmissionAppModel = strictModel(
  'AdmissionApplication',
  'admission_applications',
  {
    referenceNumber: { type: String, default: '' },
    studentName: { type: String, required: true },
    fatherName: { type: String, default: '' },
    dateOfBirth: { type: String, default: '' },
    classId: { type: String, default: '', index: true },
    applyingForClass: { type: String, default: '' },
    section: { type: String, default: '' },
    sectionId: { type: String, default: '' },
    parentMobile: { type: String, default: '' },
    email: { type: String, default: '' },
    previousSchool: { type: String, default: '' },
    address: { type: String, default: '' },
    enrolledStudentId: { type: String, default: '' },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'enrolled'],
      default: 'pending',
      index: true,
    },
  },
  [{ spec: { schoolId: 1, status: 1, createdAt: -1 } }]
);

const galleryItemSchema = new Schema(
  {
    mediaId: { type: String, required: true },
    caption: { type: String, default: '' },
  },
  { _id: false }
);

export const PublicSiteModel = strictModel('PublicSiteConfig', 'public_site_configs', {
  tagline: { type: String, default: '' },
  taglineUr: { type: String, default: '' },
  aboutText: { type: String, default: '' },
  aboutTextUr: { type: String, default: '' },
  primaryColor: { type: String, default: '#0B4F3F' },
  secondaryColor: { type: String, default: '#1E293B' },
  heroImageUrl: { type: String, default: '' },
  heroMediaId: { type: String, default: '' },
  programs: { type: [String], default: [] },
  activities: { type: [String], default: [] },
  gallery: { type: [galleryItemSchema], default: [] },
  contactHours: { type: String, default: '' },
  showToppers: { type: Boolean, default: true },
  showStaff: { type: Boolean, default: true },
});

export const InvoiceModel = strictModel(
  'Invoice',
  'invoices',
  {
    schoolName: { type: String, default: '' },
    invoiceNumber: { type: String, required: true },
    month: { type: String, required: true, index: true },
    amountPkr: { type: Number, required: true, min: 0 },
    paidPkr: { type: Number, default: 0, min: 0 },
    discountPkr: { type: Number, default: 0, min: 0 },
    dueDate: { type: String, default: '' },
    graceEndDate: { type: String, default: '' },
    status: {
      type: String,
      enum: ['unpaid', 'partial', 'paid', 'overdue', 'waived', 'voided'],
      default: 'unpaid',
      index: true,
    },
    actionReason: { type: String, default: '' },
    actionBy: { type: String, default: '' },
    actionAt: { type: String, default: '' },
  },
  [
    // Compound unique index preventing duplicate monthly invoices across multiple server instances
    {
      spec: { schoolId: 1, month: 1 },
      options: { unique: true, partialFilterExpression: { status: { $ne: 'voided' } } },
    },
    { spec: { schoolId: 1, status: 1, createdAt: -1 } },
  ]
);

export const LedgerEntryModel = strictModel(
  'LedgerEntry',
  'ledger_entries',
  {
    schoolName: { type: String, default: '' },
    invoiceId: { type: String, default: '' },
    type: {
      type: String,
      enum: ['invoice', 'payment', 'discount', 'adjustment', 'refund', 'waive', 'void'],
      required: true,
    },
    amountPkr: { type: Number, required: true, min: 0 },
    method: { type: String, default: '' },
    referenceNo: { type: String, default: '' },
    receiptNumber: { type: String, default: '' },
    notes: { type: String, default: '' },
    recordedBy: { type: String, default: '' },
    month: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

export const ReminderLogModel = strictModel(
  'ReminderLog',
  'reminder_logs',
  {
    schoolName: { type: String, default: '' },
    channel: { type: String, enum: ['whatsapp', 'sms', 'email'], required: true },
    recipient: { type: String, default: '' },
    subject: { type: String, default: '' },
    message: { type: String, default: '' },
    status: { type: String, default: 'queued_missing_provider' },
    providerNote: { type: String, default: '' },
    sentBy: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

export const AuditLogModel = strictModel(
  'AuditLog',
  'audit_logs',
  {
    actorRole: { type: String, default: '' },
    actorId: { type: String, default: '' },
    actorName: { type: String, default: '' },
    action: { type: String, required: true, index: true },
    target: { type: String, default: '' },
    details: { type: String, default: '' },
    ip: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, createdAt: -1 } }]
);

export const MediaFileModel = strictModel(
  'MediaFile',
  'media_files',
  {
    kind: { type: String, default: '' },
    storageDriver: { type: String, enum: ['local', 's3'], default: 'local' },
    visibility: { type: String, enum: ['public', 'private'], required: true },
    filePath: { type: String, required: true },
    mime: { type: String, default: 'application/octet-stream' },
    size: { type: Number, default: 0, min: 0 },
    sha256: { type: String, default: '' },
  },
  [{ spec: { schoolId: 1, kind: 1 } }]
);

export const BackupSnapshotModel = strictModel('BackupSnapshot', 'backup_snapshots', {
  label: { type: String, default: '' },
  createdBy: { type: String, default: '' },
  schemaVersion: { type: Number, default: 2 },
  snapshotJson: { type: String, required: true },
});

export const JobLogModel = strictModel('JobLog', 'job_logs', {
  jobName: { type: String, required: true, index: true },
  driver: { type: String, enum: ['bullmq', 'local'], default: 'local' },
  status: { type: String, enum: ['completed', 'failed', 'running'], required: true },
  summary: { type: String, default: '' },
  error: { type: String, default: '' },
  finishedAt: { type: String, default: '' },
});

export const MODEL_MAP: Record<string, Model<Record<string, unknown>>> = {
  developer_accounts: DeveloperAccountModel,
  schools: SchoolModel,
  sessions: SessionModel,
  rate_limits: RateLimitModel,
  password_resets: PasswordResetModel,
  school_users: UserAccountModel,
  agreements: AgreementModel,
  students: StudentModel,
  staff: StaffModel,
  attendance: AttendanceModel,
  fee_challans: FeeChallanModel,
  payroll: PayrollModel,
  exams: ExamModel,
  exam_results: ExamResultModel,
  homework: HomeworkModel,
  timetable: TimetableModel,
  certificates: CertificateModel,
  admission_applications: AdmissionAppModel,
  public_site_configs: PublicSiteModel,
  invoices: InvoiceModel,
  ledger_entries: LedgerEntryModel,
  reminder_logs: ReminderLogModel,
  audit_logs: AuditLogModel,
  media_files: MediaFileModel,
  backup_snapshots: BackupSnapshotModel,
  job_logs: JobLogModel,
};
