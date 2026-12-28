import path from 'node:path';
import crypto from 'node:crypto';

export const APP_NAME = 'EdVance Pakistan';
export const APP_TAGLINE = 'Next-Gen School & Institute ERP';
export const PORT = Number(process.env.PORT_OVERRIDE || process.env.DEFAULT_APP_PORT || 3000);
export const DATA_DIR = path.resolve(process.cwd(), '.data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const SQLITE_PATH = path.resolve(DATA_DIR, 'edvance.sqlite');

// Read signing secret from environment; fall back to an ephemeral in-memory random key (never hardcoded).
export const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
export const MONGODB_URI = (process.env.MONGODB_URI || '').trim();
export const REDIS_URL = (process.env.REDIS_URL || '').trim();

export const DEVELOPER_ENV_EMAIL = (process.env.DEVELOPER_ADMIN_EMAIL || '').trim().toLowerCase();
export const DEVELOPER_ENV_PASSWORD = process.env.DEVELOPER_ADMIN_PASSWORD || '';

export const SESSION_TTL_HOURS = 12;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export const ERP_MODULES = [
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
] as const;

export type ErpModuleKey = (typeof ERP_MODULES)[number]['key'];

export const ALL_MODULE_KEYS: ErpModuleKey[] = ERP_MODULES.map((m) => m.key);

export type SchoolStatus = 'pending_agreement' | 'active' | 'overdue' | 'suspended';

export type UserRole =
  | 'DEVELOPER'
  | 'SCHOOL_ADMIN'
  | 'TEACHER'
  | 'ACCOUNTANT'
  | 'PARENT'
  | 'STUDENT';

export const INTEGRATION_STATUS = {
  mongodbConfigured: Boolean(MONGODB_URI),
  redisConfigured: Boolean(REDIS_URL),
  smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  whatsappConfigured: Boolean(process.env.WHATSAPP_API_URL && process.env.WHATSAPP_API_TOKEN),
  smsConfigured: Boolean(process.env.SMS_API_URL && process.env.SMS_API_KEY),
  paymentGatewayConfigured: Boolean(process.env.PAYMENT_GATEWAY_PROVIDER && process.env.PAYMENT_GATEWAY_SECRET),
};
