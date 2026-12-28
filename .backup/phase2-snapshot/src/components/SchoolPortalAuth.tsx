import React, { useState } from 'react';
import { ArrowLeft, Building2 } from 'lucide-react';
import { apiRequest, setSchoolToken } from '../lib/api';
import type { AuthUser } from '../lib/types';

interface SchoolPortalAuthProps {
  onAuthenticated: (user: AuthUser) => void;
  onBack: () => void;
}

type PortalRoleTab = 'SCHOOL_ADMIN' | 'TEACHER' | 'ACCOUNTANT' | 'PARENT' | 'STUDENT';

const ROLE_TABS: Array<{ key: PortalRoleTab; label: string }> = [
  { key: 'SCHOOL_ADMIN', label: 'School Admin' },
  { key: 'TEACHER', label: 'Teacher' },
  { key: 'ACCOUNTANT', label: 'Accountant' },
  { key: 'PARENT', label: 'Parent' },
  { key: 'STUDENT', label: 'Student' },
];

export const SchoolPortalAuth: React.FC<SchoolPortalAuthProps> = ({ onAuthenticated, onBack }) => {
  const [role, setRole] = useState<PortalRoleTab>('SCHOOL_ADMIN');
  const [adminMode, setAdminMode] = useState<'pin' | 'password'>('pin');
  const [schoolCode, setSchoolCode] = useState('');
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (role === 'SCHOOL_ADMIN' && adminMode === 'pin') {
        const res = await apiRequest<{ token: string; user: AuthUser }>(
          '/api/auth/school/pin-login',
          {
            method: 'POST',
            body: { schoolCode, pin },
          }
        );
        setSchoolToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser }>(
          '/api/auth/school/login',
          {
            method: 'POST',
            body: { schoolCode, email, password, role },
          }
        );
        setSchoolToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0F172A] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          EdVance Pakistan
        </button>
        <span className="text-xs text-slate-500">School Login Portal</span>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-lg bg-[#ECF4F1] text-[#0B4F3F] flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-[#0F172A]">School Portal Sign In</h1>
              <p className="text-xs text-slate-500">
                Strictly isolated access · Each account is restricted to its own school
              </p>
            </div>
          </div>

          {/* Role selector */}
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
                {tab.label}
              </button>
            ))}
          </div>

          {role === 'SCHOOL_ADMIN' && (
            <div className="flex gap-4 mb-5 text-xs border-b border-slate-200">
              <button
                type="button"
                onClick={() => setAdminMode('pin')}
                className={`pb-2 font-medium border-b-2 transition-colors cursor-pointer ${
                  adminMode === 'pin'
                    ? 'border-[#0B4F3F] text-[#0B4F3F]'
                    : 'border-transparent text-slate-500'
                }`}
              >
                School Code + 8-Digit PIN
              </button>
              <button
                type="button"
                onClick={() => setAdminMode('password')}
                className={`pb-2 font-medium border-b-2 transition-colors cursor-pointer ${
                  adminMode === 'password'
                    ? 'border-[#0B4F3F] text-[#0B4F3F]'
                    : 'border-transparent text-slate-500'
                }`}
              >
                Email + Password
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 text-xs text-[#B91C1C] bg-red-50 border border-red-200 rounded-lg p-3">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Unique School Code
              </label>
              <input
                type="text"
                required
                value={schoolCode}
                onChange={(e) => setSchoolCode(e.target.value.toUpperCase())}
                placeholder="EDV-ABCD-1234"
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
              />
            </div>

            {role === 'SCHOOL_ADMIN' && adminMode === 'pin' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  8-Digit Secure PIN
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
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Account Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@school.edu.pk"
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
              {submitting ? 'Signing In...' : `Sign In as ${ROLE_TABS.find((t) => t.key === role)?.label}`}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
};
