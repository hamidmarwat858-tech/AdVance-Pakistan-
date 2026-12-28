import React, { useEffect, useState } from 'react';
import { ArrowLeft, Award, Mail, MapPin, Phone, Search } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface PublicSchoolSiteProps {
  slug: string;
  onBack: () => void;
  onOpenPortal: () => void;
}

interface SitePayload {
  school: {
    id: string;
    name: string;
    slug: string;
    schoolCode: string;
    city: string;
    address: string;
    primaryMobile: string;
    secondaryMobile: string;
    email: string;
    academicSession: string;
    institutionType?: 'school' | 'college' | 'school_and_college' | 'institute';
    classes: string[];
    classConfigs?: Array<{
      id: string;
      name: string;
      category: string;
      sections: Array<{ id: string; name: string }>;
    }>;
    facilities: string[];
    logoUrl: string;
    onlineAdmissionsEnabled: boolean;
    status: string;
  };
  site: {
    tagline: string;
    taglineUr?: string;
    aboutText: string;
    aboutTextUr?: string;
    primaryColor: string;
    secondaryColor: string;
    heroImageUrl: string;
    programs: string[];
    activities: string[];
    gallery?: Array<{ mediaId: string; url: string; caption: string }>;
    contactHours: string;
    showToppers: boolean;
    showStaff: boolean;
  };
  staff: Array<{
    id: string;
    name: string;
    designation: string;
    qualification: string;
    subject: string;
    photoUrl: string;
  }>;
  toppers: Array<{
    position: number;
    studentName: string;
    className: string;
    examTitle: string;
    percentage: number;
    obtainedMarks: number;
    totalMarks: number;
  }>;
}

export const PublicSchoolSite: React.FC<PublicSchoolSiteProps> = ({
  slug,
  onBack,
  onOpenPortal,
}) => {
  const [data, setData] = useState<SitePayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState<'en' | 'ur'>('en');

  // Online admission state
  const [adm, setAdm] = useState({
    studentName: '', fatherName: '', dateOfBirth: '', classId: '', applyingForClass: '',
    sectionId: '', section: '',
    parentMobile: '', email: '', previousSchool: '', address: '',
  });
  const [admResult, setAdmResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Secure online result lookup state
  const [rollNumber, setRollNumber] = useState('');
  const [verificationValue, setVerificationValue] = useState('');
  const [resultData, setResultData] = useState<{
    student: { name: string; fatherName: string; rollNumber: string; className: string; section: string };
    results: Array<{
      id: string; examTitle: string; obtainedMarks: number; totalMarks: number; percentage: number; grade: string; remarks: string;
      subjects: Array<{ name: string; obtained: number; total: number }>;
    }>;
  } | null>(null);
  const [resultError, setResultError] = useState('');

  useEffect(() => {
    setLoading(true);
    apiRequest<SitePayload>(`/api/public/schools/${encodeURIComponent(slug)}`)
      .then((res) => {
        setData(res);
        const firstCfg = res.school.classConfigs?.[0];
        if (firstCfg) {
          setAdm((p) => ({
            ...p,
            classId: firstCfg.id,
            applyingForClass: firstCfg.name,
            sectionId: firstCfg.sections?.[0]?.id || '',
            section: firstCfg.sections?.[0]?.name || '',
          }));
        } else if (res.school.classes?.length) {
          setAdm((p) => ({ ...p, applyingForClass: res.school.classes[0] }));
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Website not found.'))
      .finally(() => setLoading(false));
  }, [slug]);

  const handleAdmissionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdmResult(null);
    try {
      const res = await apiRequest<{ referenceNumber: string }>(
        `/api/public/schools/${encodeURIComponent(slug)}/admissions`,
        { method: 'POST', body: adm }
      );
      setAdmResult({
        ok: true,
        text: isUr
          ? `درخواست کامیابی سے جمع ہوگئی۔ آپ کا حوالہ نمبر: ${res.referenceNumber}`
          : `Application submitted successfully. Your reference number is ${res.referenceNumber}.`,
      });
      const firstCfg = data?.school.classConfigs?.[0];
      setAdm({
        studentName: '', fatherName: '', dateOfBirth: '',
        classId: firstCfg?.id || '',
        applyingForClass: firstCfg?.name || data?.school.classes[0] || '',
        sectionId: firstCfg?.sections?.[0]?.id || '',
        section: firstCfg?.sections?.[0]?.name || '',
        parentMobile: '', email: '', previousSchool: '', address: '',
      });
    } catch (err) {
      setAdmResult({ ok: false, text: err instanceof Error ? err.message : 'Submission failed.' });
    }
  };

  const handleResultLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setResultError('');
    setResultData(null);
    try {
      const res = await apiRequest<NonNullable<typeof resultData>>(
        `/api/public/schools/${encodeURIComponent(slug)}/results/lookup`,
        { method: 'POST', body: { rollNumber, verificationValue } }
      );
      setResultData(res);
    } catch (err) {
      setResultError(err instanceof Error ? err.message : 'Unable to verify result.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-slate-500">
        Loading school website...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] p-6 text-center space-y-4">
        <p className="font-display text-lg font-bold text-[#0F172A]">{error || 'School website unavailable'}</p>
        <button onClick={onBack} className="px-4 py-2 text-xs font-semibold text-white bg-[#0B4F3F] rounded-lg cursor-pointer">
          Back to EdVance Directory
        </button>
      </div>
    );
  }

  const brandColor = data.site.primaryColor || '#0B4F3F';
  const isUr = lang === 'ur';

  return (
    <div dir={isUr ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Branded 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={onBack} className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0" title="Back to directory">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <a href="#home" className="font-display text-base font-bold text-[#0F172A] truncate">
              {data.school.name}
            </a>
          </div>
          <nav className="hidden lg:flex items-center gap-5 text-xs font-medium text-slate-600">
            <a href="#about" className="hover:text-[#0F172A] whitespace-nowrap">{isUr ? 'تعارف' : 'About'}</a>
            <a href="#programs" className="hover:text-[#0F172A] whitespace-nowrap">{isUr ? 'پروگرامز' : 'Programs'}</a>
            <a href="#admissions" className="hover:text-[#0F172A] whitespace-nowrap">{isUr ? 'داخلے' : 'Admissions'}</a>
            <a href="#staff" className="hover:text-[#0F172A] whitespace-nowrap">{isUr ? 'اساتذہ' : 'Faculty'}</a>
            <a href="#results" className="hover:text-[#0F172A] whitespace-nowrap">{isUr ? 'نتائج' : 'Results'}</a>
            <a href="#contact" className="hover:text-[#0F172A] whitespace-nowrap">{isUr ? 'رابطہ' : 'Contact'}</a>
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setLang((l) => (l === 'en' ? 'ur' : 'en'))}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              {isUr ? 'English' : 'اردو'}
            </button>
            <button
              onClick={onOpenPortal}
              style={{ backgroundColor: brandColor }}
              className="px-4 py-2 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isUr ? 'پورٹل لاگ ان' : 'Portal Login'}
            </button>
          </div>
        </div>
      </header>

      {/* 1. Home Hero */}
      <section
        id="home"
        style={{ backgroundColor: brandColor }}
        className="text-white relative overflow-hidden"
      >
        {data.site.heroImageUrl && (
          <img
            src={data.site.heroImageUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-25"
          />
        )}
        <div className="relative max-w-[1200px] mx-auto px-6 py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8 space-y-4">
            <p className="text-xs text-white/80">
              {data.school.institutionType === 'college'
                ? isUr ? 'کالج' : 'College'
                : data.school.institutionType === 'school_and_college'
                ? isUr ? 'اسکول اینڈ کالج' : 'School & College'
                : data.school.institutionType === 'institute'
                ? isUr ? 'انسٹی ٹیوٹ' : 'Institute'
                : isUr ? 'اسکول' : 'School'}{' '}
              · {data.school.city} · {isUr ? 'تعلیمی سیشن' : 'Academic Session'} {data.school.academicSession}
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold leading-tight">
              {data.school.name}
            </h1>
            <p className="text-base sm:text-lg text-white/90 max-w-2xl">
              {isUr && data.site.taglineUr ? data.site.taglineUr : data.site.tagline}
            </p>
            <div className="pt-4 flex flex-wrap gap-3">
              {data.school.onlineAdmissionsEnabled && (
                <a href="#admissions" className="px-5 py-2.5 text-sm font-semibold bg-white text-[#0F172A] rounded-lg">
                  {isUr ? 'آن لائن داخلہ فارم' : 'Apply Online'}
                </a>
              )}
              <a href="#results" className="px-5 py-2.5 text-sm font-semibold border border-white/40 text-white rounded-lg">
                {isUr ? 'آن لائن نتائج چیک کریں' : 'Check Online Results'}
              </a>
            </div>
          </div>
          {data.school.logoUrl && (
            <div className="lg:col-span-4 flex lg:justify-end">
              <img
                src={data.school.logoUrl}
                alt={`${data.school.name} emblem`}
                referrerPolicy="no-referrer"
                className="w-32 h-32 sm:w-40 sm:h-40 rounded-2xl object-contain bg-white p-3"
              />
            </div>
          )}
        </div>
      </section>

      {/* 2. About School */}
      <section id="about" className="max-w-[1200px] mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-4">
          <h2 className="font-display text-2xl font-bold text-[#0F172A]">{isUr ? 'ہمارے اسکول کا تعارف' : 'About Our School'}</h2>
          <p className="text-xs text-slate-500 mt-1 ltr-force">{data.school.schoolCode}</p>
        </div>
        <div className="lg:col-span-8 space-y-5">
          <p className="text-sm sm:text-base text-slate-700 leading-relaxed whitespace-pre-line">
            {isUr && data.site.aboutTextUr ? data.site.aboutTextUr : data.site.aboutText}
          </p>
          {data.school.facilities.length > 0 && (
            <div className="pt-4 border-t border-slate-200">
              <p className="text-xs font-semibold text-slate-500 mb-2">{isUr ? 'کیمپس سہولیات' : 'Campus Facilities'}</p>
              <p className="text-sm text-slate-800">{data.school.facilities.join(' · ')}</p>
            </div>
          )}
        </div>
      </section>

      {/* Campus Photo Gallery */}
      {data.site.gallery && data.site.gallery.length > 0 && (
        <section className="max-w-[1200px] mx-auto px-6 pb-16">
          <h2 className="font-display text-xl font-bold mb-5">{isUr ? 'کیمپس گیلری' : 'Campus Gallery'}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {data.site.gallery.map((g) => (
              <figure key={g.mediaId} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <img src={g.url} alt={g.caption || 'Campus photo'} referrerPolicy="no-referrer" className="w-full h-44 object-cover" />
                {g.caption && <figcaption className="p-2.5 text-xs text-slate-600">{g.caption}</figcaption>}
              </figure>
            ))}
          </div>
        </section>
      )}

      {/* 3. Programs and Activities */}
      <section id="programs" className="bg-white border-t border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-6 py-16 grid grid-cols-1 md:grid-cols-2 gap-10">
          <div>
            <h2 className="font-display text-xl font-bold mb-4">
              {isUr ? 'تعلیمی پروگرامز اور کلاسز' : 'Academic Programs & Classes'}
            </h2>
            <ul className="space-y-2 text-sm text-slate-700">
              {data.school.classConfigs && data.school.classConfigs.length > 0
                ? data.school.classConfigs.map((cls) => (
                    <li key={cls.id} className="py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#0F172A]">{cls.name}</span>
                      {cls.sections.length > 0 && (
                        <span className="text-xs text-slate-500">
                          {isUr ? 'سیکشنز: ' : 'Sections: '}
                          {cls.sections.map((sec) => sec.name).join(', ')}
                        </span>
                      )}
                    </li>
                  ))
                : (data.site.programs.length ? data.site.programs : data.school.classes).map((p) => (
                    <li key={p} className="py-2 border-b border-slate-100">{p}</li>
                  ))}
            </ul>
          </div>
          <div>
            <h2 className="font-display text-xl font-bold mb-4">
              {isUr ? 'ہم نصابی سرگرمیاں' : 'Activities & Co-Curriculars'}
            </h2>
            {data.site.activities.length === 0 ? (
              <p className="text-sm text-slate-500">
                {isUr
                  ? 'ہم نصابی سرگرمیوں کا شیڈول جلد شائع کیا جائے گا۔'
                  : 'Co-curricular activities schedule will be published by the school administration.'}
              </p>
            ) : (
              <ul className="space-y-2 text-sm text-slate-700">
                {data.site.activities.map((act) => (
                  <li key={act} className="py-2 border-b border-slate-100">{act}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* 6. School Toppers (1st, 2nd, 3rd Positions) */}
      {data.site.showToppers && (
        <section id="toppers" className="max-w-[1200px] mx-auto px-6 py-16">
          <h2 className="font-display text-2xl font-bold mb-2">
            {isUr ? 'اسکول کے نمایاں طلبہ (پوزیشن ہولڈرز)' : 'School Academic Toppers'}
          </h2>
          <p className="text-xs text-slate-500 mb-6">
            {isUr
              ? 'تصدیق شدہ امتحانی نتائج کی بنیاد پر خودکار درجہ بندی۔'
              : 'Automatically ranked strictly from verified examination results.'}
          </p>
          {data.toppers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {isUr ? 'ابھی تک کوئی امتحانی نتیجہ شائع نہیں ہوا۔' : 'No examination results published yet.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {data.toppers.map((tp) => (
                <div key={tp.position} className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold" style={{ color: brandColor }}>
                    <span className="inline-flex items-center gap-1.5">
                      <Award className="w-4 h-4" />
                      {isUr
                        ? tp.position === 1 ? 'اول پوزیشن' : tp.position === 2 ? 'دوم پوزیشن' : 'سوم پوزیشن'
                        : tp.position === 1 ? '1st Position' : tp.position === 2 ? '2nd Position' : '3rd Position'}
                    </span>
                    <span className="font-mono tabular-nums ltr-force">{tp.percentage}%</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#0F172A]">{tp.studentName}</h3>
                  <p className="text-xs text-slate-500">
                    {tp.className} · {tp.examTitle} · <span className="ltr-force">{tp.obtainedMarks}/{tp.totalMarks}</span>
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 5. Staff Profiles */}
      {data.site.showStaff && (
        <section id="staff" className="bg-white border-t border-b border-slate-200">
          <div className="max-w-[1200px] mx-auto px-6 py-16">
            <h2 className="font-display text-2xl font-bold mb-6">
              {isUr ? 'اساتذہ اور عملہ' : 'Faculty & Staff Profiles'}
            </h2>
            {data.staff.length === 0 ? (
              <p className="text-sm text-slate-500">
                {isUr
                  ? 'اسکول انتظامیہ کی جانب سے عملے کی تفصیلات جلد شامل کی جائیں گی۔'
                  : 'Staff profiles will appear here once added by the school administration.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {data.staff.map((st) => (
                  <div key={st.id} className="border border-slate-200 rounded-xl overflow-hidden bg-[#F8FAFC]">
                    <div className="h-44 bg-slate-100 flex items-center justify-center overflow-hidden">
                      {st.photoUrl ? (
                        <img src={st.photoUrl} alt={st.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                      ) : (
                        <span className="font-display text-3xl font-bold text-slate-300">
                          {st.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="p-4">
                      <h3 className="font-display text-sm font-bold text-[#0F172A]">{st.name}</h3>
                      <p className="text-xs text-slate-600">{st.designation}</p>
                      <p className="text-[11px] text-slate-500 mt-1">{st.qualification}{st.subject ? ` · ${st.subject}` : ''}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* 4. Online Admission & 7. Secure Online Results */}
      <section className="max-w-[1200px] mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div id="admissions" className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <h2 className="font-display text-xl font-bold mb-1">
            {isUr ? 'آن لائن داخلہ' : 'Online Admission'}
          </h2>
          <p className="text-xs text-slate-500 mb-5">
            {isUr
              ? `${data.school.name} میں داخلے کے لیے درخواست جمع کروائیں۔`
              : `Submit an admission inquiry directly to ${data.school.name}.`}
          </p>
          {!data.school.onlineAdmissionsEnabled ? (
            <p className="text-sm text-slate-500">
              {isUr ? 'آن لائن داخلے فی الحال بند ہیں۔' : 'Online admissions are currently closed.'}
            </p>
          ) : (
            <form onSubmit={handleAdmissionSubmit} className="space-y-3">
              {admResult && (
                <div className={`text-xs p-3 rounded-lg border ${admResult.ok ? 'bg-[#ECF4F1] text-[#0B4F3F] border-[#0B4F3F]/20' : 'bg-red-50 text-[#B91C1C] border-red-200'}`}>
                  {admResult.text}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <input required placeholder={isUr ? 'طالب علم کا نام' : 'Student Name'} value={adm.studentName} onChange={(e) => setAdm({ ...adm, studentName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input required placeholder={isUr ? 'والد کا نام' : 'Father Name'} value={adm.fatherName} onChange={(e) => setAdm({ ...adm, fatherName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input required type="date" aria-label={isUr ? 'تاریخ پیدائش' : 'Date of Birth'} value={adm.dateOfBirth} onChange={(e) => setAdm({ ...adm, dateOfBirth: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                {data.school.classConfigs && data.school.classConfigs.length > 0 ? (
                  <select
                    required
                    aria-label={isUr ? 'مطلوبہ کلاس' : 'Applying For Class'}
                    value={adm.classId}
                    onChange={(e) => {
                      const found = data.school.classConfigs?.find((c) => c.id === e.target.value);
                      setAdm({
                        ...adm,
                        classId: e.target.value,
                        applyingForClass: found?.name || '',
                        sectionId: found?.sections?.[0]?.id || '',
                        section: found?.sections?.[0]?.name || '',
                      });
                    }}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">{isUr ? 'کلاس منتخب کریں' : 'Select Class'}</option>
                    {data.school.classConfigs.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                ) : (
                  <input required placeholder={isUr ? 'مطلوبہ کلاس' : 'Applying For Class'} value={adm.applyingForClass} onChange={(e) => setAdm({ ...adm, applyingForClass: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                )}
                {data.school.classConfigs && (() => {
                  const selectedCfg = data.school.classConfigs.find((c) => c.id === adm.classId);
                  if (!selectedCfg || !selectedCfg.sections?.length) return null;
                  return (
                    <select
                      aria-label={isUr ? 'سیکشن' : 'Preferred Section'}
                      value={adm.sectionId}
                      onChange={(e) => {
                        const sec = selectedCfg.sections.find((s) => s.id === e.target.value);
                        setAdm({ ...adm, sectionId: sec?.id || '', section: sec?.name || '' });
                      }}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {selectedCfg.sections.map((s) => (
                        <option key={s.id} value={s.id}>{isUr ? `سیکشن ${s.name}` : `Section ${s.name}`}</option>
                      ))}
                    </select>
                  );
                })()}
                <input required placeholder={isUr ? 'والدین کا موبائل نمبر' : 'Parent Mobile'} value={adm.parentMobile} onChange={(e) => setAdm({ ...adm, parentMobile: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input type="email" placeholder={isUr ? 'ای میل (اختیاری)' : 'Email (Optional)'} value={adm.email} onChange={(e) => setAdm({ ...adm, email: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <input required placeholder={isUr ? 'گھر کا پتہ' : 'Home Address'} value={adm.address} onChange={(e) => setAdm({ ...adm, address: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <button type="submit" style={{ backgroundColor: brandColor }} className="w-full py-2.5 text-xs font-semibold text-white rounded-lg cursor-pointer">
                {isUr ? 'داخلہ درخواست جمع کروائیں' : 'Submit Admission Application'}
              </button>
            </form>
          )}
        </div>

        <div id="results" className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <h2 className="font-display text-xl font-bold mb-1">
            {isUr ? 'محفوظ آن لائن نتائج' : 'Secure Online Results'}
          </h2>
          <p className="text-xs text-slate-500 mb-5">
            {isUr
              ? 'رول نمبر اور تاریخ پیدائش، ب فارم، یا والدین کے موبائل کے آخری 6+ ہندسوں سے تصدیق کریں۔'
              : 'Verify with Roll Number plus Date of Birth, B-Form, or Parent Mobile (last 6+ digits).'}
          </p>
          <form onSubmit={handleResultLookup} className="space-y-3">
            <input required placeholder={isUr ? 'طالب علم کا رول نمبر' : 'Student Roll Number'} value={rollNumber} onChange={(e) => setRollNumber(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <input required placeholder={isUr ? 'تاریخ پیدائش / ب فارم / موبائل نمبر' : 'Date of Birth / B-Form / Parent Mobile'} value={verificationValue} onChange={(e) => setVerificationValue(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <button type="submit" style={{ backgroundColor: brandColor }} className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold text-white rounded-lg cursor-pointer">
              <Search className="w-3.5 h-3.5" />
              {isUr ? 'تصدیق کریں اور نتیجہ دیکھیں' : 'Verify & View Result'}
            </button>
          </form>
          {resultError && <p className="mt-3 text-xs text-[#B91C1C]">{resultError}</p>}
          {resultData && (
            <div className="mt-5 pt-4 border-t border-slate-200 space-y-3 text-xs">
              <p className="font-semibold text-sm">{resultData.student.name} <span className="text-slate-500 font-normal">({resultData.student.className})</span></p>
              {resultData.results.length === 0 ? (
                <p className="text-slate-500">
                  {isUr ? 'اس رول نمبر کے لیے کوئی شائع شدہ نتیجہ دستیاب نہیں ہے۔' : 'No published results available for this roll number.'}
                </p>
              ) : (
                resultData.results.map((r) => (
                  <div key={r.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                    <div className="flex justify-between font-semibold">
                      <span>{r.examTitle}</span>
                      <span className="font-mono ltr-force">{r.percentage}% ({r.grade})</span>
                    </div>
                    <p className="text-slate-600 font-mono ltr-force">
                      {isUr ? 'کل نمبر' : 'Total'}: {r.obtainedMarks} / {r.totalMarks}
                    </p>
                    {r.subjects?.length > 0 && (
                      <div className="pt-1 border-t border-slate-200 space-y-0.5 text-[11px] text-slate-600">
                        {r.subjects.map((sub, i) => (
                          <div key={i} className="flex justify-between">
                            <span>{sub.name}</span>
                            <span className="font-mono ltr-force">{sub.obtained}/{sub.total}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </section>

      {/* 8. Contact Us */}
      <footer id="contact" className="bg-white border-t border-slate-200">
        <div className="max-w-[1200px] mx-auto px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8 text-sm">
          <div>
            <p className="font-display font-bold text-[#0F172A]">{data.school.name}</p>
            <p className="text-xs text-slate-500 mt-1">{data.site.contactHours}</p>
          </div>
          <div className="space-y-2 text-xs text-slate-600">
            <p className="flex items-center gap-2"><MapPin className="w-3.5 h-3.5 shrink-0" /> {data.school.address}, {data.school.city}</p>
            <p className="flex items-center gap-2 ltr-force"><Phone className="w-3.5 h-3.5 shrink-0" /> {data.school.primaryMobile}{data.school.secondaryMobile ? ` / ${data.school.secondaryMobile}` : ''}</p>
            <p className="flex items-center gap-2 ltr-force"><Mail className="w-3.5 h-3.5 shrink-0" /> {data.school.email}</p>
          </div>
          <div className="md:text-right text-xs text-slate-400">
            {isUr ? 'ایڈوانس پاکستان کے زیر انتظام' : 'Powered by EdVance Pakistan'}
          </div>
        </div>
      </footer>
    </div>
  );
};
