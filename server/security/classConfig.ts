import crypto from 'node:crypto';
import { z } from 'zod';

export type InstitutionType = 'school' | 'college' | 'school_and_college' | 'institute';

export const INSTITUTION_TYPES: Array<{ value: InstitutionType; label: string }> = [
  { value: 'school', label: 'School' },
  { value: 'college', label: 'College' },
  { value: 'school_and_college', label: 'School & College' },
  { value: 'institute', label: 'Institute' },
];

export interface ClassConfigItem {
  id: string;
  name: string;
  category: 'school' | 'college' | 'custom';
  sections: string[];
  enabled: boolean;
  order: number;
}

export const classConfigItemSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1, 'Class name is required.').max(80, 'Class name too long.'),
  category: z.enum(['school', 'college', 'custom']).optional().default('custom'),
  sections: z
    .array(z.string().trim().min(1).max(20))
    .max(30, 'Too many sections in one class.')
    .optional()
    .default([]),
  enabled: z.boolean().optional().default(true),
  order: z.coerce.number().int().min(0).max(1000).optional(),
});

export const classConfigsArraySchema = z
  .array(classConfigItemSchema)
  .max(100, 'Maximum 100 classes allowed per institution.');

export function normalizeClassConfigs(rawItems: unknown): {
  items: ClassConfigItem[];
  error?: string;
} {
  let list: unknown = rawItems;
  if (typeof rawItems === 'string') {
    const t = rawItems.trim();
    if (!t) return { items: [] };
    try {
      list = JSON.parse(t);
    } catch {
      return { items: [], error: 'Invalid class configuration format.' };
    }
  }
  const parsed = classConfigsArraySchema.safeParse(list);
  if (!parsed.success) {
    return { items: [], error: parsed.error.issues[0]?.message || 'Invalid class configuration.' };
  }

  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const normalized: ClassConfigItem[] = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const item = parsed.data[i];
    const cleanName = item.name.trim().replace(/\s+/g, ' ');
    const lowerName = cleanName.toLowerCase();
    if (seenNames.has(lowerName)) {
      return { items: [], error: `Duplicate class name "${cleanName}". Each class must be unique.` };
    }
    seenNames.add(lowerName);

    let id = (item.id || '').trim();
    if (!id || seenIds.has(id)) {
      id = `cls-${crypto.randomUUID().slice(0, 12)}`;
    }
    seenIds.add(id);

    const seenSec = new Set<string>();
    const sections: string[] = [];
    for (const rawSec of item.sections || []) {
      const sec = rawSec.trim().replace(/\s+/g, ' ');
      if (!sec) continue;
      const key = sec.toLowerCase();
      if (!seenSec.has(key)) {
        seenSec.add(key);
        sections.push(sec);
      }
    }

    normalized.push({
      id,
      name: cleanName,
      category: item.category || 'custom',
      sections,
      enabled: item.enabled !== false,
      order: typeof item.order === 'number' ? item.order : i,
    });
  }

  normalized.sort((a, b) => a.order - b.order);
  return {
    items: normalized.map((c, idx) => ({ ...c, order: idx })),
  };
}

export function summarizeClassConfigs(configs: ClassConfigItem[]) {
  const activeClasses = configs.filter((c) => c.enabled !== false);
  const classNames = activeClasses.map((c) => c.name);
  const sectionUnion = new Set<string>();
  let totalSections = 0;
  for (const c of activeClasses) {
    totalSections += c.sections.length;
    for (const s of c.sections) sectionUnion.add(s);
  }
  return {
    classes: classNames,
    sections: Array.from(sectionUnion),
    totalClasses: activeClasses.length,
    totalSections,
  };
}

export function buildLegacyClassConfigs(
  classes: string[] = [],
  defaultSections: string[] = []
): ClassConfigItem[] {
  const cleanSec = Array.from(new Set(defaultSections.map((s) => s.trim()).filter(Boolean)));
  return classes
    .map((c) => c.trim())
    .filter(Boolean)
    .map((name, idx) => ({
      id: `cls-legacy-${idx + 1}`,
      name,
      category: 'school' as const,
      sections: cleanSec.length ? [...cleanSec] : ['A'],
      enabled: true,
      order: idx,
    }));
}

export function makeSectionId(classId: string, sectionName: string): string {
  const slug = sectionName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${classId}:sec-${slug || 'a'}`;
}

export function getEffectiveClassConfigs(school?: {
  classConfigs?: unknown;
  classes?: unknown;
  sections?: unknown;
} | null): ClassConfigItem[] {
  if (!school) return [];
  if (Array.isArray(school.classConfigs) && school.classConfigs.length > 0) {
    return (school.classConfigs as ClassConfigItem[]).map((c, idx) => ({
      id: String(c.id || `cls-legacy-${idx + 1}`),
      name: String(c.name || '').trim(),
      category: c.category === 'college' || c.category === 'custom' ? c.category : 'school',
      sections: Array.isArray(c.sections)
        ? c.sections.map((s) => String(s || '').trim()).filter(Boolean)
        : [],
      enabled: c.enabled !== false,
      order: typeof c.order === 'number' ? c.order : idx,
    }));
  }
  const legacyClasses = Array.isArray(school.classes) ? (school.classes as string[]) : [];
  const legacySections = Array.isArray(school.sections) ? (school.sections as string[]) : [];
  return buildLegacyClassConfigs(legacyClasses, legacySections);
}

export function resolveSchoolClassAndSection(
  school: { classConfigs?: unknown; classes?: unknown; sections?: unknown } | null,
  input: {
    classId?: string | null;
    className?: string | null;
    section?: string | null;
    sectionId?: string | null;
  },
  opts: {
    allowDisabled?: boolean;
    allowExistingClassId?: string;
    requireSection?: boolean;
    defaultFirstSection?: boolean;
  } = {}
):
  | {
      ok: true;
      classId: string;
      className: string;
      section: string;
      sectionId: string;
      enabled: boolean;
    }
  | { ok: false; code: 'INVALID_CLASS' | 'DISABLED_CLASS' | 'INVALID_SECTION'; error: string } {
  const configs = getEffectiveClassConfigs(school);
  if (configs.length === 0) {
    return {
      ok: false,
      code: 'INVALID_CLASS',
      error: 'No classes are configured for this institution yet. Ask the Developer to configure classes.',
    };
  }

  const reqClassId = String(input.classId || '').trim();
  const reqClassName = String(input.className || '').trim();

  let matched: ClassConfigItem | undefined;
  if (reqClassId) {
    matched = configs.find((c) => c.id === reqClassId);
    if (!matched) {
      return {
        ok: false,
        code: 'INVALID_CLASS',
        error: 'Selected class ID does not belong to this institution.',
      };
    }
    if (reqClassName && reqClassName.toLowerCase() !== matched.name.toLowerCase()) {
      return {
        ok: false,
        code: 'INVALID_CLASS',
        error: 'Selected class ID and class name do not match this institution configuration.',
      };
    }
  } else if (reqClassName) {
    matched = configs.find((c) => c.name.toLowerCase() === reqClassName.toLowerCase());
    if (!matched) {
      return {
        ok: false,
        code: 'INVALID_CLASS',
        error: `Class "${reqClassName}" is not configured for this institution.`,
      };
    }
  } else {
    return { ok: false, code: 'INVALID_CLASS', error: 'Class selection is required.' };
  }

  const isExistingAllowed = Boolean(opts.allowExistingClassId && opts.allowExistingClassId === matched.id);
  if (!matched.enabled && !opts.allowDisabled && !isExistingAllowed) {
    return {
      ok: false,
      code: 'DISABLED_CLASS',
      error: `Class "${matched.name}" is currently disabled and cannot accept new records.`,
    };
  }

  const configuredSections = matched.sections || [];
  let chosenSection = String(input.section || '').trim();
  const reqSectionId = String(input.sectionId || '').trim();

  if (reqSectionId && !chosenSection) {
    const byId = configuredSections.find((sec) => makeSectionId(matched!.id, sec) === reqSectionId);
    if (!byId) {
      return {
        ok: false,
        code: 'INVALID_SECTION',
        error: `Selected section does not belong to class "${matched.name}".`,
      };
    }
    chosenSection = byId;
  }

  if (configuredSections.length > 0) {
    if (!chosenSection) {
      if (opts.requireSection) {
        return {
          ok: false,
          code: 'INVALID_SECTION',
          error: `Please select a valid section for class "${matched.name}".`,
        };
      }
      chosenSection = opts.defaultFirstSection === false ? '' : configuredSections[0];
    } else {
      const exact = configuredSections.find(
        (sec) => sec.toLowerCase() === chosenSection.toLowerCase()
      );
      if (!exact) {
        return {
          ok: false,
          code: 'INVALID_SECTION',
          error: `Section "${chosenSection}" is not configured for class "${matched.name}". Valid sections: ${configuredSections.join(', ')}.`,
        };
      }
      chosenSection = exact;
      if (reqSectionId && makeSectionId(matched.id, exact) !== reqSectionId) {
        return {
          ok: false,
          code: 'INVALID_SECTION',
          error: `Selected section ID does not match section "${exact}" in class "${matched.name}".`,
        };
      }
    }
  } else if (!chosenSection && opts.defaultFirstSection) {
    chosenSection = 'A';
  }

  return {
    ok: true,
    classId: matched.id,
    className: matched.name,
    section: chosenSection,
    sectionId: chosenSection ? makeSectionId(matched.id, chosenSection) : '',
    enabled: matched.enabled,
  };
}

export function formatPublicClassConfigs(school?: {
  classConfigs?: unknown;
  classes?: unknown;
  sections?: unknown;
} | null) {
  return getEffectiveClassConfigs(school)
    .filter((c) => c.enabled)
    .sort((a, b) => a.order - b.order)
    .map((c) => ({
      id: c.id,
      name: c.name,
      category: c.category,
      sections: c.sections.map((sec) => ({
        id: makeSectionId(c.id, sec),
        name: sec,
      })),
    }));
}

