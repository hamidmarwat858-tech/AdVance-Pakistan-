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
  Building2,
  ClipboardList,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileSignature,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldAlert,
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
  STATUS_LABELS,
  type AuthUser,
  type SchoolSummary,
} from '../lib/types';
import { SignaturePad } from './SignaturePad';

interface DeveloperDashboardProps {
  user: AuthUser;
  onLogout: () => void;
  onOpenSchoolSite: (slug: string) => void;
}

type DevTab = 'overview' | 'schools' | 'register' | 'agreements' | 'ledger' | 'reminders' | 'audit';

interface OverviewResponse {
  metrics: {
    totalSchools: number;
    activeSchools: number;
    pendingAgreement: number;
    overdueSchools: number;
    suspendedSchools: number;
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
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // One-time plain PIN modal
  const [oneTimePin, setOneTimePin] = useState<{
    schoolCode: string;
    plainPin: string;
    notice: string;
  } | null>(null);

  // Private CNIC preview modal
  const [docPreview, setDocPreview] = useState<{ title: string; url: string } | null>(null);

  // Edit school details modal/panel
  const [editSchool, setEditSchool] = useState<{
    id: string;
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

  // Audit log filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditSchoolId, setAuditSchoolId] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');

  // Registration form state
  const [regForm, setRegForm] = useState({
    name: '',
    city: '',
    address: '',
    ownerName: '',
    primaryMobile: '',
    secondaryMobile: '',
    email: '',
    academicSession: '2026-2027',
    classes: 'Playgroup, Nursery, Prep, Grade 1-10',
    sections: 'A, B',
    facilities: 'Science Lab, Computer Lab, Library',
    monthlyFeePkr: '8000',
    paymentDueDay: '5',
    gracePeriodDays: '10',
    enabledModules: DEFAULT_ERP_MODULES.map((m) => m.key),
  });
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, sc, lg, rm, au] = await Promise.all([
        apiRequest<OverviewResponse>('/api/developer/overview', { scope: 'developer' }),
        apiRequest<{ schools: SchoolSummary[] }>('/api/developer/schools', { scope: 'developer' }),
        apiRequest<{ invoices: InvoiceItem[]; entries: LedgerItem[] }>('/api/developer/ledger', {
          scope: 'developer',
        }),
        apiRequest<{ reminders: ReminderItem[] }>('/api/developer/reminders', { scope: 'developer' }),
        apiRequest<{ logs: AuditItem[] }>('/api/developer/audit-logs', { scope: 'developer' }),
      ]);
      setOverview(ov);
      setSchools(sc.schools || []);
      setInvoices(lg.invoices || []);
      setLedger(lg.entries || []);
      setReminders(rm.reminders || []);
      setAuditLogs(au.logs || []);
      if (sc.schools.length > 0 && !agrSchoolId) {
        setAgrSchoolId(sc.schools[0].id);
        setSignerName(sc.schools[0].ownerName);
        setTxForm((p) => ({ ...p, schoolId: p.schoolId || sc.schools[0].id }));
        setRemForm((p) => ({ ...p, schoolId: p.schoolId || sc.schools[0].id }));
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [agrSchoolId]);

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
    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(regForm).forEach(([k, v]) => {
        if (k === 'enabledModules') {
          fd.append(k, JSON.stringify(v));
        } else {
          fd.append(k, String(v));
        }
      });
      if (logoFile) fd.append('logo', logoFile);
      if (cnicFrontFile) fd.append('cnicFront', cnicFrontFile);
      if (cnicBackFile) fd.append('cnicBack', cnicBackFile);

      const res = await apiRequest<{
        school: SchoolSummary;
        oneTimeCredentials: { schoolCode: string; plainPin: string; notice: string };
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
      }));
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

  const handleRotatePin = async (schoolId: string) => {
    try {
      const res = await apiRequest<{
        oneTimeCredentials: { schoolCode: string; plainPin: string; notice: string };
      }>(`/api/developer/schools/${schoolId}/rotate-pin`, {
        method: 'POST',
        scope: 'developer',
      });
      setOneTimePin(res.oneTimeCredentials);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'PIN rotation failed.');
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
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    { key: 'schools', label: 'Schools', icon: Building2 },
    { key: 'register', label: 'Register School', icon: Plus },
    { key: 'agreements', label: 'Agreements', icon: FileSignature },
    { key: 'ledger', label: 'Financial Ledger', icon: CreditCard },
    { key: 'reminders', label: 'Reminders', icon: MessageSquare },
    { key: 'audit', label: 'Audit Logs', icon: ClipboardList },
  ];

  const filteredInvoices = ledgerSchoolFilter
    ? invoices.filter((i) => i.schoolId === ledgerSchoolFilter)
    : invoices;
  const filteredLedger = ledgerSchoolFilter
    ? ledger.filter((e) => e.schoolId === ledgerSchoolFilter)
    : ledger;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <p className="font-display text-base font-bold text-[#0F172A]">EdVance Pakistan</p>
            <p className="text-[11px] text-slate-500">Private Developer Console</p>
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
            onClick={() => setPwModal(true)}
            className="w-full px-3 py-1.5 text-xs font-medium text-[#0B4F3F] border border-[#0B4F3F]/30 rounded-lg hover:bg-[#ECF4F1] cursor-pointer"
          >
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
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              onClick={handleLogout}
              className="lg:hidden px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Sign Out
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
                    {[
                      ['MongoDB URI', overview?.integrations.mongodbConfigured],
                      ['Redis Queue', overview?.integrations.redisConfigured],
                      ['SMTP Email', overview?.integrations.smtpConfigured],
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
                </div>
              </div>
            </>
          )}

          {/* SCHOOLS */}
          {tab === 'schools' && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    Registered Schools ({schools.length})
                  </h2>
                  <button
                    onClick={() => setTab('register')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add School
                  </button>
                </div>
                {schools.length === 0 ? (
                  <div className="p-12 text-center">
                    <p className="text-sm font-medium text-slate-700">No schools registered yet</p>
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
                          <th className="text-left px-5 py-3 font-medium">School / Code</th>
                          <th className="text-left px-4 py-3 font-medium">Owner / City</th>
                          <th className="text-right px-4 py-3 font-medium">Fee / Mo</th>
                          <th className="text-right px-4 py-3 font-medium">Due</th>
                          <th className="text-left px-4 py-3 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {schools.map((s) => {
                          const st = STATUS_LABELS[s.status] || { label: s.status, colorClass: 'text-slate-600' };
                          return (
                            <tr
                              key={s.id}
                              onClick={() => openSchoolDetail(s.id)}
                              className="hover:bg-slate-50 cursor-pointer transition-colors"
                            >
                              <td className="px-5 py-3.5">
                                <p className="font-semibold text-[#0F172A]">{s.name}</p>
                                <p className="text-xs font-mono text-slate-500">{s.schoolCode}</p>
                              </td>
                              <td className="px-4 py-3.5 text-xs text-slate-600">
                                <p className="font-medium text-slate-800">{s.ownerName}</p>
                                <p>{s.city}</p>
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                                {formatPkr(s.monthlyFeePkr)}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-[#B91C1C]">
                                {formatPkr(s.outstandingPkr || 0)}
                              </td>
                              <td className={`px-4 py-3.5 text-xs font-semibold ${st.colorClass}`}>
                                {st.label}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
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
                      <p className="text-xs font-mono text-slate-500">{selectedSchool.school.schoolCode}</p>
                      <h3 className="font-display text-lg font-bold text-[#0F172A] mt-0.5">
                        {selectedSchool.school.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {selectedSchool.counts.students} students · {selectedSchool.counts.staff} staff · Grace {selectedSchool.school.gracePeriodDays}d
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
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
                      <button
                        onClick={() => handleRotatePin(selectedSchool.school.id)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        Rotate 8-Digit PIN
                      </button>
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
              className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6"
            >
              <div>
                <h2 className="font-display text-xl font-bold text-[#0F172A]">Register New School</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Generates a unique School Code and one-time 8-digit Admin PIN hashed on the server.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <InputField
                  label="Official School Name *"
                  value={regForm.name}
                  onChange={(v) => setRegForm({ ...regForm, name: v })}
                  required
                />
                <InputField
                  label="City *"
                  value={regForm.city}
                  onChange={(v) => setRegForm({ ...regForm, city: v })}
                  required
                />
                <InputField
                  label="Academic Session *"
                  value={regForm.academicSession}
                  onChange={(v) => setRegForm({ ...regForm, academicSession: v })}
                  required
                />
                <InputField
                  label="School Address *"
                  value={regForm.address}
                  onChange={(v) => setRegForm({ ...regForm, address: v })}
                  required
                />
                <InputField
                  label="School Owner Name *"
                  value={regForm.ownerName}
                  onChange={(v) => setRegForm({ ...regForm, ownerName: v })}
                  required
                />
                <InputField
                  label="Official Email *"
                  type="email"
                  value={regForm.email}
                  onChange={(v) => setRegForm({ ...regForm, email: v })}
                  required
                />
                <InputField
                  label="Primary Mobile *"
                  value={regForm.primaryMobile}
                  onChange={(v) => setRegForm({ ...regForm, primaryMobile: v })}
                  placeholder="0300-1234567"
                  required
                />
                <InputField
                  label="Secondary Mobile"
                  value={regForm.secondaryMobile}
                  onChange={(v) => setRegForm({ ...regForm, secondaryMobile: v })}
                />
                <InputField
                  label="Monthly Subscription Fee (PKR) *"
                  type="number"
                  value={regForm.monthlyFeePkr}
                  onChange={(v) => setRegForm({ ...regForm, monthlyFeePkr: v })}
                  required
                />
                <InputField
                  label="Payment Due Day (1–28) *"
                  type="number"
                  value={regForm.paymentDueDay}
                  onChange={(v) => setRegForm({ ...regForm, paymentDueDay: v })}
                  required
                />
                <InputField
                  label="Grace Period (Days) *"
                  type="number"
                  value={regForm.gracePeriodDays}
                  onChange={(v) => setRegForm({ ...regForm, gracePeriodDays: v })}
                  required
                />
                <InputField
                  label="Classes (comma-separated)"
                  value={regForm.classes}
                  onChange={(v) => setRegForm({ ...regForm, classes: v })}
                />
                <InputField
                  label="Sections (comma-separated)"
                  value={regForm.sections}
                  onChange={(v) => setRegForm({ ...regForm, sections: v })}
                />
                <div className="md:col-span-2">
                  <InputField
                    label="Facilities (comma-separated)"
                    value={regForm.facilities}
                    onChange={(v) => setRegForm({ ...regForm, facilities: v })}
                  />
                </div>
              </div>

              {/* Secure file uploads */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100">
                <FileField label="School Logo (Public)" onFile={setLogoFile} file={logoFile} />
                <FileField label="Owner CNIC Front (Private Vault)" onFile={setCnicFrontFile} file={cnicFrontFile} />
                <FileField label="Owner CNIC Back (Private Vault)" onFile={setCnicBackFile} file={cnicBackFile} />
              </div>

              {/* Modules */}
              <div className="pt-4 border-t border-slate-100">
                <p className="text-xs font-semibold text-[#0F172A] mb-3">Required ERP Modules</p>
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
                        {m.label}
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
                  {submitting ? 'Registering School...' : 'Register School & Generate PIN'}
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
                <div className="px-6 py-3.5 border-b border-slate-200 font-display text-sm font-semibold">
                  Monthly Invoices ({filteredInvoices.length})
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
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                            No invoices generated yet.
                          </td>
                        </tr>
                      ) : (
                        filteredInvoices.map((inv) => {
                          const bal = Math.max(0, inv.amountPkr - inv.discountPkr - inv.paidPkr);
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
                                {formatPkr(bal)}
                              </td>
                              <td className={`px-4 py-3 font-semibold ${STATUS_LABELS[inv.status]?.colorClass || ''}`}>
                                {STATUS_LABELS[inv.status]?.label || inv.status}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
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

          {/* AUDIT LOGS */}
          {tab === 'audit' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-end justify-between gap-3">
                <div className="font-display text-base font-semibold">
                  Security &amp; Operations Audit Trail ({auditLogs.length})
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
                    onClick={async () => {
                      const qs = new URLSearchParams();
                      if (auditSchoolId) qs.set('schoolId', auditSchoolId);
                      if (auditSearch) qs.set('search', auditSearch);
                      if (auditFrom) qs.set('from', auditFrom);
                      if (auditTo) qs.set('to', auditTo);
                      try {
                        const r = await apiRequest<{ logs: AuditItem[] }>(`/api/developer/audit-logs?${qs.toString()}`, { scope: 'developer' });
                        setAuditLogs(r.logs || []);
                      } catch (err) {
                        notify('err', err instanceof Error ? err.message : 'Unable to filter audit logs.');
                      }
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
                One-Time School Credentials
              </h3>
              <button onClick={() => setOneTimePin(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#B45309] bg-amber-50 border border-amber-200 rounded-lg p-3 leading-relaxed">
              {oneTimePin.notice}
            </p>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 font-mono space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">School Code</span>
                <span className="font-bold text-[#0F172A]">{oneTimePin.schoolCode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">8-Digit PIN</span>
                <span className="font-bold text-[#0B4F3F] tracking-widest">{oneTimePin.plainPin}</span>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `School Code: ${oneTimePin.schoolCode}\nPIN: ${oneTimePin.plainPin}`
                  );
                  notify('ok', 'Copied to clipboard.');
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
