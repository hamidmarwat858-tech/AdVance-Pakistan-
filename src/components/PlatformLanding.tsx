import React, { useEffect, useState } from 'react';
import { ArrowRight, Building2, Globe, Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface PublicSchoolItem {
  id: string;
  name: string;
  slug: string;
  city: string;
  academicSession: string;
  logoUrl: string;
  status: string;
}

interface PlatformLandingProps {
  onOpenDeveloper: () => void;
  onOpenSchoolPortal: () => void;
  onOpenSchoolSite: (slug: string) => void;
}

export const PlatformLanding: React.FC<PlatformLandingProps> = ({
  onOpenDeveloper,
  onOpenSchoolPortal,
  onOpenSchoolSite,
}) => {
  const [schools, setSchools] = useState<PublicSchoolItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ schools: PublicSchoolItem[] }>('/api/public/schools')
      .then((res) => setSchools(res.schools || []))
      .catch(() => setSchools([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            EdVance Pakistan
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#systems" className="hover:text-[#0B4F3F] transition-colors whitespace-nowrap shrink-0">
              Platform
            </a>
            <a href="#capabilities" className="hover:text-[#0B4F3F] transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#security" className="hover:text-[#0B4F3F] transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
            <a href="#directory" className="hover:text-[#0B4F3F] transition-colors whitespace-nowrap shrink-0">
              School Sites
            </a>
          </nav>
          <button
            onClick={onOpenDeveloper}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Developer Console
          </button>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="max-w-[1280px] mx-auto px-6 py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-2">
              <div className="space-y-6">
                <p className="text-xs font-medium text-[#0B4F3F] tracking-wide">
                  Next-Gen School &amp; Institute ERP · Multi-Tenant SaaS
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-[#0F172A] leading-[1.08]"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
                >
                  One platform for school governance, ERP operations, and public websites
                </h1>
                <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                  EdVance Pakistan gives platform operators complete subscription, agreement, and ledger control while delivering strictly isolated ERP dashboards and branded public websites to every registered school.
                </p>
              </div>
              <div className="pt-8 flex flex-wrap items-center gap-4">
                <button
                  onClick={onOpenSchoolPortal}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  Open School Portal
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={onOpenDeveloper}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#0F172A] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  Developer Sign In
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-72 sm:h-96 lg:h-full min-h-[340px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                <img
                  src="/src/assets/images/edvance_hero_campus_1798367941197.jpg"
                  alt="Modern Pakistani school campus courtyard"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-slate-950/15 to-transparent" />
                <div className="absolute bottom-5 left-5 right-5 text-white">
                  <p className="text-sm font-semibold">Three interconnected institutional systems</p>
                  <p className="text-xs text-slate-200 mt-0.5">
                    Private Developer Control · Isolated Tenant ERPs · Individual School Microsites
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column Architectural Strip */}
          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border-t border-b border-slate-200 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-white">
            {[
              { label: 'Architecture', value: 'Multi-Tenant Isolated' },
              { label: 'Agreements', value: 'Touch Signature & PDF' },
              { label: 'Languages', value: 'English & اردو (RTL)' },
              { label: 'School Sites', value: '8 Built-in Sections' },
            ].map((item) => (
              <div key={item.label} className="px-6 py-5">
                <p className="text-xs text-slate-500">{item.label}</p>
                <p className="font-display text-base font-semibold text-[#0F172A] mt-1">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Three Systems Overview */}
        <section id="systems" className="max-w-[1280px] mx-auto px-6 py-16">
          <div className="max-w-2xl mb-10">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
              Three connected systems built for Pakistan’s institutions
            </h2>
            <p className="text-sm text-slate-600 mt-2">
              Every module enforces strict role boundaries so school staff never access platform billing controls, and no school can ever view another school’s records.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <article className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="h-44 overflow-hidden bg-slate-100">
                <img
                  src="/src/assets/images/edvance_admin_desk_1798367943350.jpg"
                  alt="School governance desk and ledger"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                <div>
                  <p className="text-xs text-slate-500">01 · Platform Operator</p>
                  <h3 className="font-display text-lg font-semibold text-[#0F172A] mt-1">
                    Private Developer Dashboard
                  </h3>
                  <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                    Register schools, store owner CNIC front and back privately, generate one-time 8-digit PINs, sign PDF agreements, toggle ERP modules, manage suspensions, and reconcile monthly PKR ledgers.
                  </p>
                </div>
                <button
                  onClick={onOpenDeveloper}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B4F3F] hover:underline cursor-pointer self-start"
                >
                  Open Developer Console
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>

            <article className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="h-44 overflow-hidden bg-slate-100">
                <img
                  src="/src/assets/images/edvance_classroom_modern_1798367942926.jpg"
                  alt="Modern school classroom and laboratory"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                <div>
                  <p className="text-xs text-slate-500">02 · School Staff &amp; Families</p>
                  <h3 className="font-display text-lg font-semibold text-[#0F172A] mt-1">
                    Isolated School ERP
                  </h3>
                  <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                    Students, staff accounts, QR and manual attendance, fee challans, payroll, exams, DMC PDFs, certificates, homework, timetables, Urdu/English support, and tenant backup/restore.
                  </p>
                </div>
                <button
                  onClick={onOpenSchoolPortal}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B4F3F] hover:underline cursor-pointer self-start"
                >
                  Sign In to School ERP
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>

            <article className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="h-44 overflow-hidden bg-slate-100">
                <img
                  src="/src/assets/images/edvance_library_hall_1798367942613.jpg"
                  alt="Sunlit school library hall"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                <div>
                  <p className="text-xs text-slate-500">03 · Public Identity</p>
                  <h3 className="font-display text-lg font-semibold text-[#0F172A] mt-1">
                    Individual School Websites
                  </h3>
                  <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                    Branded websites featuring Home, About, Programs, Online Admission, Staff Profiles, Top 3 Academic Toppers, Verified Online Results lookup, and Contact details.
                  </p>
                </div>
                <a
                  href="#directory"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B4F3F] hover:underline self-start"
                >
                  Browse Registered Sites
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </article>
          </div>
        </section>

        {/* Capabilities & Security Band */}
        <section id="capabilities" className="bg-white border-t border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-5">
              <h2 id="security" className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
                Engineered for tenant isolation and financial accountability
              </h2>
              <p className="text-sm text-slate-600 mt-3 leading-relaxed">
                Unpaid subscriptions suspend access after the configured grace period without ever deleting a school’s historical student, attendance, or exam records.
              </p>
            </div>
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6">
              {[
                {
                  icon: ShieldCheck,
                  title: 'Backend-enforced RBAC',
                  desc: 'Every API route validates the session role and binds queries to the verified school ID from the token.',
                },
                {
                  icon: Lock,
                  title: 'Private CNIC & PIN vault',
                  desc: 'Owner CNIC scans live outside public folders and serve only to the Developer. 8-digit PINs are scrypt-hashed.',
                },
                {
                  icon: Building2,
                  title: 'Ledger & overdue engine',
                  desc: 'Tracks monthly invoices, manual payments, discounts, adjustments, refunds, and grace-period suspensions.',
                },
                {
                  icon: Globe,
                  title: 'Verified online results',
                  desc: 'Parents and students verify roll number plus Date of Birth, B-Form, or guardian mobile before seeing marks.',
                },
              ].map((cap) => {
                const Icon = cap.icon;
                return (
                  <div key={cap.title} className="space-y-2">
                    <Icon className="w-5 h-5 text-[#0B4F3F]" />
                    <h3 className="font-display text-sm font-semibold text-[#0F172A]">{cap.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{cap.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Live Published Schools Directory (Zero Fake Schools) */}
        <section id="directory" className="max-w-[1280px] mx-auto px-6 py-16">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
                Published school websites
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Live directory loaded directly from registered schools with the Public Website module enabled.
              </p>
            </div>
            <button
              onClick={onOpenDeveloper}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto cursor-pointer"
            >
              Register a School
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : schools.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Building2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <p className="font-display text-base font-semibold text-[#0F172A]">
                No schools published yet
              </p>
              <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
                Register your first school from the private Developer Console to automatically provision its ERP dashboard and public website.
              </p>
              <button
                onClick={onOpenDeveloper}
                className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg transition-colors cursor-pointer"
              >
                Open Developer Console
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {schools.map((s) => (
                <div
                  key={s.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-4 hover:border-[#0B4F3F]/40 transition-colors"
                >
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-semibold text-[#0F172A] truncate">
                      {s.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {s.city} · Session {s.academicSession}
                    </p>
                    <button
                      onClick={() => onOpenSchoolSite(s.slug)}
                      className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B4F3F] hover:underline cursor-pointer"
                    >
                      Visit School Website
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {s.logoUrl ? (
                    <img
                      src={s.logoUrl}
                      alt={`${s.name} logo`}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-lg object-contain border border-slate-200 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-[#ECF4F1] text-[#0B4F3F] font-display font-bold flex items-center justify-center shrink-0">
                      {s.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="bg-white border-t border-slate-200">
        <div className="max-w-[1280px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>EdVance Pakistan — Next-Gen School &amp; Institute ERP</span>
          <div className="flex items-center gap-6">
            <button onClick={onOpenSchoolPortal} className="hover:text-[#0F172A] cursor-pointer">
              School Portal
            </button>
            <button onClick={onOpenDeveloper} className="hover:text-[#0F172A] cursor-pointer">
              Developer Console
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
