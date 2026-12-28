import React, { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react';
import { apiRequest, setDeveloperToken } from '../lib/api';
import type { AuthUser, SystemStatus } from '../lib/types';

interface DeveloperAuthProps {
  onAuthenticated: (user: AuthUser) => void;
  onBack: () => void;
}

export const DeveloperAuth: React.FC<DeveloperAuthProps> = ({ onAuthenticated, onBack }) => {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2fa, setRequires2fa] = useState(false);

  const [mode, setMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    apiRequest<SystemStatus>('/api/system/status')
      .then((res) => setStatus(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to reach server.'))
      .finally(() => setLoading(false));
  }, []);

  const isSetup = Boolean(status?.setupRequired);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      if (mode === 'forgot') {
        const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/developer/forgot-password', {
          method: 'POST',
          body: { email },
        });
        setNotice(res.message);
        return;
      }
      if (mode === 'reset') {
        const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/developer/reset-password', {
          method: 'POST',
          body: { token: resetToken, newPassword },
        });
        setNotice(res.message);
        setResetToken('');
        setNewPassword('');
        setMode('login');
        return;
      }

      const endpoint = isSetup ? '/api/auth/developer/setup' : '/api/auth/developer/login';
      const payload = isSetup
        ? { name, email, password }
        : { email, password, ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}) };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data?.requires2fa) {
          setRequires2fa(true);
        }
        throw new Error(data?.error || 'Authentication failed.');
      }
      setDeveloperToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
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
        <span className="text-xs text-slate-500">Private Developer Console</span>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
          {loading ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-6 w-48 bg-slate-200 rounded" />
              <div className="h-4 w-full bg-slate-100 rounded" />
              <div className="h-10 w-full bg-slate-100 rounded mt-6" />
              <div className="h-10 w-full bg-slate-100 rounded" />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-[#ECF4F1] text-[#0B4F3F] flex items-center justify-center">
                  {isSetup ? <KeyRound className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
                </div>
                <div>
                  <h1 className="font-display text-xl font-bold text-[#0F172A]">
                    {isSetup
                      ? 'Initialize Developer Account'
                      : mode === 'forgot'
                      ? 'Forgot Developer Password'
                      : mode === 'reset'
                      ? 'Reset Developer Password'
                      : 'Developer Sign In'}
                  </h1>
                  <p className="text-xs text-slate-500">
                    {isSetup
                      ? 'One-time setup · Locks permanently after claiming'
                      : mode === 'login'
                      ? 'Restricted platform operator authentication'
                      : 'Single-use expiring reset token verification'}
                  </p>
                </div>
              </div>

              {isSetup && (
                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-5 leading-relaxed">
                  No developer password is configured in environment secrets yet. Create your private administrator account below. It is securely hashed on the server and never shared with schools.
                </p>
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
                {mode === 'forgot' && !isSetup ? (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Developer Account Email
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="admin@edvance.pk"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      {submitting ? 'Requesting...' : 'Send Reset Token'}
                    </button>
                  </>
                ) : mode === 'reset' && !isSetup ? (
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
                        New Password (min. 10 characters)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={10}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="••••••••••"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      {submitting ? 'Updating...' : 'Reset Password'}
                    </button>
                  </>
                ) : (
                  <>
                    {isSetup && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">
                          Full Name
                        </label>
                        <input
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Platform Owner"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Developer Email
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="admin@edvance.pk"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        {isSetup ? 'Password (min. 10 characters)' : 'Password'}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={isSetup ? 10 : 1}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••••"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
                      />
                    </div>

                    {!isSetup && requires2fa && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">
                          6-Digit Authenticator Code (2FA)
                        </label>
                        <input
                          type="text"
                          required
                          inputMode="numeric"
                          maxLength={6}
                          value={totpCode}
                          onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="000000"
                          className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest border border-[#0B4F3F] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      {submitting
                        ? 'Verifying...'
                        : isSetup
                        ? 'Claim Developer Console'
                        : requires2fa
                        ? 'Verify Code & Sign In'
                        : 'Sign In to Console'}
                    </button>
                  </>
                )}
              </form>

              {!isSetup && (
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
                        Forgot password?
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
                        Have a reset token?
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
                        Back to Sign In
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
                        {mode === 'forgot' ? 'Enter reset token' : 'Request token'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {status && (
                <div className="mt-6 pt-4 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
                  <span>
                    Database: {status.database.activeBackend === 'mongodb' ? 'MongoDB (Mongoose)' : 'SQLite (.data)'}
                  </span>
                  <span>
                    Queue: {status.queue?.mode === 'bullmq' ? 'Redis/BullMQ' : 'Local Timer'}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
