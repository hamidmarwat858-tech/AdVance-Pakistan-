import React, { useState } from 'react';
import { ArrowLeft, Building2 } from 'lucide-react';
import { apiRequest, setSchoolToken } from '../lib/api';
import type { AuthUser } from '../lib/types';

interface SchoolPortalAuthProps {
  onAuthenticated: (user: AuthUser) => void;
  onBack: () => void;
}

type PortalRoleTab = 'SCHOOL_ADMIN' | 'TEACHER' | 'ACCOUNTANT' | 'PARENT' | 'STUDENT';

const ROLE_TABS: Array<{ key: PortalRoleTab; label: string; urdu: string }> = [
  { key: 'SCHOOL_ADMIN', label: 'School Admin', urdu: 'اسکول ایڈمن' },
  { key: 'TEACHER', label: 'Teacher', urdu: 'استاد' },
  { key: 'ACCOUNTANT', label: 'Accountant', urdu: 'اکاؤنٹنٹ' },
  { key: 'PARENT', label: 'Parent', urdu: 'والدین' },
  { key: 'STUDENT', label: 'Student', urdu: 'طالب علم' },
];

export const SchoolPortalAuth: React.FC<SchoolPortalAuthProps> = ({ onAuthenticated, onBack }) => {
  const [lang, setLang] = useState<'en' | 'ur'>('en');
  const isUr = lang === 'ur';
  const [role, setRole] = useState<PortalRoleTab>('SCHOOL_ADMIN');
  const [adminMode, setAdminMode] = useState<'activate' | 'password' | 'pin'>('password');
  const [schoolCode, setSchoolCode] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset' | 'change_temp'>('login');
  const [resetToken, setResetToken] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      if (mode === 'forgot') {
        const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/school/forgot-password', {
          method: 'POST',
          body: { schoolCode, identifier, email: identifier },
        });
        setNotice(res.message);
        return;
      }
      if (mode === 'reset') {
        const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/school/reset-password', {
          method: 'POST',
          body: { token: resetToken, newPassword },
        });
        setNotice(res.message);
        setResetToken('');
        setNewPassword('');
        setMode('login');
        return;
      }
      if (mode === 'change_temp') {
        const res = await apiRequest<{ token: string; user: AuthUser }>(
          '/api/auth/school/change-temp-password',
          {
            method: 'POST',
            body: { schoolCode, identifier, currentPassword: password, newPassword },
          }
        );
        setSchoolToken(res.token);
        onAuthenticated(res.user);
        return;
      }

      if (role === 'SCHOOL_ADMIN' && adminMode === 'activate') {
        const res = await apiRequest<{ token: string; user: AuthUser }>(
          '/api/auth/school/activate',
          {
            method: 'POST',
            body: { schoolCode, identifier, pin, newPassword },
          }
        );
        setSchoolToken(res.token);
        onAuthenticated(res.user);
      } else if (role === 'SCHOOL_ADMIN' && adminMode === 'pin') {
        const res = await apiRequest<{ token: string; user: AuthUser }>(
          '/api/auth/school/pin-login',
          {
            method: 'POST',
            body: { schoolCode, identifier, pin },
          }
        );
        setSchoolToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser }>(
          '/api/auth/school/login',
          {
            method: 'POST',
            body: { schoolCode, identifier, email: identifier, password, role },
          }
        );
        setSchoolToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign in failed.';
      if (/first-time activation/i.test(msg)) {
        setRole('SCHOOL_ADMIN');
        setAdminMode('activate');
        setMode('login');
      } else if (/temporary password detected/i.test(msg)) {
        setMode('change_temp');
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div dir={isUr ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0F172A] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          EdVance Pakistan
        </button>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500 hidden sm:inline">
            {isUr ? 'ادارہ لاگ ان پورٹل' : 'Institution Login Portal'}
          </span>
          <button
            type="button"
            onClick={() => setLang((l) => (l === 'en' ? 'ur' : 'en'))}
            className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            {isUr ? 'English' : 'اردو'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-lg bg-[#ECF4F1] text-[#0B4F3F] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-[#0F172A]">
                {mode === 'forgot'
                  ? isUr ? 'پاس ورڈ بھول گئے؟' : 'Forgot Account Password'
                  : mode === 'reset'
                  ? isUr ? 'پاس ورڈ ری سیٹ کریں' : 'Reset Account Password'
                  : mode === 'change_temp'
                  ? isUr ? 'مستقل پاس ورڈ سیٹ کریں' : 'Set Permanent Password'
                  : isUr ? 'اسکول پورٹل سائن ان' : 'School Portal Sign In'}
              </h1>
              <p className="text-xs text-slate-500">
                {isUr
                  ? 'مکمل محفوظ رسائی · ہر اکاؤنٹ صرف اپنے ادارے تک محدود ہے'
                  : 'Strictly isolated access · Each account is restricted to its own institution'}
              </p>
            </div>
          </div>

          {mode === 'login' && (
            <>
              <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg mb-5">
                {ROLE_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setRole(tab.key);
                      setError('');
                    }}
                    className={`flex-1 min-w-[90px] px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      role === tab.key
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {isUr ? tab.urdu : tab.label}
                  </button>
                ))}
              </div>

              {role === 'SCHOOL_ADMIN' && (
                <div className="flex flex-wrap gap-4 mb-5 text-xs border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('password');
                      setError('');
                    }}
                    className={`pb-2 font-medium border-b-2 transition-colors cursor-pointer ${
                      adminMode === 'password'
                        ? 'border-[#0B4F3F] text-[#0B4F3F]'
                        : 'border-transparent text-slate-500'
                    }`}
                  >
                    {isUr ? 'یوزرنیم / ای میل + پاس ورڈ' : 'Username / Email + Password'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('activate');
                      setError('');
                    }}
                    className={`pb-2 font-medium border-b-2 transition-colors cursor-pointer ${
                      adminMode === 'activate'
                        ? 'border-[#0B4F3F] text-[#0B4F3F]'
                        : 'border-transparent text-slate-500'
                    }`}
                  >
                    {isUr ? 'پہلی بار ایکٹیویشن (پن)' : 'First-Time Activation (PIN)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminMode('pin');
                      setError('');
                    }}
                    className={`pb-2 font-medium border-b-2 transition-colors cursor-pointer ${
                      adminMode === 'pin'
                        ? 'border-[#0B4F3F] text-[#0B4F3F]'
                        : 'border-transparent text-slate-500'
                    }`}
                  >
                    {isUr ? 'پن لاگ ان' : 'Legacy PIN Login'}
                  </button>
                </div>
              )}
            </>
          )}

          {error && (
            <div className="mb-4 text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg p-3">
              {error}
            </div>
          )}

          {notice && (
            <div className="mb-4 text-xs text-[#0B4F3F] bg-[#ECF4F1] border border-[#0B4F3F]/20 rounded-lg p-3">
              {notice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {isUr ? 'منفرد اسکول کوڈ' : 'Unique School Code'}
                </label>
                <input
                  type="text"
                  required
                  value={schoolCode}
                  onChange={(e) => setSchoolCode(e.target.value.toUpperCase())}
                  placeholder="EDV-ABCD-1234"
                  className="w-full px-3.5 py-2.5 text-sm font-mono ltr-force border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                />
              </div>
            )}

            {mode === 'forgot' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {isUr ? 'رجسٹرڈ یوزرنیم یا ای میل' : 'Registered Username or Email'}
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={isUr ? 'alnoor.admin یا user@school.edu.pk' : 'alnoor.admin or user@school.edu.pk'}
                  className="w-full px-3.5 py-2.5 text-sm ltr-force border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                />
              </div>
            ) : mode === 'reset' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Single-Use Reset Token
                  </label>
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste token from email"
                    className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    New Password (min. 8 characters)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
              </>
            ) : mode === 'change_temp' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Admin Username or Email
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="admin.user or admin@school.edu.pk"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Current Temporary Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    New Permanent Password (min. 10 characters)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Choose a strong permanent password"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
              </>
            ) : role === 'SCHOOL_ADMIN' && adminMode === 'activate' ? (
              <>
                <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                  {isUr
                    ? 'پہلی بار ایکٹیویشن کے لیے اسکول کوڈ، ایڈمن یوزرنیم یا ای میل، عارضی 8 ہندسوں کا پن اور نیا مستقل پاس ورڈ درکار ہے۔'
                    : 'Multi-factor activation requires your School Code, Admin username/email, temporary 8-digit PIN, and a new permanent password.'}
                </p>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    {isUr ? 'ایڈمن یوزرنیم یا ای میل' : 'Admin Username or Email'}
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="alnoor.admin or admin@school.edu.pk"
                    className="w-full px-3.5 py-2.5 text-sm ltr-force border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    {isUr ? 'عارضی 8 ہندسوں کا ایکٹیویشن پن' : 'Temporary 8-Digit Activation PIN'}
                  </label>
                  <input
                    type="password"
                    required
                    maxLength={8}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm font-mono ltr-force tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    {isUr ? 'نیا مستقل پاس ورڈ (کم از کم 10 حروف)' : 'New Permanent Password (min. 10 characters)'}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={isUr ? 'مضبوط مستقل پاس ورڈ منتخب کریں' : 'Set permanent Admin password'}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
              </>
            ) : role === 'SCHOOL_ADMIN' && adminMode === 'pin' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Admin Username or Email (Required factor)
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="alnoor.admin or admin@school.edu.pk"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    8-Digit PIN
                  </label>
                  <input
                    type="password"
                    required
                    maxLength={8}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    {role === 'SCHOOL_ADMIN' ? 'Admin Username or Email' : 'Account Email'}
                  </label>
                  <input
                    type={role === 'SCHOOL_ADMIN' ? 'text' : 'email'}
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={role === 'SCHOOL_ADMIN' ? 'alnoor.admin or admin@school.edu.pk' : 'user@school.edu.pk'}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {submitting
                ? isUr ? 'براہ کرم انتظار کریں...' : 'Please wait...'
                : mode === 'forgot'
                ? isUr ? 'ری سیٹ ٹوکن بھیجیں' : 'Send Reset Token'
                : mode === 'reset'
                ? isUr ? 'پاس ورڈ ری سیٹ کریں' : 'Reset Password'
                : mode === 'change_temp'
                ? isUr ? 'پاس ورڈ اپڈیٹ کریں اور لاگ ان ہوں' : 'Update Password & Sign In'
                : role === 'SCHOOL_ADMIN' && adminMode === 'activate'
                ? isUr ? 'ایڈمن اکاؤنٹ فعال کریں' : 'Activate Admin Account'
                : isUr
                ? `${ROLE_TABS.find((t) => t.key === role)?.urdu} کے طور پر لاگ ان ہوں`
                : `Sign In as ${ROLE_TABS.find((t) => t.key === role)?.label}`}
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between text-xs">
            {mode === 'login' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setError('');
                    setNotice('');
                  }}
                  className="text-[#0B4F3F] hover:underline cursor-pointer"
                >
                  {isUr ? 'پاس ورڈ بھول گئے؟' : 'Forgot password?'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('reset');
                    setError('');
                    setNotice('');
                  }}
                  className="text-slate-600 hover:underline cursor-pointer"
                >
                  {isUr ? 'ری سیٹ ٹوکن ہے؟' : 'Have a reset token?'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setNotice('');
                  }}
                  className="text-slate-600 hover:underline cursor-pointer"
                >
                  {isUr ? 'لاگ ان پر واپس جائیں' : 'Back to Sign In'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode(mode === 'forgot' ? 'reset' : 'forgot');
                    setError('');
                    setNotice('');
                  }}
                  className="text-[#0B4F3F] hover:underline cursor-pointer"
                >
                  {mode === 'forgot'
                    ? isUr ? 'ٹوکن درج کریں' : 'Enter reset token'
                    : isUr ? 'ٹوکن حاصل کریں' : 'Request token'}
                </button>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
