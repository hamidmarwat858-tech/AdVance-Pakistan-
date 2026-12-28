import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import {
  DEFAULT_CLASS_SUGGESTIONS,
  type ClassConfigItem,
  type InstitutionType,
} from '../lib/types';

interface ClassConfigBuilderProps {
  institutionType: InstitutionType;
  value: ClassConfigItem[];
  onChange: (next: ClassConfigItem[]) => void;
  studentCounts?: Record<string, number>;
  lang?: 'en' | 'ur';
}

function makeTempId(prefix = 'cls'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export const ClassConfigBuilder: React.FC<ClassConfigBuilderProps> = ({
  institutionType,
  value,
  onChange,
  studentCounts = {},
  lang = 'en',
}) => {
  const isUr = lang === 'ur';
  const [customClassName, setCustomClassName] = useState('');
  const [customSections, setCustomSections] = useState('A, B');
  const [sectionInputs, setSectionInputs] = useState<Record<string, string>>({});

  const suggestions = DEFAULT_CLASS_SUGGESTIONS[institutionType] || [];
  const activeClasses = value.filter((c) => c.enabled);
  const totalSections = activeClasses.reduce((sum, c) => sum + c.sections.length, 0);

  const toggleSuggested = (name: string, category: 'school' | 'college' | 'custom') => {
    const existing = value.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) {
      const enrolled = studentCounts[existing.name] || 0;
      if (existing.enabled && enrolled > 0) {
        onChange(value.map((c) => (c.id === existing.id ? { ...c, enabled: false } : c)));
      } else if (!existing.enabled) {
        onChange(value.map((c) => (c.id === existing.id ? { ...c, enabled: true } : c)));
      } else {
        onChange(value.filter((c) => c.id !== existing.id).map((c, idx) => ({ ...c, order: idx })));
      }
      return;
    }
    const next: ClassConfigItem = {
      id: makeTempId(),
      name,
      category,
      sections: ['A'],
      enabled: true,
      order: value.length,
    };
    onChange([...value, next]);
  };

  const addCustomClass = () => {
    const trimmed = customClassName.trim().replace(/\s+/g, ' ');
    if (!trimmed) return;
    if (value.some((c) => c.name.trim().toLowerCase() === trimmed.toLowerCase())) return;
    const secs = Array.from(
      new Set(
        customSections
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    const next: ClassConfigItem = {
      id: makeTempId('custom'),
      name: trimmed,
      category: institutionType === 'college' ? 'college' : 'custom',
      sections: secs.length ? secs : ['A'],
      enabled: true,
      order: value.length,
    };
    onChange([...value, next]);
    setCustomClassName('');
  };

  const renameClass = (id: string, name: string) => {
    onChange(value.map((c) => (c.id === id ? { ...c, name } : c)));
  };

  const toggleEnabled = (id: string) => {
    onChange(value.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c)));
  };

  const removeClass = (item: ClassConfigItem) => {
    const enrolled = studentCounts[item.name] || 0;
    if (enrolled > 0) {
      onChange(value.map((c) => (c.id === item.id ? { ...c, enabled: false } : c)));
      return;
    }
    onChange(value.filter((c) => c.id !== item.id).map((c, idx) => ({ ...c, order: idx })));
  };

  const moveClass = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= value.length) return;
    const copy = [...value];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    onChange(copy.map((c, i) => ({ ...c, order: i })));
  };

  const addSection = (classId: string) => {
    const raw = (sectionInputs[classId] || '').trim();
    if (!raw) return;
    const newSecs = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onChange(
      value.map((c) => {
        if (c.id !== classId) return c;
        const merged = [...c.sections];
        for (const s of newSecs) {
          if (!merged.some((x) => x.toLowerCase() === s.toLowerCase())) merged.push(s);
        }
        return { ...c, sections: merged };
      })
    );
    setSectionInputs((p) => ({ ...p, [classId]: '' }));
  };

  const removeSection = (classId: string, sec: string) => {
    onChange(
      value.map((c) =>
        c.id === classId ? { ...c, sections: c.sections.filter((s) => s !== sec) } : c
      )
    );
  };

  return (
    <div dir={isUr ? 'rtl' : 'ltr'} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[#0F172A]">
            {isUr ? 'کلاسز اور سیکشنز کی ترتیب *' : 'Classes & Sections Configuration *'}
          </p>
          <p className="text-[11px] text-slate-500">
            {isUr
              ? 'صرف وہی کلاسز منتخب کریں جو اس ادارے میں چلتی ہیں۔ نئی کلاسز شامل کریں، نام بدلیں، ترتیب بدلیں اور سیکشنز تفویض کریں۔'
              : 'Select only the classes this institution runs. Add custom classes, rename, reorder, and assign sections per class.'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs font-semibold text-[#0B4F3F] bg-[#ECF4F1] border border-[#0B4F3F]/20 rounded-lg px-3 py-1.5">
          <span>{isUr ? `فعال کلاسز: ${activeClasses.length}` : `Active Classes: ${activeClasses.length}`}</span>
          <span className="text-[#0B4F3F]/40">|</span>
          <span>{isUr ? `کل سیکشنز: ${totalSections}` : `Total Sections: ${totalSections}`}</span>
        </div>
      </div>

      {/* Suggested class selector chips (NOT auto-enabled) */}
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-600">
            {isUr ? 'تجویز کردہ کلاسز (منتخب / غیر منتخب کرنے کے لیے کلک کریں):' : 'Suggested classes (click to select / deselect):'}
          </span>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange(value.filter((c) => (studentCounts[c.name] || 0) > 0).map((c) => ({ ...c, enabled: false })))}
              className="text-[11px] text-slate-500 hover:text-[#B91C1C] cursor-pointer"
            >
              {isUr ? 'غیر استعمال شدہ ہٹائیں' : 'Clear unused'}
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((sug) => {
            const match = value.find((c) => c.name.trim().toLowerCase() === sug.name.toLowerCase());
            const active = Boolean(match && match.enabled);
            return (
              <button
                key={sug.name}
                type="button"
                onClick={() => toggleSuggested(sug.name, sug.category)}
                className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B4F3F] text-white border-[#0B4F3F]'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-[#0B4F3F]'
                }`}
              >
                {active ? '✓ ' : '+ '}
                {sug.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Add Custom Class */}
      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
        <div className="flex-1">
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            {isUr ? 'کسٹم کلاس / پروگرام شامل کریں' : 'Add Custom Class / Program'}
          </label>
          <input
            type="text"
            value={customClassName}
            onChange={(e) => setCustomClassName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomClass();
              }
            }}
            placeholder={isUr ? 'مثلاً: حفظ، پری میڈیکل، بی ایس سی ایس' : 'e.g., Hifz, Pre-Medical, BS CS Sem 1'}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
          />
        </div>
        <div className="sm:w-44">
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            {isUr ? 'ابتدائی سیکشنز' : 'Initial Sections'}
          </label>
          <input
            type="text"
            value={customSections}
            onChange={(e) => setCustomSections(e.target.value)}
            placeholder="A, B, C"
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30 focus:border-[#0B4F3F]"
          />
        </div>
        <button
          type="button"
          onClick={addCustomClass}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B4F3F] hover:bg-[#083D30] rounded-lg cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          {isUr ? 'کلاس شامل کریں' : 'Add Class'}
        </button>
      </div>

      {/* Selected Class Rows */}
      {value.length === 0 ? (
        <div className="text-xs text-slate-500 border border-dashed border-slate-300 rounded-lg p-5 text-center">
          {isUr
            ? 'ابھی کوئی کلاس منتخب نہیں کی گئی۔ اوپر دی گئی تجویز کردہ کلاسز میں سے منتخب کریں یا کسٹم کلاس شامل کریں۔'
            : 'No classes selected yet. Click suggested classes above or add a custom class.'}
        </div>
      ) : (
        <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
          {value.map((item, idx) => {
            const enrolled = studentCounts[item.name] || 0;
            return (
              <div
                key={item.id}
                className={`border rounded-lg p-3 space-y-2 ${
                  item.enabled ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-75'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveClass(idx, -1)}
                      className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                      title={isUr ? 'اوپر لے جائیں' : 'Move up'}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === value.length - 1}
                      onClick={() => moveClass(idx, 1)}
                      className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                      title={isUr ? 'نیچے لے جائیں' : 'Move down'}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <input
                    type="text"
                    value={item.name}
                    onChange={(e) => renameClass(item.id, e.target.value)}
                    className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B4F3F]/30"
                  />

                  <span className="text-[10px] uppercase tracking-wider text-slate-500 px-1.5 py-0.5 bg-slate-100 rounded">
                    {isUr
                      ? item.category === 'college' ? 'کالج' : item.category === 'school' ? 'اسکول' : 'کسٹم'
                      : item.category}
                  </span>

                  {enrolled > 0 && (
                    <span className="text-[11px] font-medium text-[#0B4F3F] bg-[#ECF4F1] px-2 py-0.5 rounded">
                      {isUr ? `${enrolled} طلبہ` : `${enrolled} student${enrolled === 1 ? '' : 's'}`}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleEnabled(item.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                      item.enabled
                        ? 'text-[#15803D] border-green-300 bg-green-50'
                        : 'text-slate-600 border-slate-300 bg-white'
                    }`}
                  >
                    {item.enabled ? (isUr ? 'فعال' : 'Enabled') : (isUr ? 'غیر فعال' : 'Disabled')}
                  </button>

                  <button
                    type="button"
                    onClick={() => removeClass(item)}
                    title={
                      enrolled > 0
                        ? isUr ? 'طلبہ منسلک رکھنے کے لیے کلاس بند کی جائے گی' : 'Disables class to keep students linked'
                        : isUr ? 'غیر استعمال شدہ کلاس ہٹائیں' : 'Remove unused class'
                    }
                    className="p-1 text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pl-1">
                  <span className="text-[11px] text-slate-500 mr-1">{isUr ? 'سیکشنز:' : 'Sections:'}</span>
                  {item.sections.map((sec) => (
                    <span
                      key={sec}
                      className="inline-flex items-center gap-1 text-xs bg-slate-100 text-slate-700 border border-slate-200 rounded px-2 py-0.5"
                    >
                      {sec}
                      <button
                        type="button"
                        onClick={() => removeSection(item.id, sec)}
                        className="text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  <div className="inline-flex items-center gap-1 ml-1">
                    <input
                      type="text"
                      value={sectionInputs[item.id] || ''}
                      onChange={(e) => setSectionInputs((p) => ({ ...p, [item.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addSection(item.id);
                        }
                      }}
                      placeholder={isUr ? '+ سیکشن (B)' : '+ Sec (e.g. B)'}
                      className="w-24 px-2 py-0.5 text-[11px] border border-slate-300 rounded"
                    />
                    <button
                      type="button"
                      onClick={() => addSection(item.id)}
                      className="px-2 py-0.5 text-[11px] font-medium text-[#0B4F3F] border border-[#0B4F3F]/30 rounded hover:bg-[#ECF4F1] cursor-pointer"
                    >
                      {isUr ? 'شامل' : 'Add'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
