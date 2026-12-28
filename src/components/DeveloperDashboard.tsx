import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  Archive,
  Building2,
  ClipboardList,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileSignature,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  apiRequest,
  downloadAuthorizedFile,
  fetchAuthorizedBlobUrl,
  setDeveloperToken,
} from '../lib/api';
import {
  DEFAULT_ERP_MODULES,
  formatPkr,
  INSTITUTION_TYPE_OPTIONS,
  STATUS_LABELS,
  type AuthUser,
  type ClassConfigItem,
  type DeveloperAdminRole,
  type InstitutionType,
  type SchoolSummary,
} from '../lib/types';
import { ClassConfigBuilder } from './ClassConfigBuilder';
import { SignaturePad } from './SignaturePad';

interface DeveloperDashboardProps {
  user: AuthUser;
  onLogout: () => void;
  onOpenSchoolSite: (slug: string) => void;
}

type DevTab = 'overview' | 'schools' | 'register' | 'agreements' | 'ledger' | 'reminders' | 'admins' | 'audit';

interface PaginationMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface AdminAccountItem {
  id: string;
  name: string;
  email: string;
  adminRole: DeveloperAdminRole;
  active: boolean;
  totpEnabled: boolean;
  createdAt: string;
}

interface OverviewResponse {
  metrics: {
    totalSchools: number;
    activeSchools: number;
    pendingAgreement: number;
    overdueSchools: number;
    suspendedSchools: number;
    archivedSchools?: number;
    signedAgreements: number;
    monthlyRecurringPkr: number;
    totalReceivedPkr: number;
    totalRefundsPkr: number;
    totalDiscountsPkr: number;
    totalOutstandingPkr: number;
    remindersLogged: number;
  };
  revenueSeries: Array<{ month: string; billed: number; collected: number }>;
  yearlySeries?: Array<{ year: string; billed: number; collected: number }>;
  database: { activeBackend: string; mongoConnected: boolean; mongodbUriConfigured: boolean };
  queue?: { mode: string; redisConfigured: boolean; connected: boolean };
  integrations: Record<string, boolean>;
}

interface InvoiceItem {
  id: string;
  schoolId: string;
  schoolName: string;
  invoiceNumber: string;
  month: string;
  amountPkr: number;
  paidPkr: number;
  discountPkr: number;
  dueDate: string;
  graceEndDate: string;
  status: string;
}

interface LedgerItem {
  id: string;
  schoolId: string;
  schoolName: string;
  type: string;
  amountPkr: number;
  method?: string;
  referenceNo?: string;
  receiptNumber?: string;
  notes: string;
  recordedBy: string;
  createdAt: string;
}

interface ReminderItem {
  id: string;
  schoolName: string;
  channel: string;
  recipient: string;
  subject: string;
  status: string;
  providerNote: string;
  createdAt: string;
}

interface AuditItem {
  id: string;
  actorRole: string;
  actorName: string;
  action: string;
  target: string;
  details: string;
  createdAt: string;
}

interface SchoolDetail {
  school: SchoolSummary;
  adminAccount?: {
    id: string;
    name: string;
    username: string;
    email: string;
    primaryMobile: string;
    secondaryMobile: string;
    active: boolean;
    mustChangePassword: boolean;
    activatedAt: string;
  } | null;
  classStudentCounts?: Record<string, number>;
  agreements: Array<{
    id: string;
    agreementNumber: string;
    signerName: string;
    signedAt: string;
    monthlyFeePkr: number;
    documentHash: string;
    status: string;
    hasPdf: boolean;
  }>;
  invoices: InvoiceItem[];
  ledger: LedgerItem[];
  counts: { students: number; staff: number };
}

export const DeveloperDashboard: React.FC<DeveloperDashboardProps> = ({
  user,
  onLogout,
  onOpenSchoolSite,
}) => {
  const [tab, setTab] = useState<DevTab>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [schools, setSchools] = useState<SchoolSummary[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [ledger, setLedger] = useState<LedgerItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditItem[]>([]);
  const [selectedSchool, setSelectedSchool] = useState<SchoolDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState<'en' | 'ur'>('en');
  const isUr = lang === 'ur';
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // One-time plain PIN modal
  const [oneTimePin, setOneTimePin] = useState<{
    schoolCode: string;
    adminUsername?: string;
    adminEmail?: string;
    plainPin: string;
    tempPassword?: string;
    pinExpiresAt?: string;
    notice: string;
  } | null>(null);

  // Edit classes modal state
  const [editClassesModal, setEditClassesModal] = useState<{
    schoolId: string;
    schoolName: string;
    institutionType: InstitutionType;
    classConfigs: ClassConfigItem[];
    studentCounts: Record<string, number>;
  } | null>(null);

  // Rotate PIN options modal state
  const [rotatePinModal, setRotatePinModal] = useState<{
    schoolId: string;
    schoolName: string;
    expiresInHours: string;
    customPin: string;
  } | null>(null);

  // Private CNIC preview modal
  const [docPreview, setDocPreview] = useState<{ title: string; url: string } | null>(null);

  // Edit school details modal/panel
  const [editSchool, setEditSchool] = useState<{
    id: string;
    institutionType: InstitutionType;
    name: string;
    city: string;
    ownerName: string;
    primaryMobile: string;
    secondaryMobile: string;
    email: string;
    monthlyFeePkr: string;
    paymentDueDay: string;
    gracePeriodDays: string;
  } | null>(null);

  // Developer password change modal
  const [pwModal, setPwModal] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

  // 2FA security modal
  const [twoFaModal, setTwoFaModal] = useState(false);
  const [totpEnabled, setTotpEnabled] = useState(Boolean(user.totpEnabled));
  const [twoFaSetup, setTwoFaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [twoFaPassword, setTwoFaPassword] = useState('');

  // Multi-admin management (SUPER_ADMIN only)
  const isSuperAdmin = !user.adminRole || user.adminRole === 'SUPER_ADMIN';
  const canBill = isSuperAdmin || user.adminRole === 'BILLING_ADMIN';
  const canRotatePin = isSuperAdmin || user.adminRole === 'SUPPORT_ADMIN';
  const [admins, setAdmins] = useState<AdminAccountItem[]>([]);
  const [newAdmin, setNewAdmin] = useState<{
    name: string;
    email: string;
    password: string;
    adminRole: DeveloperAdminRole;
  }>({ name: '', email: '', password: '', adminRole: 'BILLING_ADMIN' });

  // Reason modal for Invoice Waive/Void & School Archive/Unarchive
  const [reasonModal, setReasonModal] = useState<{
    kind: 'waive' | 'void' | 'archive' | 'unarchive';
    id: string;
    title: string;
    hint: string;
    reason: string;
  } | null>(null);

  // Server-side pagination & search states
  const [schoolSearch, setSchoolSearch] = useState('');
  const [schoolStatusFilter, setSchoolStatusFilter] = useState('');
  const [schoolPage, setSchoolPage] = useState(1);
  const [schoolPagination, setSchoolPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState('');
  const [ledgerPage, setLedgerPage] = useState(1);
  const [invPagination, setInvPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 20, totalPages: 1 });

  const [jobsInfo, setJobsInfo] = useState<{
    queue?: { mode: string; redisConfigured: boolean; connected: boolean };
    logs: Array<{ id: string; jobName: string; status: string; message?: string; createdAt: string }>;
  } | null>(null);

  // Audit log filters & pagination
  const [auditSearch, setAuditSearch] = useState('');
  const [auditSchoolId, setAuditSchoolId] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditPagination, setAuditPagination] = useState<PaginationMeta>({ total: 0, page: 1, pageSize: 25, totalPages: 1 });

  // Registration form state
  const [regForm, setRegForm] = useState({
    institutionType: 'school' as InstitutionType,
    name: '',
    city: '',
    address: '',
    ownerName: '',
    primaryMobile: '',
    secondaryMobile: '',
    email: '',
    academicSession: '2026-2027',
    facilities: 'Science Lab, Computer Lab, Library',
    monthlyFeePkr: '8000',
    paymentDueDay: '5',
    gracePeriodDays: '10',
    enabledModules: DEFAULT_ERP_MODULES.map((m) => m.key),
    // Dedicated School Admin setup
    adminFullName: '',
    adminUsername: '',
    adminEmail: '',
    adminPrimaryMobile: '',
    adminSecondaryMobile: '',
    adminInitialPassword: '',
    pinMode: 'auto' as 'auto' | 'manual',
    customPin: '',
    pinExpiryHours: '48',
  });
  const [regClassConfigs, setRegClassConfigs] = useState<ClassConfigItem[]>([]);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [cnicFrontFile, setCnicFrontFile] = useState<File | null>(null);
  const [cnicBackFile, setCnicBackFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Agreement signature state
  const [agrSchoolId, setAgrSchoolId] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [agrNotes, setAgrNotes] = useState('');

  // Ledger tx state
  const [ledgerSchoolFilter, setLedgerSchoolFilter] = useState('');
  const [txForm, setTxForm] = useState({
    schoolId: '',
    invoiceId: '',
    type: 'payment' as 'payment' | 'discount' | 'adjustment' | 'refund',
    amountPkr: '',
    method: 'Bank Transfer / JazzCash / EasyPaisa',
    referenceNo: '',
    notes: '',
  });
  const [invoiceMonth, setInvoiceMonth] = useState(new Date().toISOString().slice(0, 7));

  // Reminder state
  const [remForm, setRemForm] = useState({
    schoolId: '',
    channel: 'whatsapp' as 'whatsapp' | 'sms' | 'email',
    subject: 'Monthly Subscription Reminder',
    message: 'Respected School Administration, your EdVance Pakistan monthly subscription invoice is due. Please clear dues within the grace period to avoid service interruption.',
  });

  const notify = (type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  };

  const loadAdmins = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const res = await apiRequest<{ admins: AdminAccountItem[] }>('/api/developer/admins', { scope: 'developer' });
      setAdmins(res.admins || []);
    } catch {
      // non-fatal
    }
  }, [isSuperAdmin]);

  const loadSchoolsPage = useCallback(async (page = schoolPage, search = schoolSearch, status = schoolStatusFilter) => {
    const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (search.trim()) qs.set('search', search.trim());
    if (status) qs.set('status', status);
    const sc = await apiRequest<{ schools: SchoolSummary[]; pagination?: PaginationMeta }>(
      `/api/developer/schools?${qs.toString()}`,
      { scope: 'developer' }
    );
    setSchools(sc.schools || []);
    if (sc.pagination) setSchoolPagination(sc.pagination);
    return sc.schools || [];
  }, [schoolPage, schoolSearch, schoolStatusFilter]);

  const loadLedgerPage = useCallback(
    async (page = ledgerPage, schoolId = ledgerSchoolFilter, search = ledgerSearch, status = ledgerStatusFilter) => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (schoolId) qs.set('schoolId', schoolId);
      if (search.trim()) qs.set('search', search.trim());
      if (status) qs.set('status', status);
      const lg = await apiRequest<{
        invoices: InvoiceItem[];
        entries: LedgerItem[];
        invoicesPagination?: PaginationMeta;
      }>(`/api/developer/ledger?${qs.toString()}`, { scope: 'developer' });
      setInvoices(lg.invoices || []);
      setLedger(lg.entries || []);
      if (lg.invoicesPagination) setInvPagination(lg.invoicesPagination);
    },
    [ledgerPage, ledgerSchoolFilter, ledgerSearch, ledgerStatusFilter]
  );

  const loadAuditPage = useCallback(
    async (page = auditPage, search = auditSearch, schoolId = auditSchoolId, from = auditFrom, to = auditTo) => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (schoolId) qs.set('schoolId', schoolId);
      if (search.trim()) qs.set('search', search.trim());
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      const au = await apiRequest<{ logs: AuditItem[]; pagination?: PaginationMeta }>(
        `/api/developer/audit-logs?${qs.toString()}`,
        { scope: 'developer' }
      );
      setAuditLogs(au.logs || []);
      if (au.pagination) setAuditPagination(au.pagination);
    },
    [auditPage, auditSearch, auditSchoolId, auditFrom, auditTo]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, scList, , rm, , jb] = await Promise.all([
        apiRequest<OverviewResponse>('/api/developer/overview', { scope: 'developer' }),
        loadSchoolsPage(schoolPage, schoolSearch, schoolStatusFilter),
        loadLedgerPage(ledgerPage, ledgerSchoolFilter, ledgerSearch, ledgerStatusFilter),
        apiRequest<{ reminders: ReminderItem[] }>('/api/developer/reminders', { scope: 'developer' }),
        loadAuditPage(auditPage, auditSearch, auditSchoolId, auditFrom, auditTo),
        apiRequest<{
          queue?: { mode: string; redisConfigured: boolean; connected: boolean };
          logs: Array<{ id: string; jobName: string; status: string; message?: string; createdAt: string }>;
        }>('/api/developer/jobs/status', { scope: 'developer' }).catch(() => null),
      ]);
      setOverview(ov);
      setReminders(rm.reminders || []);
      if (jb) setJobsInfo(jb);
      if (isSuperAdmin) await loadAdmins();
      if (scList.length > 0 && !agrSchoolId) {
        setAgrSchoolId(scList[0].id);
        setSignerName(scList[0].ownerName);
        setTxForm((p) => ({ ...p, schoolId: p.schoolId || scList[0].id }));
        setRemForm((p) => ({ ...p, schoolId: p.schoolId || scList[0].id }));
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [
    agrSchoolId,
    auditFrom,
    auditPage,
    auditSchoolId,
    auditSearch,
    auditTo,
    isSuperAdmin,
    ledgerPage,
    ledgerSchoolFilter,
    ledgerSearch,
    ledgerStatusFilter,
    loadAdmins,
    loadAuditPage,
    loadLedgerPage,
    loadSchoolsPage,
    schoolPage,
    schoolSearch,
    schoolStatusFilter,
  ]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openSchoolDetail = async (id: string) => {
    try {
      const detail = await apiRequest<SchoolDetail>(`/api/developer/schools/${id}`, {
        scope: 'developer',
      });
      setSelectedSchool(detail);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Unable to load school details.');
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', scope: 'developer' });
    } catch {
      // ignore network error on logout
    }
    setDeveloperToken(null);
    onLogout();
  };

  const handleRegisterSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (regClassConfigs.filter((c) => c.enabled).length === 0) {
      notify('err', 'Please select or add at least one active class before registering.');
      return;
    }
    if (regForm.pinMode === 'manual' && !/^\d{8}$/.test(regForm.customPin)) {
      notify('err', 'Custom activation PIN must be exactly 8 digits.');
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(regForm).forEach(([k, v]) => {
        if (k === 'enabledModules') {
          fd.append(k, JSON.stringify(v));
        } else if (k === 'customPin' && regForm.pinMode !== 'manual') {
          return;
        } else if (k === 'adminInitialPassword' && !String(v).trim()) {
          return;
        } else {
          fd.append(k, String(v));
        }
      });
      fd.append('classConfigs', JSON.stringify(regClassConfigs));
      if (logoFile) fd.append('logo', logoFile);
      if (cnicFrontFile) fd.append('cnicFront', cnicFrontFile);
      if (cnicBackFile) fd.append('cnicBack', cnicBackFile);

      const res = await apiRequest<{
        school: SchoolSummary;
        oneTimeCredentials: {
          schoolCode: string;
          adminUsername?: string;
          adminEmail?: string;
          plainPin: string;
          tempPassword?: string;
          pinExpiresAt?: string;
          notice: string;
        };
      }>('/api/developer/schools', {
        method: 'POST',
        body: fd,
        scope: 'developer',
        isFormData: true,
      });

      setOneTimePin(res.oneTimeCredentials);
      notify('ok', `${res.school.name} registered successfully.`);
      setRegForm((p) => ({
        ...p,
        name: '',
        city: '',
        address: '',
        ownerName: '',
        primaryMobile: '',
        secondaryMobile: '',
        email: '',
        adminFullName: '',
        adminUsername: '',
        adminEmail: '',
        adminPrimaryMobile: '',
        adminSecondaryMobile: '',
        adminInitialPassword: '',
        customPin: '',
        pinMode: 'auto',
      }));
      setRegClassConfigs([]);
      setLogoFile(null);
      setCnicFrontFile(null);
      setCnicBackFile(null);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleModule = async (school: SchoolSummary, moduleKey: string) => {
    const exists = school.enabledModules.includes(moduleKey);
    const next = exists
      ? school.enabledModules.filter((m) => m !== moduleKey)
      : [...school.enabledModules, moduleKey];
    try {
      await apiRequest(`/api/developer/schools/${school.id}`, {
        method: 'PATCH',
        body: { enabledModules: next },
        scope: 'developer',
      });
      notify('ok', `Module "${moduleKey}" ${exists ? 'disabled' : 'enabled'}.`);
      await openSchoolDetail(school.id);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update module.');
    }
  };

  const updateSchoolStatus = async (school: SchoolSummary, status: SchoolSummary['status']) => {
    try {
      await apiRequest(`/api/developer/schools/${school.id}`, {
        method: 'PATCH',
        body: { status },
        scope: 'developer',
      });
      notify('ok', `School status changed to ${STATUS_LABELS[status]?.label || status}.`);
      await openSchoolDetail(school.id);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to change status.');
    }
  };

  const handleRotatePin = async (schoolId: string, expiresInHours = 48, customPin = '') => {
    try {
      const body: Record<string, unknown> = { expiresInHours };
      if (customPin.trim()) body.customPin = customPin.trim();
      const res = await apiRequest<{
        oneTimeCredentials: {
          schoolCode: string;
          adminUsername?: string;
          adminEmail?: string;
          plainPin: string;
          pinExpiresAt?: string;
          notice: string;
        };
      }>(`/api/developer/schools/${schoolId}/rotate-pin`, {
        method: 'POST',
        body,
        scope: 'developer',
      });
      setRotatePinModal(null);
      setOneTimePin(res.oneTimeCredentials);
      await openSchoolDetail(schoolId);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'PIN rotation failed.');
    }
  };

  const handleRevokePin = async (schoolId: string) => {
    try {
      await apiRequest(`/api/developer/schools/${schoolId}/revoke-pin`, {
        method: 'POST',
        body: { reason: 'Revoked from Developer School Details panel.' },
        scope: 'developer',
      });
      notify('ok', 'Activation PIN revoked and active school sessions cleared.');
      await openSchoolDetail(schoolId);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to revoke PIN.');
    }
  };

  const viewPrivateDoc = async (schoolId: string, docType: 'cnic-front' | 'cnic-back', title: string) => {
    try {
      const url = await fetchAuthorizedBlobUrl(
        `/api/developer/schools/${schoolId}/documents/${docType}`,
        'developer'
      );
      setDocPreview({ title, url });
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Unable to open private document.');
    }
  };

  const handleSignAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agrSchoolId || !signatureDataUrl) {
      notify('err', 'Select a school and draw the signature before generating the PDF.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ agreement: { id: string; agreementNumber: string } }>(
        `/api/developer/schools/${agrSchoolId}/agreements/sign`,
        {
          method: 'POST',
          body: { signerName, signatureDataUrl, customNotes: agrNotes },
          scope: 'developer',
        }
      );
      notify('ok', `Agreement ${res.agreement.agreementNumber} signed and PDF preserved.`);
      setSignatureDataUrl('');
      setAgrNotes('');
      await loadAll();
      await openSchoolDetail(agrSchoolId);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to sign agreement.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateInvoices = async () => {
    try {
      const res = await apiRequest<{ generatedCount: number }>(
        '/api/developer/billing/generate-monthly',
        { method: 'POST', body: { month: invoiceMonth }, scope: 'developer' }
      );
      notify('ok', `Generated ${res.generatedCount} invoice(s) for ${invoiceMonth}.`);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to generate invoices.');
    }
  };

  const handleCheckOverdue = async () => {
    try {
      const res = await apiRequest<{ markedOverdue: number; suspendedCount: number }>(
        '/api/developer/billing/check-overdue',
        { method: 'POST', scope: 'developer' }
      );
      notify(
        'ok',
        `Checked overdue invoices: ${res.markedOverdue} overdue, ${res.suspendedCount} auto-suspended (data retained).`
      );
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Overdue check failed.');
    }
  };

  const handleRecordLedgerTx = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/developer/ledger/entry', {
        method: 'POST',
        body: {
          ...txForm,
          amountPkr: Number(txForm.amountPkr),
          invoiceId: txForm.invoiceId || undefined,
        },
        scope: 'developer',
      });
      notify('ok', 'Ledger transaction recorded successfully.');
      setTxForm((p) => ({ ...p, amountPkr: '', referenceNo: '', notes: '', invoiceId: '' }));
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Transaction failed.');
    }
  };

  const handleSendReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ reminder: ReminderItem }>('/api/developer/reminders/send', {
        method: 'POST',
        body: remForm,
        scope: 'developer',
      });
      notify(
        'ok',
        res.reminder.status === 'sent'
          ? 'Reminder sent.'
          : 'Reminder queued locally (configure provider API secrets in .env for live dispatch).'
      );
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to send reminder.');
    }
  };

  const navItems: Array<{ key: DevTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'overview', label: isUr ? 'جائزہ' : 'Overview', icon: LayoutDashboard },
    { key: 'schools', label: isUr ? 'ادارے / اسکولز' : 'Schools', icon: Building2 },
    { key: 'register', label: isUr ? 'نیا ادارہ رجسٹر کریں' : 'Register School', icon: Plus },
    { key: 'agreements', label: isUr ? 'معاہدے' : 'Agreements', icon: FileSignature },
    { key: 'ledger', label: isUr ? 'مالیاتی لیجر' : 'Financial Ledger', icon: CreditCard },
    { key: 'reminders', label: isUr ? 'یاد دہانیاں' : 'Reminders', icon: MessageSquare },
    ...(isSuperAdmin ? [{ key: 'admins' as DevTab, label: isUr ? 'ٹیم / ایڈمنز' : 'Team / Admins', icon: Users }] : []),
    { key: 'audit', label: isUr ? 'آڈٹ لاگز' : 'Audit Logs', icon: ClipboardList },
  ];

  const handleConfirmReasonAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal) return;
    if (reasonModal.reason.trim().length < 5) {
      notify('err', 'Provide a clear reason (at least 5 characters).');
      return;
    }
    setSubmitting(true);
    try {
      const endpoint =
        reasonModal.kind === 'waive'
          ? `/api/developer/invoices/${reasonModal.id}/waive`
          : reasonModal.kind === 'void'
          ? `/api/developer/invoices/${reasonModal.id}/void`
          : reasonModal.kind === 'archive'
          ? `/api/developer/schools/${reasonModal.id}/archive`
          : `/api/developer/schools/${reasonModal.id}/unarchive`;
      await apiRequest(endpoint, {
        method: 'POST',
        body: { reason: reasonModal.reason.trim() },
        scope: 'developer',
      });
      notify('ok', `${reasonModal.title} completed.`);
      const isSchoolAction = reasonModal.kind === 'archive' || reasonModal.kind === 'unarchive';
      const targetId = reasonModal.id;
      setReasonModal(null);
      await loadAll();
      if (isSchoolAction) await openSchoolDetail(targetId);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredInvoices = invoices;
  const filteredLedger = ledger;

  return (
    <div dir={isUr ? 'rtl' : 'ltr'} className={`min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row ${isUr ? 'font-urdu' : ''}`}>
      {/* Sidebar */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <p className="font-display text-base font-bold text-[#0F172A]">EdVance Pakistan</p>
            <p className="text-[11px] text-slate-500">
              {user.adminRole ? user.adminRole.replace('_', ' ') : 'Developer Console'}
            </p>
          </div>
        </div>
        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#ECF4F1] text-[#0B4F3F]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto p-4 border-t border-slate-200 hidden lg:block space-y-2">
          <p className="text-xs font-medium text-[#0F172A] truncate">{user.name}</p>
          <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          <button
            onClick={() => {
              setTwoFaModal(true);
              setTwoFaSetup(null);
              setTwoFaCode('');
              setTwoFaPassword('');
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B4F3F] border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            2FA Security ({totpEnabled ? 'On' : 'Off'})
          </button>
          <button
            onClick={() => setPwModal(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Change Password
          </button>
          <button
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-500">Developer</span>
            <span className="text-slate-300">/</span>
            <span className="font-semibold text-[#0F172A] truncate">
              {navItems.find((n) => n.key === tab)?.label}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setLang(isUr ? 'en' : 'ur')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B4F3F] bg-[#ECF4F1] border border-[#0B4F3F]/20 rounded-lg hover:bg-[#dcebe6] cursor-pointer"
            >
              {isUr ? 'English' : 'اردو'}
            </button>
            <button
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isUr ? 'تازہ کریں' : 'Refresh'}
            </button>
            <button
              onClick={handleLogout}
              className="lg:hidden px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              {isUr ? 'لاگ آؤٹ' : 'Sign Out'}
            </button>
          </div>
        </header>

        {toast && (
          <div
            className={`mx-6 mt-4 px-4 py-2.5 text-xs font-medium rounded-lg border ${
              toast.type === 'ok'
                ? 'bg-[#ECF4F1] text-[#0B4F3F] border-[#0B4F3F]/20'
                : 'bg-red-50 text-[#B91C1C] border-red-200'
            }`}
          >
            {toast.text}
          </div>
        )}

        <main className="p-6 max-w-[1240px] w-full mx-auto space-y-6">
          {/* OVERVIEW */}
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Registered Schools',
                    value: overview?.metrics.totalSchools ?? 0,
                    sub: `${overview?.metrics.activeSchools ?? 0} active · ${overview?.metrics.suspendedSchools ?? 0} suspended`,
                  },
                  {
                    label: 'Monthly Recurring',
                    value: formatPkr(overview?.metrics.monthlyRecurringPkr ?? 0),
                    sub: `${overview?.metrics.signedAgreements ?? 0} signed agreements`,
                  },
                  {
                    label: 'Payments Received',
                    value: formatPkr(overview?.metrics.totalReceivedPkr ?? 0),
                    sub: `Refunds: ${formatPkr(overview?.metrics.totalRefundsPkr ?? 0)}`,
                  },
                  {
                    label: 'Outstanding Dues',
                    value: formatPkr(overview?.metrics.totalOutstandingPkr ?? 0),
                    sub: `${overview?.metrics.overdueSchools ?? 0} overdue schools`,
                  },
                ].map((stat) => (
                  <div key={stat.label} className="bg-white border border-slate-200 rounded-xl p-5">
                    <p className="text-xs text-slate-500">{stat.label}</p>
                    <p className="font-display text-xl font-bold text-[#0F172A] mt-1 tabular-nums">
                      {loading ? '—' : stat.value}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">{stat.sub}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-base font-semibold text-[#0F172A] mb-1">
                    Monthly Billing vs Collections (PKR)
                  </h2>
                  <p className="text-xs text-slate-500 mb-4">
                    Computed strictly from recorded invoices and verified ledger payments.
                  </p>
                  {overview && overview.revenueSeries.length > 0 ? (
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={overview.revenueSeries}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                          <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar dataKey="billed" name="Billed (PKR)" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="collected" name="Collected (PKR)" fill="#0B4F3F" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="h-56 flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-lg text-center px-4">
                      <p className="text-sm font-medium text-slate-700">No billing history yet</p>
                      <p className="text-xs text-slate-500 mt-1">
                        Register schools and generate monthly invoices to populate revenue analytics.
                      </p>
                    </div>
                  )}
                  {overview?.yearlySeries && overview.yearlySeries.length > 0 && (
                    <div className="mt-5 pt-4 border-t border-slate-100">
                      <p className="text-xs font-semibold text-slate-700 mb-2">Yearly Revenue Summary</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {overview.yearlySeries.map((yr) => (
                          <div key={yr.year} className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
                            <p className="font-mono font-bold text-[#0F172A]">{yr.year}</p>
                            <p className="text-slate-600">Billed: {formatPkr(yr.billed)}</p>
                            <p className="text-[#0B4F3F] font-semibold">Collected: {formatPkr(yr.collected)}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    Runtime &amp; Integration Status
                  </h2>
                  <p className="text-xs text-slate-500">
                    External services remain unmocked until environment secrets are configured.
                  </p>
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2.5 flex justify-between gap-2">
                      <dt className="text-slate-600">Active Database</dt>
                      <dd className="font-mono font-medium text-[#0F172A]">
                        {overview?.database.activeBackend === 'mongodb' ? 'MongoDB' : 'SQLite (.data)'}
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-2">
                      <dt className="text-slate-600">Background Queue</dt>
                      <dd className="font-mono font-medium text-[#0F172A]">
                        {(jobsInfo?.queue?.mode || overview?.queue?.mode) === 'bullmq' ? 'Redis/BullMQ' : 'Local Timer'}
                      </dd>
                    </div>
                    {[
                      ['MongoDB URI', overview?.integrations.mongodbConfigured],
                      ['Redis Queue', overview?.integrations.redisConfigured],
                      ['Cloud Storage (S3/R2)', overview?.integrations.cloudStorageConfigured],
                      ['SMTP / Email API', overview?.integrations.smtpConfigured || overview?.integrations.emailHttpConfigured],
                      ['WhatsApp API', overview?.integrations.whatsappConfigured],
                      ['SMS Gateway', overview?.integrations.smsConfigured],
                      ['Online Payments', overview?.integrations.paymentGatewayConfigured],
                    ].map(([label, ok]) => (
                      <div key={String(label)} className="py-2.5 flex justify-between gap-2">
                        <dt className="text-slate-600">{label}</dt>
                        <dd className={ok ? 'text-[#15803D] font-medium' : 'text-[#B45309] font-medium'}>
                          {ok ? 'Configured' : 'Not configured'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {isSuperAdmin && (
                    <button
                      onClick={async () => {
                        try {
                          const r = await apiRequest<{ removedLocalFiles?: number; removedFiles?: number }>(
                            '/api/developer/storage/cleanup-orphans',
                            { method: 'POST', scope: 'developer' }
                          );
                          notify('ok', `Orphan storage cleanup complete (${r.removedFiles ?? r.removedLocalFiles ?? 0} removed).`);
                        } catch (err) {
                          notify('err', err instanceof Error ? err.message : 'Cleanup failed.');
                        }
                      }}
                      className="w-full py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Clean Orphan Storage Files
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {/* SCHOOLS */}
          {tab === 'schools' && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    Registered Schools ({schoolPagination.total || schools.length})
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      placeholder="Search name, code, city..."
                      value={schoolSearch}
                      onChange={(e) => {
                        setSchoolSearch(e.target.value);
                        setSchoolPage(1);
                      }}
                      className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <select
                      value={schoolStatusFilter}
                      onChange={(e) => {
                        setSchoolStatusFilter(e.target.value);
                        setSchoolPage(1);
                      }}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">All Statuses</option>
                      <option value="active">Active</option>
                      <option value="pending_agreement">Pending Agreement</option>
                      <option value="overdue">Overdue</option>
                      <option value="suspended">Suspended</option>
                      <option value="archived">Archived</option>
                    </select>
                    <button
                      onClick={() => setTab('register')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add School
                    </button>
                  </div>
                </div>
                {schools.length === 0 ? (
                  <div className="p-12 text-center">
                    <p className="text-sm font-medium text-slate-700">No schools matched</p>
                    <button
                      onClick={() => setTab('register')}
                      className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer"
                    >
                      Register First School
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <tr>
                          <th className={`${isUr ? 'text-right' : 'text-left'} px-5 py-3 font-medium`}>{isUr ? 'ادارہ / کوڈ' : 'Institution / Code'}</th>
                          <th className={`${isUr ? 'text-right' : 'text-left'} px-4 py-3 font-medium`}>{isUr ? 'قسم' : 'Type'}</th>
                          <th className={`${isUr ? 'text-right' : 'text-left'} px-4 py-3 font-medium`}>{isUr ? 'مالک / شہر' : 'Owner / City'}</th>
                          <th className={`${isUr ? 'text-left' : 'text-right'} px-4 py-3 font-medium`}>{isUr ? 'ماہانہ فیس' : 'Fee / Mo'}</th>
                          <th className={`${isUr ? 'text-left' : 'text-right'} px-4 py-3 font-medium`}>{isUr ? 'بقایا' : 'Due'}</th>
                          <th className={`${isUr ? 'text-right' : 'text-left'} px-4 py-3 font-medium`}>{isUr ? 'حیثیت / ایکٹیویشن' : 'Status / Activation'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {schools.map((s) => {
                          const st = STATUS_LABELS[s.status] || { label: s.status, colorClass: 'text-slate-600' };
                          const instType = INSTITUTION_TYPE_OPTIONS.find((o) => o.value === (s.institutionType || 'school')) || INSTITUTION_TYPE_OPTIONS[0];
                          const actKey = s.activationStatus || 'pending_activation';
                          const actLabel = STATUS_LABELS[actKey] || { label: actKey.replace(/_/g, ' '), colorClass: 'text-slate-600' };
                          const actBadgeClass =
                            actKey === 'active'
                              ? 'bg-[#ECF4F1] text-[#0B4F3F] border-[#0B4F3F]/20'
                              : actKey === 'pending_activation'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-red-50 text-[#B91C1C] border-red-200';
                          return (
                            <tr
                              key={s.id}
                              onClick={() => openSchoolDetail(s.id)}
                              className="hover:bg-slate-50 cursor-pointer transition-colors"
                            >
                              <td className="px-5 py-3.5">
                                <p className="font-semibold text-[#0F172A]">{s.name}</p>
                                <p className="text-xs font-mono text-slate-500 ltr-force">{s.schoolCode}</p>
                              </td>
                              <td className="px-4 py-3.5">
                                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                                  {isUr ? instType.urdu : instType.label}
                                </span>
                                <p className="text-[10px] text-slate-500 mt-1">
                                  {s.totalClasses ?? s.classes?.length ?? 0} {isUr ? 'کلاسز' : 'cls'} · {s.totalSections ?? s.sections?.length ?? 0} {isUr ? 'سیکشنز' : 'sec'}
                                </p>
                              </td>
                              <td className="px-4 py-3.5 text-xs text-slate-600">
                                <p className="font-medium text-slate-800">{s.ownerName}</p>
                                <p>{s.city}</p>
                              </td>
                              <td className={`${isUr ? 'text-left' : 'text-right'} px-4 py-3.5 font-mono text-xs tabular-nums ltr-force`}>
                                {formatPkr(s.monthlyFeePkr)}
                              </td>
                              <td className={`${isUr ? 'text-left' : 'text-right'} px-4 py-3.5 font-mono text-xs tabular-nums text-[#B91C1C] ltr-force`}>
                                {formatPkr(s.outstandingPkr || 0)}
                              </td>
                              <td className="px-4 py-3.5 space-y-1">
                                <p className={`text-xs font-semibold ${st.colorClass}`}>{st.label}</p>
                                <span className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded border ${actBadgeClass}`}>
                                  {isUr
                                    ? actKey === 'active'
                                      ? 'ایڈمن فعال'
                                      : actKey === 'pending_activation'
                                      ? 'ایکٹیویشن زیر التواء'
                                      : actKey === 'pin_expired'
                                      ? 'پن کی مدت ختم'
                                      : 'پن منسوخ'
                                    : actLabel.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {schoolPagination.totalPages > 1 && (
                      <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                        <span>Page {schoolPagination.page} of {schoolPagination.totalPages} ({schoolPagination.total} total)</span>
                        <div className="flex gap-2">
                          <button
                            disabled={schoolPage <= 1}
                            onClick={() => setSchoolPage((p) => Math.max(1, p - 1))}
                            className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                          >
                            Previous
                          </button>
                          <button
                            disabled={schoolPage >= schoolPagination.totalPages}
                            onClick={() => setSchoolPage((p) => p + 1)}
                            className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* School Detail Inspector */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                {!selectedSchool ? (
                  <p className="text-sm text-slate-500 text-center py-12">
                    Select any registered school to manage modules, CNIC vault, PIN rotation, website, and suspension state.
                  </p>
                ) : (
                  <>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-mono text-slate-500">{selectedSchool.school.schoolCode}</p>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#ECF4F1] text-[#0B4F3F]">
                          {INSTITUTION_TYPE_OPTIONS.find((o) => o.value === selectedSchool.school.institutionType)?.label || 'School'}
                        </span>
                        {selectedSchool.school.activationStatus && (
                          <span
                            className={`text-[11px] font-semibold ${
                              STATUS_LABELS[selectedSchool.school.activationStatus]?.colorClass || 'text-slate-600'
                            }`}
                          >
                            • {STATUS_LABELS[selectedSchool.school.activationStatus]?.label || selectedSchool.school.activationStatus}
                          </span>
                        )}
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#0F172A] mt-0.5">
                        {selectedSchool.school.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {selectedSchool.counts.students} students · {selectedSchool.counts.staff} staff · {selectedSchool.school.totalClasses ?? selectedSchool.school.classes.length} classes · {selectedSchool.school.totalSections ?? 0} sections · Grace {selectedSchool.school.gracePeriodDays}d
                      </p>
                    </div>

                    {/* School Admin Account & PIN Activation Status */}
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs">
                      <p className="font-semibold text-[#0F172A]">School Admin Account &amp; PIN Status</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-slate-600">
                        <div>
                          <span className="text-slate-400">Admin:</span>{' '}
                          <span className="font-medium text-slate-800">
                            {selectedSchool.adminAccount?.name || selectedSchool.school.adminFullName || selectedSchool.school.ownerName}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Username:</span>{' '}
                          <span className="font-mono text-slate-800">
                            {selectedSchool.adminAccount?.username || selectedSchool.school.adminUsername || 'Legacy'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Email:</span>{' '}
                          <span className="text-slate-800">
                            {selectedSchool.adminAccount?.email || selectedSchool.school.adminEmail || selectedSchool.school.email}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Account State:</span>{' '}
                          <span className="font-medium">
                            {selectedSchool.adminAccount?.mustChangePassword || selectedSchool.school.mustChangePinOrPassword
                              ? 'Must Activate / Change Password'
                              : 'Activated'}
                          </span>
                        </div>
                        {selectedSchool.school.pinExpiresAt && (
                          <div className="sm:col-span-2">
                            <span className="text-slate-400">Temp PIN Expiry:</span>{' '}
                            <span className="font-mono text-slate-700">
                              {new Date(selectedSchool.school.pinExpiresAt).toLocaleString()}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {selectedSchool.school.status === 'archived' ? (
                        isSuperAdmin && (
                          <button
                            onClick={() =>
                              setReasonModal({
                                kind: 'unarchive',
                                id: selectedSchool.school.id,
                                title: `Unarchive ${selectedSchool.school.name}`,
                                hint: 'Restores the school from read-only archived status back to its prior status.',
                                reason: '',
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg hover:bg-[#083D30] cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            Unarchive School
                          </button>
                        )
                      ) : (
                        <>
                          {selectedSchool.school.status !== 'suspended' ? (
                            <button
                              onClick={() => updateSchoolStatus(selectedSchool.school, 'suspended')}
                              className="px-3 py-1.5 text-xs font-semibold text-[#B91C1C] border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer"
                            >
                              Suspend School
                            </button>
                          ) : (
                            <button
                              onClick={() => updateSchoolStatus(selectedSchool.school, 'active')}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg hover:bg-[#083D30] cursor-pointer"
                            >
                              Reactivate School
                            </button>
                          )}
                          {isSuperAdmin && (
                            <button
                              onClick={() =>
                                setReasonModal({
                                  kind: 'archive',
                                  id: selectedSchool.school.id,
                                  title: `Archive ${selectedSchool.school.name}`,
                                  hint: 'Revokes active sessions and locks school mutations while preserving all historical data.',
                                  reason: '',
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                            >
                              <Archive className="w-3.5 h-3.5" />
                              Archive
                            </button>
                          )}
                        </>
                      )}
                      {canRotatePin && selectedSchool.school.status !== 'archived' && (
                        <>
                          <button
                            onClick={() =>
                              setRotatePinModal({
                                schoolId: selectedSchool.school.id,
                                schoolName: selectedSchool.school.name,
                                expiresInHours: '48',
                                customPin: '',
                              })
                            }
                            className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            Reset / Regenerate PIN
                          </button>
                          {selectedSchool.school.activationStatus !== 'pin_revoked' && (
                            <button
                              onClick={() => handleRevokePin(selectedSchool.school.id)}
                              className="px-3 py-1.5 text-xs font-medium text-[#B91C1C] border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
                            >
                              Revoke PIN
                            </button>
                          )}
                        </>
                      )}
                      <button
                        onClick={() => onOpenSchoolSite(selectedSchool.school.slug)}
                        className="px-3 py-1.5 text-xs font-medium text-[#0B4F3F] border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer"
                      >
                        Open Website
                      </button>
                      <button
                        onClick={() =>
                          setEditSchool({
                            id: selectedSchool.school.id,
                            institutionType: selectedSchool.school.institutionType || 'school',
                            name: selectedSchool.school.name,
                            city: selectedSchool.school.city,
                            ownerName: selectedSchool.school.ownerName,
                            primaryMobile: selectedSchool.school.primaryMobile,
                            secondaryMobile: selectedSchool.school.secondaryMobile || '',
                            email: selectedSchool.school.email,
                            monthlyFeePkr: String(selectedSchool.school.monthlyFeePkr),
                            paymentDueDay: String(selectedSchool.school.paymentDueDay),
                            gracePeriodDays: String(selectedSchool.school.gracePeriodDays),
                          })
                        }
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        Edit Fee &amp; Details
                      </button>
                    </div>

                    {/* Class & Section Configuration Summary */}
                    <div className="pt-4 border-t border-slate-100 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-[#0F172A]">
                          Classes &amp; Sections ({selectedSchool.school.totalClasses ?? selectedSchool.school.classes.length} active · {selectedSchool.school.totalSections ?? 0} sections)
                        </p>
                        {canRotatePin && (
                          <button
                            onClick={() =>
                              setEditClassesModal({
                                schoolId: selectedSchool.school.id,
                                schoolName: selectedSchool.school.name,
                                institutionType: selectedSchool.school.institutionType || 'school',
                                classConfigs: (selectedSchool.school.classConfigs || []).map((c, idx) => ({
                                  ...c,
                                  order: idx,
                                })),
                                studentCounts: selectedSchool.classStudentCounts || {},
                              })
                            }
                            className="text-xs font-medium text-[#0B4F3F] hover:underline cursor-pointer"
                          >
                            Edit Classes
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                        {(selectedSchool.school.classConfigs || []).map((c) => {
                          const cnt = selectedSchool.classStudentCounts?.[c.name] || 0;
                          return (
                            <div
                              key={c.id}
                              className={`border rounded-md px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 ${
                                c.enabled ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-800 truncate">
                                  {c.name} {!c.enabled && <span className="text-[10px] text-slate-500">(disabled)</span>}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  Sections: {c.sections.length ? c.sections.join(', ') : 'None'}
                                </p>
                              </div>
                              {cnt > 0 && (
                                <span className="text-[10px] font-medium bg-[#ECF4F1] text-[#0B4F3F] px-1.5 py-0.5 rounded shrink-0">
                                  {cnt} std
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Private Owner CNIC Vault & Replacement */}
                    <div className="pt-4 border-t border-slate-100 space-y-3">
                      <p className="text-xs font-semibold text-[#0F172A]">
                        Private Owner CNIC &amp; Logo Vault
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {selectedSchool.school.hasCnicFront ? (
                          <button
                            onClick={() =>
                              viewPrivateDoc(selectedSchool.school.id, 'cnic-front', 'Owner CNIC Front')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Front
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">No front CNIC</span>
                        )}
                        {selectedSchool.school.hasCnicBack ? (
                          <button
                            onClick={() =>
                              viewPrivateDoc(selectedSchool.school.id, 'cnic-back', 'Owner CNIC Back')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View Back
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">No back CNIC</span>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-500">
                          Replace Logo / CNIC (PNG/JPG/WebP)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {(['logo', 'cnicFront', 'cnicBack'] as const).map((fieldKey) => (
                            <label
                              key={fieldKey}
                              className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              Replace {fieldKey === 'logo' ? 'Logo' : fieldKey === 'cnicFront' ? 'CNIC Front' : 'CNIC Back'}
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
                                    fd.append(fieldKey, file);
                                    await apiRequest(
                                      `/api/developer/schools/${selectedSchool.school.id}/documents`,
                                      { method: 'POST', body: fd, scope: 'developer', isFormData: true }
                                    );
                                    notify('ok', 'Document replaced securely.');
                                    await openSchoolDetail(selectedSchool.school.id);
                                    await loadAll();
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Upload failed.');
                                  }
                                }}
                              />
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Signed Agreements */}
                    <div className="pt-4 border-t border-slate-100">
                      <p className="text-xs font-semibold text-[#0F172A] mb-2">
                        Agreements ({selectedSchool.agreements.length})
                      </p>
                      {selectedSchool.agreements.length === 0 ? (
                        <button
                          onClick={() => {
                            setAgrSchoolId(selectedSchool.school.id);
                            setSignerName(selectedSchool.school.ownerName);
                            setTab('agreements');
                          }}
                          className="text-xs font-medium text-[#0B4F3F] hover:underline cursor-pointer"
                        >
                          Sign service agreement →
                        </button>
                      ) : (
                        <div className="space-y-2">
                          {selectedSchool.agreements.map((a) => (
                            <div
                              key={a.id}
                              className="flex items-center justify-between text-xs border border-slate-200 rounded-lg px-3 py-2"
                            >
                              <div>
                                <p className="font-mono font-medium">{a.agreementNumber}</p>
                                <p className="text-slate-500">Signed by {a.signerName}</p>
                              </div>
                              <button
                                onClick={() =>
                                  downloadAuthorizedFile(
                                    `/api/developer/agreements/${a.id}/pdf`,
                                    `${a.agreementNumber}.pdf`,
                                    'developer'
                                  )
                                }
                                className="inline-flex items-center gap-1 text-[#0B4F3F] font-semibold cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                PDF
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Module toggles */}
                    <div className="pt-4 border-t border-slate-100">
                      <p className="text-xs font-semibold text-[#0F172A] mb-2">ERP Module Access</p>
                      <div className="grid grid-cols-1 gap-1.5 max-h-64 overflow-y-auto pr-1">
                        {DEFAULT_ERP_MODULES.map((m) => {
                          const enabled = selectedSchool.school.enabledModules.includes(m.key);
                          return (
                            <label
                              key={m.key}
                              className="flex items-center justify-between text-xs py-1 px-2 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              <span className="text-slate-700">{m.label}</span>
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={() => toggleModule(selectedSchool.school, m.key)}
                                className="accent-[#0B4F3F]"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* REGISTER SCHOOL */}
          {tab === 'register' && (
            <form
              onSubmit={handleRegisterSchool}
              className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-7"
            >
              <div>
                <h2 className="font-display text-xl font-bold text-[#0F172A]">
                  {isUr ? 'نیا تعلیمی ادارہ رجسٹر کریں' : 'Register New Institution'}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {isUr
                    ? 'ادارے کی قسم، کلاسز اور سیکشنز، اسکول ایڈمن اکاؤنٹ، اور عارضی ایکٹیویشن پن (مکمل انکرپٹڈ/ہیشڈ) ترتیب دیں۔'
                    : 'Configure institution type, classes & sections, School Admin account, and expiring temporary activation PIN (stored strictly hashed).'}
                </p>
              </div>

              {/* 1. Institution Type */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#0F172A]">
                  {isUr ? '1. ادارے کی قسم *' : '1. Institution Type *'}
                </label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  {INSTITUTION_TYPE_OPTIONS.map((opt) => {
                    const active = regForm.institutionType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setRegForm((p) => ({ ...p, institutionType: opt.value }))}
                        className={`px-3 py-2.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0B4F3F] text-white border-[#0B4F3F]'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-[#0B4F3F]'
                        }`}
                      >
                        {isUr ? opt.urdu : opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Institution Profile & Billing */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <p className="text-xs font-semibold text-[#0F172A]">
                  {isUr ? '2. ادارے کی تفصیلات اور سبسکرپشن' : '2. Institution Details & Subscription'}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <InputField
                    label={isUr ? 'ادارے کا سرکاری نام *' : 'Official Institution Name *'}
                    value={regForm.name}
                    onChange={(v) => setRegForm({ ...regForm, name: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'شہر *' : 'City *'}
                    value={regForm.city}
                    onChange={(v) => setRegForm({ ...regForm, city: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'تعلیمی سیشن *' : 'Academic Session *'}
                    value={regForm.academicSession}
                    onChange={(v) => setRegForm({ ...regForm, academicSession: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'کیمپس کا پتہ *' : 'Campus Address *'}
                    value={regForm.address}
                    onChange={(v) => setRegForm({ ...regForm, address: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'مالک کا نام *' : 'Owner Name *'}
                    value={regForm.ownerName}
                    onChange={(v) => setRegForm({ ...regForm, ownerName: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'سرکاری ای میل *' : 'Official Email *'}
                    type="email"
                    value={regForm.email}
                    onChange={(v) => setRegForm({ ...regForm, email: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'بنیادی موبائل نمبر *' : 'Primary Mobile *'}
                    value={regForm.primaryMobile}
                    onChange={(v) => setRegForm({ ...regForm, primaryMobile: v })}
                    placeholder="0300-1234567"
                    required
                  />
                  <InputField
                    label={isUr ? 'ثانوی موبائل نمبر' : 'Secondary Mobile'}
                    value={regForm.secondaryMobile}
                    onChange={(v) => setRegForm({ ...regForm, secondaryMobile: v })}
                  />
                  <InputField
                    label={isUr ? 'ماہانہ سبسکرپشن فیس (روپے) *' : 'Monthly Subscription Fee (PKR) *'}
                    type="number"
                    value={regForm.monthlyFeePkr}
                    onChange={(v) => setRegForm({ ...regForm, monthlyFeePkr: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'ادائیگی کی آخری تاریخ (1–28) *' : 'Payment Due Day (1–28) *'}
                    type="number"
                    value={regForm.paymentDueDay}
                    onChange={(v) => setRegForm({ ...regForm, paymentDueDay: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'رعایتی مدت (دن) *' : 'Grace Period (Days) *'}
                    type="number"
                    value={regForm.gracePeriodDays}
                    onChange={(v) => setRegForm({ ...regForm, gracePeriodDays: v })}
                    required
                  />
                  <InputField
                    label={isUr ? 'سہولیات (کوما سے الگ کریں)' : 'Facilities (comma-separated)'}
                    value={regForm.facilities}
                    onChange={(v) => setRegForm({ ...regForm, facilities: v })}
                  />
                </div>
              </div>

              {/* 3. Dynamic Class & Section Configuration */}
              <div className="pt-4 border-t border-slate-100">
                <ClassConfigBuilder
                  institutionType={regForm.institutionType}
                  value={regClassConfigs}
                  onChange={setRegClassConfigs}
                  lang={lang}
                />
              </div>

              {/* 4. Dedicated School Admin Account & Activation PIN Setup */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <div>
                  <p className="text-xs font-semibold text-[#0F172A]">
                    {isUr ? '4. اسکول ایڈمن اکاؤنٹ اور ایکٹیویشن پن سیٹ اپ' : '4. School Admin Account & Activation PIN Setup'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isUr
                      ? 'بنیادی اسکول ایڈمن اکاؤنٹ بناتا ہے۔ پہلی ایکٹیویشن کے لیے اسکول کوڈ + یوزرنام/ای میل + عارضی پن + نیا پاس ورڈ درکار ہوگا۔'
                      : 'Creates the primary School Admin account. First-time activation requires School Code + Username/Email + Temporary PIN + new password.'}
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <InputField
                    label={isUr ? 'ایڈمن کا پورا نام *' : 'Admin Full Name *'}
                    value={regForm.adminFullName}
                    onChange={(v) => setRegForm({ ...regForm, adminFullName: v })}
                    placeholder={regForm.ownerName || 'Principal / Admin Name'}
                    required
                  />
                  <InputField
                    label={isUr ? 'ایڈمن یوزرنام *' : 'Admin Username *'}
                    value={regForm.adminUsername}
                    onChange={(v) =>
                      setRegForm({
                        ...regForm,
                        adminUsername: v.toLowerCase().replace(/[^a-z0-9._-]/g, ''),
                      })
                    }
                    placeholder="e.g., alnoor.admin"
                    required
                  />
                  <InputField
                    label={isUr ? 'ایڈمن ای میل *' : 'Admin Email *'}
                    type="email"
                    value={regForm.adminEmail}
                    onChange={(v) => setRegForm({ ...regForm, adminEmail: v })}
                    placeholder={regForm.email || 'admin@school.edu.pk'}
                    required
                  />
                  <InputField
                    label={isUr ? 'ایڈمن بنیادی موبائل *' : 'Admin Primary Mobile *'}
                    value={regForm.adminPrimaryMobile}
                    onChange={(v) => setRegForm({ ...regForm, adminPrimaryMobile: v })}
                    placeholder={regForm.primaryMobile || '0300-1234567'}
                    required
                  />
                  <InputField
                    label={isUr ? 'ایڈمن ثانوی موبائل' : 'Admin Secondary Mobile'}
                    value={regForm.adminSecondaryMobile}
                    onChange={(v) => setRegForm({ ...regForm, adminSecondaryMobile: v })}
                  />
                  <InputField
                    label={isUr ? 'ابتدائی پاس ورڈ (خالی = خودکار)' : 'Initial Password (blank = auto-generate)'}
                    type="password"
                    value={regForm.adminInitialPassword}
                    onChange={(v) => setRegForm({ ...regForm, adminInitialPassword: v })}
                    placeholder={isUr ? 'کم از کم 10 حروف یا خالی چھوڑیں' : 'Min. 10 chars or leave blank'}
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {isUr ? 'ایکٹیویشن پن موڈ' : 'Activation PIN Mode'}
                    </label>
                    <select
                      value={regForm.pinMode}
                      onChange={(e) =>
                        setRegForm({ ...regForm, pinMode: e.target.value as 'auto' | 'manual' })
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="auto">{isUr ? 'خودکار محفوظ 8 ہندسوں کا پن' : 'Auto-Generate Secure 8-Digit PIN'}</option>
                      <option value="manual">{isUr ? 'اپنا 8 ہندسوں کا پن مقرر کریں' : 'Set Custom 8-Digit PIN'}</option>
                    </select>
                  </div>
                  {regForm.pinMode === 'manual' && (
                    <InputField
                      label={isUr ? 'کسٹم 8 ہندسوں کا پن *' : 'Custom 8-Digit Activation PIN *'}
                      value={regForm.customPin}
                      onChange={(v) =>
                        setRegForm({ ...regForm, customPin: v.replace(/\D/g, '').slice(0, 8) })
                      }
                      placeholder="12345678"
                      required
                    />
                  )}
                  <InputField
                    label={isUr ? 'پن کی میعاد (گھنٹے، 1–168)' : 'PIN Expiry Window (Hours, 1–168)'}
                    type="number"
                    value={regForm.pinExpiryHours}
                    onChange={(v) => setRegForm({ ...regForm, pinExpiryHours: v })}
                    required
                  />
                </div>
              </div>

              {/* 5. Secure file uploads */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100">
                <FileField label={isUr ? 'ادارے کا لوگو (پبلک)' : 'Institution Logo (Public)'} onFile={setLogoFile} file={logoFile} />
                <FileField label={isUr ? 'مالک کا شناختی کارڈ فرنٹ (پرائیویٹ والٹ)' : 'Owner CNIC Front (Private Vault)'} onFile={setCnicFrontFile} file={cnicFrontFile} />
                <FileField label={isUr ? 'مالک کا شناختی کارڈ بیک (پرائیویٹ والٹ)' : 'Owner CNIC Back (Private Vault)'} onFile={setCnicBackFile} file={cnicBackFile} />
              </div>

              {/* 6. Modules */}
              <div className="pt-4 border-t border-slate-100">
                <p className="text-xs font-semibold text-[#0F172A] mb-3">
                  {isUr ? 'مطلوبہ ERP ماڈیولز' : 'Required ERP Modules'}
                </p>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                  {DEFAULT_ERP_MODULES.map((m) => {
                    const checked = regForm.enabledModules.includes(m.key);
                    return (
                      <label
                        key={m.key}
                        className="flex items-center gap-2 text-xs text-slate-700 px-3 py-2 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setRegForm((p) => ({
                              ...p,
                              enabledModules: checked
                                ? p.enabledModules.filter((k) => k !== m.key)
                                : [...p.enabledModules, m.key],
                            }))
                          }
                          className="accent-[#0B4F3F]"
                        />
                        {isUr ? m.urdu : m.label}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {submitting
                    ? isUr
                      ? 'ادارہ رجسٹر ہو رہا ہے...'
                      : 'Registering Institution...'
                    : isUr
                    ? 'ادارہ رجسٹر کریں اور ایکٹیویشن پن بنائیں'
                    : 'Register Institution & Generate Activation PIN'}
                </button>
              </div>
            </form>
          )}

          {/* AGREEMENTS */}
          {tab === 'agreements' && (
            <form
              onSubmit={handleSignAgreement}
              className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 max-w-3xl"
            >
              <div>
                <h2 className="font-display text-xl font-bold text-[#0F172A]">
                  Create &amp; Sign Service Agreement
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Generates a signed, SHA-256 verified PDF preserved securely in server storage and activates the school.
                </p>
              </div>

              {schools.length === 0 ? (
                <p className="text-sm text-slate-500">Register a school first before signing an agreement.</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">School</label>
                      <select
                        value={agrSchoolId}
                        onChange={(e) => {
                          setAgrSchoolId(e.target.value);
                          const found = schools.find((s) => s.id === e.target.value);
                          if (found) setSignerName(found.ownerName);
                        }}
                        className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {schools.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.schoolCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <InputField
                      label="Authorized Signer Name *"
                      value={signerName}
                      onChange={setSignerName}
                      required
                    />
                  </div>

                  {(() => {
                    const s = schools.find((x) => x.id === agrSchoolId);
                    if (!s) return null;
                    return (
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-700 space-y-1.5 leading-relaxed">
                        <p>
                          <strong>Monthly Charges:</strong> {formatPkr(s.monthlyFeePkr)} / month · Due on day {s.paymentDueDay} · Grace period {s.gracePeriodDays} days.
                        </p>
                        <p>
                          <strong>Suspension &amp; Data Protection:</strong> Service may be suspended after the grace period for unpaid dues; school records are strictly isolated and never deleted.
                        </p>
                        <p>
                          <strong>Cancellation:</strong> 30 days written notice with full backup export available prior to archival.
                        </p>
                      </div>
                    );
                  })()}

                  <InputField
                    label="Additional Custom Terms (Optional)"
                    value={agrNotes}
                    onChange={setAgrNotes}
                    placeholder="e.g., Setup onboarding support included"
                  />

                  <SignaturePad onChange={setSignatureDataUrl} />

                  <button
                    type="submit"
                    disabled={submitting || !signatureDataUrl}
                    className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    {submitting ? 'Generating Signed PDF...' : 'Execute Agreement & Preserve PDF'}
                  </button>
                </>
              )}
            </form>
          )}

          {/* FINANCIAL LEDGER */}
          {tab === 'ledger' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Billing Month</label>
                    <input
                      type="month"
                      value={invoiceMonth}
                      onChange={(e) => setInvoiceMonth(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <button
                    onClick={handleGenerateInvoices}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                  >
                    Generate Monthly Invoices
                  </button>
                  <button
                    onClick={handleCheckOverdue}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#B91C1C] border border-red-300 hover:bg-red-50 rounded-lg cursor-pointer"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Detect Overdue &amp; Suspend
                  </button>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Filter by School</label>
                  <select
                    value={ledgerSchoolFilter}
                    onChange={(e) => setLedgerSchoolFilter(e.target.value)}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Schools</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Record payment / discount / refund / adjustment */}
              <form
                onSubmit={handleRecordLedgerTx}
                className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs text-slate-600 mb-1">School</label>
                  <select
                    required
                    value={txForm.schoolId}
                    onChange={(e) => setTxForm({ ...txForm, schoolId: e.target.value, invoiceId: '' })}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Type</label>
                  <select
                    value={txForm.type}
                    onChange={(e) => setTxForm({ ...txForm, type: e.target.value as typeof txForm.type })}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="payment">Payment Received</option>
                    <option value="discount">Discount</option>
                    <option value="adjustment">Adjustment</option>
                    <option value="refund">Refund</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Invoice (Optional)</label>
                  <select
                    value={txForm.invoiceId}
                    onChange={(e) => setTxForm({ ...txForm, invoiceId: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">General</option>
                    {invoices
                      .filter((i) => i.schoolId === txForm.schoolId)
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.invoiceNumber} ({i.month})
                        </option>
                      ))}
                  </select>
                </div>
                <InputField
                  label="Amount (PKR)"
                  type="number"
                  value={txForm.amountPkr}
                  onChange={(v) => setTxForm({ ...txForm, amountPkr: v })}
                  required
                />
                <InputField
                  label="Notes / Receipt Ref"
                  value={txForm.notes}
                  onChange={(v) => setTxForm({ ...txForm, notes: v })}
                  required
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                >
                  Record Entry
                </button>
              </form>

              {/* Invoices table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-sm font-semibold">
                    Monthly Invoices ({invPagination.total || filteredInvoices.length})
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <input
                      placeholder="Search invoice # or school..."
                      value={ledgerSearch}
                      onChange={(e) => {
                        setLedgerSearch(e.target.value);
                        setLedgerPage(1);
                      }}
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                    />
                    <select
                      value={ledgerStatusFilter}
                      onChange={(e) => {
                        setLedgerStatusFilter(e.target.value);
                        setLedgerPage(1);
                      }}
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">All Status</option>
                      <option value="unpaid">Unpaid</option>
                      <option value="partial">Partial</option>
                      <option value="paid">Paid</option>
                      <option value="overdue">Overdue</option>
                      <option value="waived">Waived</option>
                      <option value="voided">Voided</option>
                    </select>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left px-5 py-2.5">Invoice / School</th>
                        <th className="text-left px-4 py-2.5">Month / Due</th>
                        <th className="text-right px-4 py-2.5">Amount</th>
                        <th className="text-right px-4 py-2.5">Paid / Disc</th>
                        <th className="text-right px-4 py-2.5">Balance</th>
                        <th className="text-left px-4 py-2.5">Status</th>
                        {canBill && <th className="text-right px-4 py-2.5">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={canBill ? 7 : 6} className="px-5 py-8 text-center text-slate-500">
                            No invoices generated yet.
                          </td>
                        </tr>
                      ) : (
                        filteredInvoices.map((inv) => {
                          const bal = Math.max(0, inv.amountPkr - inv.discountPkr - inv.paidPkr);
                          const canWaive = inv.status !== 'paid' && inv.status !== 'waived' && inv.status !== 'voided';
                          const canVoid = inv.status !== 'voided' && Number(inv.paidPkr || 0) === 0;
                          return (
                            <tr key={inv.id}>
                              <td className="px-5 py-3">
                                <p className="font-mono font-medium">{inv.invoiceNumber}</p>
                                <p className="text-slate-500">{inv.schoolName}</p>
                              </td>
                              <td className="px-4 py-3 text-slate-600">
                                {inv.month} · Due {inv.dueDate} · Grace {inv.graceEndDate}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums">{formatPkr(inv.amountPkr)}</td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums">
                                {formatPkr(inv.paidPkr)} / {formatPkr(inv.discountPkr)}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                                {formatPkr(inv.status === 'voided' ? 0 : bal)}
                              </td>
                              <td className={`px-4 py-3 font-semibold ${STATUS_LABELS[inv.status]?.colorClass || ''}`}>
                                {STATUS_LABELS[inv.status]?.label || inv.status}
                              </td>
                              {canBill && (
                                <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                                  {canWaive && (
                                    <button
                                      onClick={() =>
                                        setReasonModal({
                                          kind: 'waive',
                                          id: inv.id,
                                          title: `Waive ${inv.invoiceNumber}`,
                                          hint: `Waives remaining balance (${formatPkr(bal)}) and appends a waiver entry to the ledger.`,
                                          reason: '',
                                        })
                                      }
                                      className="text-[#0369A1] hover:underline font-medium cursor-pointer"
                                    >
                                      Waive
                                    </button>
                                  )}
                                  {canVoid && (
                                    <button
                                      onClick={() =>
                                        setReasonModal({
                                          kind: 'void',
                                          id: inv.id,
                                          title: `Void ${inv.invoiceNumber}`,
                                          hint: 'Marks invoice voided without deleting history. Only permitted when no payment was recorded.',
                                          reason: '',
                                        })
                                      }
                                      className="text-[#B91C1C] hover:underline font-medium cursor-pointer"
                                    >
                                      Void
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  {invPagination.totalPages > 1 && (
                    <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                      <span>Page {invPagination.page} of {invPagination.totalPages} ({invPagination.total} total)</span>
                      <div className="flex gap-2">
                        <button
                          disabled={ledgerPage <= 1}
                          onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          disabled={ledgerPage >= invPagination.totalPages}
                          onClick={() => setLedgerPage((p) => p + 1)}
                          className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Ledger History */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-3.5 border-b border-slate-200 font-display text-sm font-semibold">
                  Ledger Entries &amp; Receipts ({filteredLedger.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left px-5 py-2.5">Date / Ref</th>
                        <th className="text-left px-4 py-2.5">School</th>
                        <th className="text-left px-4 py-2.5">Type</th>
                        <th className="text-right px-4 py-2.5">Amount</th>
                        <th className="text-left px-4 py-2.5">Notes</th>
                        <th className="text-right px-4 py-2.5">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredLedger.map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-5 py-2.5 font-mono text-slate-600">
                            {entry.createdAt.slice(0, 10)} · {entry.receiptNumber || entry.referenceNo}
                          </td>
                          <td className="px-4 py-2.5 font-medium">{entry.schoolName}</td>
                          <td className="px-4 py-2.5 capitalize">{entry.type}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium">
                            {formatPkr(entry.amountPkr)}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{entry.notes}</td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              onClick={() =>
                                downloadAuthorizedFile(
                                  `/api/developer/ledger/${entry.id}/receipt-pdf`,
                                  `${entry.receiptNumber || entry.id}.pdf`,
                                  'developer'
                                )
                              }
                              className="inline-flex items-center gap-1 text-[#0B4F3F] font-semibold cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              PDF
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* REMINDERS */}
          {tab === 'reminders' && (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              <form
                onSubmit={handleSendReminder}
                className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-base font-semibold">Dispatch Payment Reminder</h2>
                <p className="text-xs text-slate-500">
                  Without WhatsApp/SMS/SMTP API secrets configured in `.env`, reminders are queued honestly without claiming external delivery.
                </p>
                <div>
                  <label className="block text-xs text-slate-700 mb-1">School</label>
                  <select
                    required
                    value={remForm.schoolId}
                    onChange={(e) => setRemForm({ ...remForm, schoolId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select school</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-700 mb-1">Channel</label>
                  <select
                    value={remForm.channel}
                    onChange={(e) => setRemForm({ ...remForm, channel: e.target.value as typeof remForm.channel })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="sms">SMS</option>
                    <option value="email">Email</option>
                  </select>
                </div>
                <InputField
                  label="Subject"
                  value={remForm.subject}
                  onChange={(v) => setRemForm({ ...remForm, subject: v })}
                  required
                />
                <div>
                  <label className="block text-xs text-slate-700 mb-1">Message</label>
                  <textarea
                    rows={4}
                    required
                    value={remForm.message}
                    onChange={(e) => setRemForm({ ...remForm, message: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                >
                  Send / Queue Reminder
                </button>
              </form>

              <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 font-display text-sm font-semibold">
                  Reminder Dispatch Log ({reminders.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                  {reminders.length === 0 ? (
                    <p className="p-8 text-center text-xs text-slate-500">No reminders logged yet.</p>
                  ) : (
                    reminders.map((r) => (
                      <div key={r.id} className="p-4 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F172A]">
                            {r.schoolName} · {r.channel.toUpperCase()}
                          </span>
                          <span className="text-slate-500 font-mono">{r.createdAt.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                        <p className="text-slate-600">{r.recipient} — {r.subject}</p>
                        <p className="text-[11px] text-[#B45309]">{r.status}: {r.providerNote}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TEAM / MULTI-ADMIN MANAGEMENT (SUPER_ADMIN ONLY) */}
          {tab === 'admins' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSubmitting(true);
                  try {
                    await apiRequest('/api/developer/admins', {
                      method: 'POST',
                      body: newAdmin,
                      scope: 'developer',
                    });
                    notify('ok', `Added ${newAdmin.adminRole} account for ${newAdmin.email}.`);
                    setNewAdmin({ name: '', email: '', password: '', adminRole: 'BILLING_ADMIN' });
                    await loadAdmins();
                  } catch (err) {
                    notify('err', err instanceof Error ? err.message : 'Unable to create admin.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-base font-semibold text-[#0F172A]">Add Developer Admin</h2>
                <p className="text-xs text-slate-500">
                  Private provisioning only. No public signup exists for Developer roles.
                </p>
                <InputField label="Full Name *" value={newAdmin.name} onChange={(v) => setNewAdmin({ ...newAdmin, name: v })} required />
                <InputField label="Email *" type="email" value={newAdmin.email} onChange={(v) => setNewAdmin({ ...newAdmin, email: v })} required />
                <InputField label="Password (min. 10 chars) *" type="password" value={newAdmin.password} onChange={(v) => setNewAdmin({ ...newAdmin, password: v })} required />
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Admin Role</label>
                  <select
                    value={newAdmin.adminRole}
                    onChange={(e) => setNewAdmin({ ...newAdmin, adminRole: e.target.value as DeveloperAdminRole })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="SUPER_ADMIN">SUPER_ADMIN (Full control)</option>
                    <option value="BILLING_ADMIN">BILLING_ADMIN (Invoices, Ledger, Waive/Void)</option>
                    <option value="SUPPORT_ADMIN">SUPPORT_ADMIN (School support &amp; PIN reset)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {submitting ? 'Creating...' : 'Create Admin Account'}
                </button>
              </form>

              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 font-display text-sm font-semibold">
                  Developer Team ({admins.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="text-left px-5 py-2.5">Name / Email</th>
                        <th className="text-left px-4 py-2.5">Role</th>
                        <th className="text-left px-4 py-2.5">2FA</th>
                        <th className="text-left px-4 py-2.5">Status</th>
                        <th className="text-right px-4 py-2.5">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {admins.map((a) => (
                        <tr key={a.id}>
                          <td className="px-5 py-3">
                            <p className="font-semibold text-[#0F172A]">{a.name}</p>
                            <p className="text-slate-500">{a.email}</p>
                          </td>
                          <td className="px-4 py-3 font-mono">{a.adminRole}</td>
                          <td className="px-4 py-3">{a.totpEnabled ? 'Enabled' : 'Off'}</td>
                          <td className={`px-4 py-3 font-medium ${a.active ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                            {a.active ? 'Active' : 'Disabled'}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              onClick={async () => {
                                try {
                                  await apiRequest(`/api/developer/admins/${a.id}`, {
                                    method: 'PATCH',
                                    body: { active: !a.active },
                                    scope: 'developer',
                                  });
                                  notify('ok', `Admin ${a.active ? 'disabled' : 'enabled'}.`);
                                  await loadAdmins();
                                } catch (err) {
                                  notify('err', err instanceof Error ? err.message : 'Update failed.');
                                }
                              }}
                              className="text-[#0B4F3F] hover:underline font-medium cursor-pointer"
                            >
                              {a.active ? 'Disable' : 'Enable'}
                            </button>
                            {a.id !== user.id && (
                              <button
                                onClick={async () => {
                                  try {
                                    await apiRequest(`/api/developer/admins/${a.id}`, {
                                      method: 'DELETE',
                                      scope: 'developer',
                                    });
                                    notify('ok', 'Admin removed.');
                                    await loadAdmins();
                                  } catch (err) {
                                    notify('err', err instanceof Error ? err.message : 'Delete failed.');
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-[#B91C1C] hover:underline font-medium cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* AUDIT LOGS */}
          {tab === 'audit' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
                <div className="font-display text-base font-semibold">
                  Security &amp; Operations Audit Trail ({auditPagination.total || auditLogs.length})
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <input
                    placeholder="Search action / actor / details"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <select
                    value={auditSchoolId}
                    onChange={(e) => setAuditSchoolId(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Schools</option>
                    <option value="platform">Platform Only</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <input type="date" value={auditFrom} onChange={(e) => setAuditFrom(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
                  <input type="date" value={auditTo} onChange={(e) => setAuditTo(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
                  <button
                    onClick={() => {
                      setAuditPage(1);
                      loadAuditPage(1, auditSearch, auditSchoolId, auditFrom, auditTo).catch((err) =>
                        notify('err', err instanceof Error ? err.message : 'Unable to filter audit logs.')
                      );
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer"
                  >
                    Filter
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-5 py-2.5">Timestamp</th>
                      <th className="text-left px-4 py-2.5">Actor</th>
                      <th className="text-left px-4 py-2.5">Action</th>
                      <th className="text-left px-4 py-2.5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-5 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {l.createdAt.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-2.5">
                          {l.actorName} <span className="text-slate-400">({l.actorRole})</span>
                        </td>
                        <td className="px-4 py-2.5 font-mono font-medium text-[#0F172A]">{l.action}</td>
                        <td className="px-4 py-2.5 text-slate-600">{l.target} {l.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {auditPagination.totalPages > 1 && (
                  <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>Page {auditPagination.page} of {auditPagination.totalPages} ({auditPagination.total} total)</span>
                    <div className="flex gap-2">
                      <button
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        disabled={auditPage >= auditPagination.totalPages}
                        onClick={() => setAuditPage((p) => p + 1)}
                        className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* One-time plain PIN modal */}
      {oneTimePin && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">
                One-Time School Admin Credentials
              </h3>
              <button onClick={() => setOneTimePin(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#B45309] bg-amber-50 border border-amber-200 rounded-lg p-3 leading-relaxed">
              {oneTimePin.notice}
            </p>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 font-mono space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">School Code</span>
                <span className="font-bold text-[#0F172A]">{oneTimePin.schoolCode}</span>
              </div>
              {oneTimePin.adminUsername && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Admin Username</span>
                  <span className="font-bold text-[#0F172A]">{oneTimePin.adminUsername}</span>
                </div>
              )}
              {oneTimePin.adminEmail && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Admin Email</span>
                  <span className="font-semibold text-[#0F172A] break-all">{oneTimePin.adminEmail}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Activation PIN</span>
                <span className="font-bold text-[#0B4F3F] tracking-widest text-sm">{oneTimePin.plainPin}</span>
              </div>
              {oneTimePin.tempPassword && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Temp Password</span>
                  <span className="font-semibold text-[#0F172A]">{oneTimePin.tempPassword}</span>
                </div>
              )}
              {oneTimePin.pinExpiresAt && (
                <div className="flex justify-between gap-2 pt-1 border-t border-slate-200">
                  <span className="text-slate-500">PIN Expires</span>
                  <span className="text-slate-700">{new Date(oneTimePin.pinExpiresAt).toLocaleString()}</span>
                </div>
              )}
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => {
                  const lines = [
                    `School Code: ${oneTimePin.schoolCode}`,
                    oneTimePin.adminUsername ? `Admin Username: ${oneTimePin.adminUsername}` : '',
                    oneTimePin.adminEmail ? `Admin Email: ${oneTimePin.adminEmail}` : '',
                    `Activation PIN: ${oneTimePin.plainPin}`,
                    oneTimePin.tempPassword ? `Temporary Password: ${oneTimePin.tempPassword}` : '',
                    oneTimePin.pinExpiresAt ? `Expires: ${new Date(oneTimePin.pinExpiresAt).toLocaleString()}` : '',
                  ]
                    .filter(Boolean)
                    .join('\n');
                  navigator.clipboard?.writeText(lines);
                  notify('ok', 'Copied credentials to clipboard.');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy
              </button>
              <button
                onClick={() => setOneTimePin(null)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer"
              >
                I Have Saved It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Class & Section Configuration Modal */}
      {editClassesModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl w-full space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-[#0F172A]">
                  {isUr ? 'کلاسز اور سیکشنز میں ترمیم' : 'Edit Classes & Sections'} — {editClassesModal.schoolName}
                </h3>
                <p className="text-xs text-slate-500">
                  {isUr
                    ? 'نام تبدیل کرنے سے تمام متعلقہ طلبہ، چالان اور تعلیمی ریکارڈ محفوظ طریقے سے اپڈیٹ ہوتے ہیں۔ طلبہ والی کلاسز حذف کرنے کے بجائے غیر فعال کی جاتی ہیں۔'
                    : 'Renaming updates linked student/academic records safely. Classes with enrolled students are disabled rather than deleted.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditClassesModal(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {isUr ? 'ادارے کی قسم' : 'Institution Type'}
              </label>
              <select
                value={editClassesModal.institutionType}
                onChange={(e) =>
                  setEditClassesModal({
                    ...editClassesModal,
                    institutionType: e.target.value as InstitutionType,
                  })
                }
                className="w-full sm:w-64 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {INSTITUTION_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isUr ? opt.urdu : opt.label}
                  </option>
                ))}
              </select>
            </div>

            <ClassConfigBuilder
              institutionType={editClassesModal.institutionType}
              value={editClassesModal.classConfigs}
              onChange={(next) => setEditClassesModal({ ...editClassesModal, classConfigs: next })}
              studentCounts={editClassesModal.studentCounts}
              lang={lang}
            />

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditClassesModal(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                {isUr ? 'منسوخ کریں' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  try {
                    const res = await apiRequest<{
                      migratedRecords: number;
                      warnings: string[];
                    }>(`/api/developer/schools/${editClassesModal.schoolId}/classes`, {
                      method: 'PATCH',
                      body: {
                        institutionType: editClassesModal.institutionType,
                        classConfigs: editClassesModal.classConfigs,
                      },
                      scope: 'developer',
                    });
                    const warnNote = res.warnings?.length ? ` Note: ${res.warnings[0]}` : '';
                    notify(
                      'ok',
                      `Classes saved (${res.migratedRecords} record(s) migrated).${warnNote}`
                    );
                    const id = editClassesModal.schoolId;
                    setEditClassesModal(null);
                    await openSchoolDetail(id);
                    await loadAll();
                  } catch (err) {
                    notify('err', err instanceof Error ? err.message : 'Unable to save classes.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Class Configuration'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Regenerate Activation PIN Modal */}
      {rotatePinModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleRotatePin(
                rotatePinModal.schoolId,
                Math.min(168, Math.max(1, Number(rotatePinModal.expiresInHours) || 48)),
                rotatePinModal.customPin
              );
            }}
            className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#0F172A]">
                Regenerate Activation PIN
              </h3>
              <button
                type="button"
                onClick={() => setRotatePinModal(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Invalidates the old PIN, revokes active sessions for <strong>{rotatePinModal.schoolName}</strong>, and requires re-activation with a new password.
            </p>
            <InputField
              label="Expiry Window (Hours, 1–168)"
              type="number"
              value={rotatePinModal.expiresInHours}
              onChange={(v) => setRotatePinModal({ ...rotatePinModal, expiresInHours: v })}
              required
            />
            <InputField
              label="Custom 8-Digit PIN (Optional — blank to auto-generate)"
              value={rotatePinModal.customPin}
              onChange={(v) =>
                setRotatePinModal({
                  ...rotatePinModal,
                  customPin: v.replace(/\D/g, '').slice(0, 8),
                })
              }
              placeholder="Auto-generated if empty"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRotatePinModal(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer"
              >
                Generate New PIN
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Private CNIC Document Modal */}
      {docPreview && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl p-5 max-w-2xl w-full space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">{docPreview.title}</h3>
              <button
                onClick={() => {
                  URL.revokeObjectURL(docPreview.url);
                  setDocPreview(null);
                }}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-slate-100 rounded-lg overflow-hidden max-h-[70vh] flex items-center justify-center">
              <img src={docPreview.url} alt={docPreview.title} className="max-h-[70vh] w-auto object-contain" />
            </div>
          </div>
        </div>
      )}

      {/* Edit School Details Modal */}
      {editSchool && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              try {
                await apiRequest(`/api/developer/schools/${editSchool.id}`, {
                  method: 'PATCH',
                  body: {
                    institutionType: editSchool.institutionType,
                    name: editSchool.name,
                    city: editSchool.city,
                    ownerName: editSchool.ownerName,
                    primaryMobile: editSchool.primaryMobile,
                    secondaryMobile: editSchool.secondaryMobile,
                    email: editSchool.email,
                    monthlyFeePkr: Number(editSchool.monthlyFeePkr),
                    paymentDueDay: Number(editSchool.paymentDueDay),
                    gracePeriodDays: Number(editSchool.gracePeriodDays),
                  },
                  scope: 'developer',
                });
                notify('ok', 'School details updated.');
                const id = editSchool.id;
                setEditSchool(null);
                await openSchoolDetail(id);
                await loadAll();
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Unable to update school.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl w-full space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">Edit School Details</h3>
              <button
                type="button"
                onClick={() => setEditSchool(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Institution Type</label>
                <select
                  value={editSchool.institutionType}
                  onChange={(e) =>
                    setEditSchool({ ...editSchool, institutionType: e.target.value as InstitutionType })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {INSTITUTION_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <InputField
                label="School Name *"
                value={editSchool.name}
                onChange={(v) => setEditSchool({ ...editSchool, name: v })}
                required
              />
              <InputField
                label="City *"
                value={editSchool.city}
                onChange={(v) => setEditSchool({ ...editSchool, city: v })}
                required
              />
              <InputField
                label="Owner Name *"
                value={editSchool.ownerName}
                onChange={(v) => setEditSchool({ ...editSchool, ownerName: v })}
                required
              />
              <InputField
                label="Email *"
                type="email"
                value={editSchool.email}
                onChange={(v) => setEditSchool({ ...editSchool, email: v })}
                required
              />
              <InputField
                label="Primary Mobile *"
                value={editSchool.primaryMobile}
                onChange={(v) => setEditSchool({ ...editSchool, primaryMobile: v })}
                required
              />
              <InputField
                label="Secondary Mobile"
                value={editSchool.secondaryMobile}
                onChange={(v) => setEditSchool({ ...editSchool, secondaryMobile: v })}
              />
              <InputField
                label="Monthly Fee (PKR) *"
                type="number"
                value={editSchool.monthlyFeePkr}
                onChange={(v) => setEditSchool({ ...editSchool, monthlyFeePkr: v })}
                required
              />
              <InputField
                label="Payment Due Day (1-28) *"
                type="number"
                value={editSchool.paymentDueDay}
                onChange={(v) => setEditSchool({ ...editSchool, paymentDueDay: v })}
                required
              />
              <InputField
                label="Grace Period (Days) *"
                type="number"
                value={editSchool.gracePeriodDays}
                onChange={(v) => setEditSchool({ ...editSchool, gracePeriodDays: v })}
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditSchool(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Developer Change Password Modal */}
      {pwModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              try {
                const res = await apiRequest<{ ok: boolean; token: string }>(
                  '/api/auth/developer/change-password',
                  { method: 'POST', body: pwForm, scope: 'developer' }
                );
                if (res.token) setDeveloperToken(res.token);
                setPwForm({ currentPassword: '', newPassword: '' });
                setPwModal(false);
                notify('ok', 'Password updated and previous sessions revoked.');
              } catch (err) {
                notify('err', err instanceof Error ? err.message : 'Unable to update password.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">Change Developer Password</h3>
              <button
                type="button"
                onClick={() => {
                  setPwModal(false);
                  setPwForm({ currentPassword: '', newPassword: '' });
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Updating your password revokes all other active Developer sessions immediately.
            </p>
            <InputField
              label="Current Password *"
              type="password"
              value={pwForm.currentPassword}
              onChange={(v) => setPwForm({ ...pwForm, currentPassword: v })}
              required
            />
            <InputField
              label="New Password (min. 10 characters) *"
              type="password"
              value={pwForm.newPassword}
              onChange={(v) => setPwForm({ ...pwForm, newPassword: v })}
              required
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPwModal(false);
                  setPwForm({ currentPassword: '', newPassword: '' });
                }}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || pwForm.newPassword.length < 10}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {submitting ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* 2FA Security Modal */}
      {twoFaModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">
                Two-Factor Authentication (TOTP)
              </h3>
              <button
                type="button"
                onClick={() => setTwoFaModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {!totpEnabled ? (
              !twoFaSetup ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Protect this Developer account with a time-based 6-digit code from Google Authenticator, Authy, or 1Password. Secrets are encrypted at rest with AES-256-GCM.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await apiRequest<{ secret: string; otpauthUri: string }>(
                          '/api/auth/developer/2fa/setup',
                          { method: 'POST', scope: 'developer' }
                        );
                        setTwoFaSetup(res);
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Unable to start 2FA setup.');
                      }
                    }}
                    className="w-full py-2.5 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                  >
                    Generate Authenticator Secret
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSubmitting(true);
                    try {
                      await apiRequest('/api/auth/developer/2fa/verify-enable', {
                        method: 'POST',
                        body: { code: twoFaCode },
                        scope: 'developer',
                      });
                      setTotpEnabled(true);
                      setTwoFaSetup(null);
                      setTwoFaCode('');
                      setTwoFaModal(false);
                      notify('ok', 'Two-factor authentication enabled for your account.');
                    } catch (err) {
                      notify('err', err instanceof Error ? err.message : 'Verification failed.');
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-3"
                >
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-2">
                    <p className="text-slate-600">Add this Base32 key to your authenticator app:</p>
                    <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-2 font-mono text-[11px] break-all">
                      <span>{twoFaSetup.secret}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(twoFaSetup.secret);
                          notify('ok', 'Secret copied.');
                        }}
                        className="text-[#0B4F3F] shrink-0 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <InputField
                    label="Enter 6-Digit Code to Activate *"
                    value={twoFaCode}
                    onChange={(v) => setTwoFaCode(v.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    required
                  />
                  <button
                    type="submit"
                    disabled={submitting || twoFaCode.length !== 6}
                    className="w-full py-2.5 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg cursor-pointer"
                  >
                    {submitting ? 'Verifying...' : 'Verify & Enable 2FA'}
                  </button>
                </form>
              )
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSubmitting(true);
                  try {
                    await apiRequest('/api/auth/developer/2fa/disable', {
                      method: 'POST',
                      body: { password: twoFaPassword, code: twoFaCode },
                      scope: 'developer',
                    });
                    setTotpEnabled(false);
                    setTwoFaPassword('');
                    setTwoFaCode('');
                    setTwoFaModal(false);
                    notify('ok', 'Two-factor authentication disabled.');
                  } catch (err) {
                    notify('err', err instanceof Error ? err.message : 'Unable to disable 2FA.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="space-y-3"
              >
                <p className="text-xs text-[#15803D] bg-green-50 border border-green-200 rounded-lg p-3">
                  2FA is currently active on this account. Enter your current password and a valid 6-digit code to disable it.
                </p>
                <InputField label="Current Password *" type="password" value={twoFaPassword} onChange={setTwoFaPassword} required />
                <InputField
                  label="6-Digit Authenticator Code *"
                  value={twoFaCode}
                  onChange={(v) => setTwoFaCode(v.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  required
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 text-xs font-semibold text-[#B91C1C] border border-red-300 hover:bg-red-50 rounded-lg cursor-pointer"
                >
                  {submitting ? 'Disabling...' : 'Disable 2FA'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Reason Confirmation Modal (Waive / Void / Archive / Unarchive) */}
      {reasonModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReasonAction}
            className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">{reasonModal.title}</h3>
              <button type="button" onClick={() => setReasonModal(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{reasonModal.hint}</p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Audit Reason (min. 5 chars) *</label>
              <textarea
                rows={3}
                required
                minLength={5}
                value={reasonModal.reason}
                onChange={(e) => setReasonModal({ ...reasonModal, reason: e.target.value })}
                placeholder="State reason for audit trail..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReasonModal(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || reasonModal.reason.trim().length < 5}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {submitting ? 'Processing...' : 'Confirm Action'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const InputField: React.FC<{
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
      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
    />
  </div>
);

const FileField: React.FC<{
  label: string;
  file: File | null;
  onFile: (f: File | null) => void;
}> = ({ label, file, onFile }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
    <input
      type="file"
      accept="image/png,image/jpeg,image/webp"
      onChange={(e) => onFile(e.target.files?.[0] || null)}
      className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:text-xs file:font-medium hover:file:bg-slate-50"
    />
    {file && <p className="text-[11px] text-[#0B4F3F] mt-1 truncate">{file.name}</p>}
  </div>
);
