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
    setSubmitting(true);
    try {
      const endpoint = isSetup ? '/api/auth/developer/setup' : '/api/auth/developer/login';
      const payload = isSetup ? { name, email, password } : { email, password };
      const res = await apiRequest<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: payload,
      });
      setDeveloperToken(res.token);
      onAuthenticated(res.user);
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
                    {isSetup ? 'Initialize Developer Account' : 'Developer Sign In'}
                  </h1>
                  <p className="text-xs text-slate-500">
                    {isSetup
                      ? 'One-time setup · Locks permanently after claiming'
                      : 'Restricted platform operator authentication'}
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

              <form onSubmit={handleSubmit} className="space-y-4">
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

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting
                    ? 'Verifying...'
                    : isSetup
                    ? 'Claim Developer Console'
                    : 'Sign In to Console'}
                </button>
              </form>

              {status && (
                <div className="mt-6 pt-4 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
                  <span>
                    Database: {status.database.activeBackend === 'mongodb' ? 'MongoDB (Mongoose)' : 'SQLite (.data)'}
                  </span>
                  <span>Redis: {status.integrations.redisConfigured ? 'Connected' : 'Not set'}</span>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
};
