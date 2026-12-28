import mongoose, { Schema, type Model } from 'mongoose';

const developerAccountSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'developer_accounts', versionKey: false }
);

const schoolSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    schoolCode: { type: String, required: true, unique: true, index: true },
    slug: { type: String, required: true, unique: true, index: true },
    pinHash: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    ownerName: { type: String, required: true, trim: true },
    primaryMobile: { type: String, required: true, trim: true },
    secondaryMobile: { type: String, default: '' },
    email: { type: String, required: true, lowercase: true, trim: true },
    academicSession: { type: String, required: true },
    classes: { type: [String], default: [] },
    sections: { type: [String], default: [] },
    facilities: { type: [String], default: [] },
    enabledModules: { type: [String], default: [] },
    monthlyFeePkr: { type: Number, required: true, min: 0 },
    paymentDueDay: { type: Number, required: true, min: 1, max: 28 },
    gracePeriodDays: { type: Number, required: true, min: 0, max: 60 },
    status: {
      type: String,
      enum: ['pending_agreement', 'active', 'overdue', 'suspended'],
      default: 'pending_agreement',
      index: true,
    },
    logoMediaId: { type: String, default: '' },
    cnicFrontMediaId: { type: String, default: '' },
    cnicBackMediaId: { type: String, default: '' },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'schools', versionKey: false }
);

const sessionSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true }, // tokenHash for O(1) lookup
    tokenHash: { type: String, required: true, index: true },
    refreshTokenHash: { type: String, default: '', index: true },
    tokenScope: { type: String, enum: ['developer', 'school'], required: true },
    userId: { type: String, required: true, index: true },
    role: {
      type: String,
      enum: ['DEVELOPER', 'SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT'],
      required: true,
    },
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
  { collection: 'sessions', versionKey: false }
);

const rateLimitSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    count: { type: Number, required: true, min: 0 },
    resetAt: { type: Number, required: true, index: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: 'rate_limits', versionKey: false }
);

const tenantBase = () => ({
  id: { type: String, required: true, unique: true, index: true },
  schoolId: { type: String, required: true, index: true },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true },
});

const schoolUserSchema = new Schema(
  {
    ...tenantBase(),
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: {
      type: String,
      enum: ['SCHOOL_ADMIN', 'TEACHER', 'ACCOUNTANT', 'PARENT', 'STUDENT'],
      required: true,
    },
    permissions: { type: [String], default: [] },
    linkedStudentIds: { type: [String], default: [] },
    assignedClasses: { type: [String], default: [] },
    active: { type: Boolean, default: true },
  },
  { collection: 'school_users', versionKey: false, strict: false }
);
schoolUserSchema.index({ schoolId: 1, email: 1 }, { unique: true });

const makeTenantModel = (name: string, collectionName: string, extraFields: Record<string, unknown> = {}) => {
  if (mongoose.models[name]) return mongoose.models[name] as Model<Record<string, unknown>>;
  const schema = new Schema(
    { ...tenantBase(), ...extraFields },
    { collection: collectionName, versionKey: false, strict: false }
  );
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
export const UserAccountModel =
  (mongoose.models.UserAccount as Model<Record<string, unknown>>) ||
  mongoose.model('UserAccount', schoolUserSchema);

export const AgreementModel = makeTenantModel('Agreement', 'agreements', {
  agreementNumber: { type: String, required: true },
  status: { type: String, enum: ['draft', 'signed'], default: 'signed' },
});
export const StudentModel = makeTenantModel('Student', 'students', {
  name: { type: String, required: true },
  rollNumber: { type: String, required: true },
  className: { type: String, required: true },
});
export const StaffModel = makeTenantModel('Staff', 'staff', {
  name: { type: String, required: true },
  designation: { type: String, required: true },
});
export const AttendanceModel = makeTenantModel('Attendance', 'attendance', {
  studentId: { type: String, required: true },
  date: { type: String, required: true },
  status: { type: String, enum: ['present', 'absent', 'late', 'leave'], required: true },
});
export const FeeChallanModel = makeTenantModel('FeeChallan', 'fee_challans', {
  studentId: { type: String, required: true },
  totalAmount: { type: Number, required: true, min: 0 },
  paidAmount: { type: Number, default: 0, min: 0 },
});
export const PayrollModel = makeTenantModel('Payroll', 'payroll', {
  staffId: { type: String, required: true },
  netSalary: { type: Number, required: true, min: 0 },
});
export const ExamModel = makeTenantModel('Exam', 'exams', {
  title: { type: String, required: true },
});
export const ExamResultModel = makeTenantModel('ExamResult', 'exam_results', {
  examId: { type: String, required: true },
  studentId: { type: String, required: true },
});
export const HomeworkModel = makeTenantModel('Homework', 'homework', {
  className: { type: String, required: true },
  title: { type: String, required: true },
});
export const TimetableModel = makeTenantModel('Timetable', 'timetable', {
  className: { type: String, required: true },
  day: { type: String, required: true },
});
export const CertificateModel = makeTenantModel('Certificate', 'certificates', {
  studentId: { type: String, required: true },
  type: { type: String, required: true },
});
export const AdmissionAppModel = makeTenantModel('AdmissionApplication', 'admission_applications', {
  studentName: { type: String, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'enrolled'], default: 'pending' },
});
export const PublicSiteModel = makeTenantModel('PublicSiteConfig', 'public_site_configs');
export const InvoiceModel = makeTenantModel('Invoice', 'invoices', {
  invoiceNumber: { type: String, required: true },
  amountPkr: { type: Number, required: true, min: 0 },
});
export const LedgerEntryModel = makeTenantModel('LedgerEntry', 'ledger_entries', {
  type: { type: String, enum: ['invoice', 'payment', 'discount', 'adjustment', 'refund'], required: true },
  amountPkr: { type: Number, required: true, min: 0 },
});
export const ReminderLogModel = makeTenantModel('ReminderLog', 'reminder_logs', {
  channel: { type: String, enum: ['whatsapp', 'sms', 'email'], required: true },
});
export const AuditLogModel = makeTenantModel('AuditLog', 'audit_logs', {
  action: { type: String, required: true },
});
export const MediaFileModel = makeTenantModel('MediaFile', 'media_files', {
  visibility: { type: String, enum: ['public', 'private'], required: true },
  filePath: { type: String, required: true },
});

export const MODEL_MAP: Record<string, Model<Record<string, unknown>>> = {
  developer_accounts: DeveloperAccountModel,
  schools: SchoolModel,
  sessions: SessionModel,
  rate_limits: RateLimitModel,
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
};
