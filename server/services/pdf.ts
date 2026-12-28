import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const FONTS_DIR = path.resolve(process.cwd(), 'server', 'assets', 'fonts');

function loadFontBytes(fileName: string): Uint8Array | null {
  const candidates = [
    path.join(FONTS_DIR, fileName),
    path.join(process.cwd(), 'assets', 'fonts', fileName),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return new Uint8Array(fs.readFileSync(p));
  }
  return null;
}

const ARABIC_URDU_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function hasRtl(text: string): boolean {
  return ARABIC_URDU_REGEX.test(String(text || ''));
}

// Keep all printable Unicode (including Urdu/Arabic); remove only non-printable control chars.
function sanitizeText(text: string): string {
  return String(text || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

interface EmbeddedFonts {
  latin: PDFFont;
  latinBold: PDFFont;
  urdu: PDFFont;
  urduBold: PDFFont;
}

async function preparePdfWithFonts(): Promise<{ pdf: PDFDocument; fonts: EmbeddedFonts }> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);

  const latinBytes = loadFontBytes('DejaVuSans.ttf');
  const latinBoldBytes = loadFontBytes('DejaVuSans-Bold.ttf');
  const urduBytes =
    loadFontBytes('NotoNastaliqUrdu-Regular.ttf') || loadFontBytes('NotoNaskhArabic-Regular.ttf');
  const urduBoldBytes =
    loadFontBytes('NotoNastaliqUrdu-Bold.ttf') ||
    loadFontBytes('NotoNaskhArabic-Bold.ttf') ||
    urduBytes;

  if (!latinBytes || !latinBoldBytes) {
    throw new Error('Embedded Unicode PDF font (DejaVuSans) not found in server/assets/fonts/.');
  }

  const latin = await pdf.embedFont(latinBytes, { subset: false });
  const latinBold = await pdf.embedFont(latinBoldBytes, { subset: false });
  const urdu = urduBytes ? await pdf.embedFont(urduBytes, { subset: false }) : latin;
  const urduBold = urduBoldBytes ? await pdf.embedFont(urduBoldBytes, { subset: false }) : latinBold;

  return { pdf, fonts: { latin, latinBold, urdu, urduBold } };
}

function drawSmartText(
  page: PDFPage,
  text: string,
  opts: {
    x: number;
    y: number;
    size: number;
    bold?: boolean;
    color: ReturnType<typeof rgb>;
    fonts: EmbeddedFonts;
  }
) {
  const clean = sanitizeText(text);
  if (!clean) return;
  const isUrdu = hasRtl(clean);
  const font = isUrdu
    ? opts.bold
      ? opts.fonts.urduBold
      : opts.fonts.urdu
    : opts.bold
    ? opts.fonts.latinBold
    : opts.fonts.latin;
  try {
    page.drawText(clean, {
      x: opts.x,
      y: opts.y,
      size: opts.size,
      font,
      color: opts.color,
    });
  } catch {
    // Fallback to latin font without stripping characters if glyph table lacks a symbol
    page.drawText(clean, {
      x: opts.x,
      y: opts.y,
      size: opts.size,
      font: opts.bold ? opts.fonts.latinBold : opts.fonts.latin,
      color: opts.color,
    });
  }
}

export async function generateSignedAgreementPdf(params: {
  agreementNumber: string;
  schoolName: string;
  schoolCode: string;
  ownerName: string;
  city: string;
  email: string;
  primaryMobile: string;
  monthlyFeePkr: number;
  paymentDueDay: number;
  gracePeriodDays: number;
  enabledModules: string[];
  signerName: string;
  signedAt: string;
  signaturePngBuffer: Buffer;
  documentHash: string;
  customNotes?: string;
}): Promise<Buffer> {
  const { pdf, fonts } = await preparePdfWithFonts();
  const page = pdf.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();

  const brand = rgb(0.043, 0.31, 0.247);
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.82, 0.85, 0.9);

  page.drawRectangle({ x: 0, y: height - 96, width, height: 96, color: brand });
  drawSmartText(page, 'EDVANCE PAKISTAN', { x: 42, y: height - 46, size: 20, bold: true, color: rgb(1, 1, 1), fonts });
  drawSmartText(page, 'SaaS Service Level & Subscription Agreement', {
    x: 42,
    y: height - 68,
    size: 11,
    color: rgb(0.86, 0.93, 0.91),
    fonts,
  });
  drawSmartText(page, `Agreement No: ${params.agreementNumber}`, {
    x: width - 220,
    y: height - 46,
    size: 9,
    bold: true,
    color: rgb(1, 1, 1),
    fonts,
  });

  let y = height - 130;
  drawSmartText(page, '1. Contracting Parties & School Details', { x: 42, y, size: 12, bold: true, color: brand, fonts });
  y -= 18;

  const details: Array<[string, string]> = [
    ['Platform Provider', 'EdVance Pakistan (Multi-Tenant School ERP)'],
    ['School Name', params.schoolName],
    ['School Code', params.schoolCode],
    ['Authorized Owner', params.ownerName],
    ['City / Contact', `${params.city} | ${params.primaryMobile} | ${params.email}`],
    ['Monthly Fee', `PKR ${params.monthlyFeePkr.toLocaleString('en-PK')} / month`],
    ['Payment Due Day', `Day ${params.paymentDueDay} of every calendar month`],
    ['Grace Period', `${params.gracePeriodDays} calendar days after due date`],
  ];

  for (const [label, value] of details) {
    drawSmartText(page, `${label}:`, { x: 42, y, size: 9, bold: true, color: muted, fonts });
    drawSmartText(page, value, { x: 170, y, size: 9, color: ink, fonts });
    y -= 16;
  }

  y -= 8;
  page.drawLine({ start: { x: 42, y }, end: { x: width - 42, y }, thickness: 0.75, color: border });
  y -= 22;

  drawSmartText(page, '2. Subscribed ERP Modules', { x: 42, y, size: 12, bold: true, color: brand, fonts });
  y -= 16;
  const modLines = wrapText(params.enabledModules.join(', '), 82);
  for (const line of modLines) {
    drawSmartText(page, line, { x: 42, y, size: 9, color: ink, fonts });
    y -= 13;
  }

  y -= 10;
  drawSmartText(page, '3. Service Terms, Data Protection & Cancellation', { x: 42, y, size: 12, bold: true, color: brand, fonts });
  y -= 16;

  const clauses = [
    'Monthly Billing & Grace Period: Subscription charges are billed monthly in PKR. Accounts unpaid past the grace period may be temporarily suspended without deleting any school records.',
    'Reactivation: Suspended school accounts are reactivated immediately upon verified payment clearance.',
    'Tenant Data Isolation: School records, students, staff, fee ledgers, and examination archives remain strictly isolated and owned by the subscriber school.',
    'Data Protection & Privacy: Owner CNIC documents are stored privately for identity verification and never exposed publicly.',
    'Cancellation: Either party may cancel with 30 days written notice. Prior to account archival, the school may export a complete backup of its records.',
  ];
  if (params.customNotes) {
    clauses.push(`Additional Terms: ${params.customNotes}`);
  }

  for (const clause of clauses) {
    for (const line of wrapText(clause, 86)) {
      drawSmartText(page, line, { x: 42, y, size: 8.5, color: ink, fonts });
      y -= 12.5;
    }
    y -= 5;
  }

  y -= 12;
  page.drawRectangle({
    x: 42,
    y: y - 108,
    width: width - 84,
    height: 118,
    borderColor: border,
    borderWidth: 1,
    color: rgb(0.98, 0.99, 1),
  });
  drawSmartText(page, '4. Digital Signature & Verification', { x: 56, y: y - 8, size: 11, bold: true, color: brand, fonts });

  try {
    const sigImage = await pdf.embedPng(params.signaturePngBuffer);
    const sigDims = sigImage.scaleToFit(180, 62);
    page.drawImage(sigImage, { x: 56, y: y - 84, width: sigDims.width, height: sigDims.height });
  } catch {
    drawSmartText(page, '[Digital signature recorded]', { x: 56, y: y - 55, size: 9, color: muted, fonts });
  }

  drawSmartText(page, `Signed By: ${params.signerName}`, { x: 280, y: y - 34, size: 9, bold: true, color: ink, fonts });
  drawSmartText(page, `Signed At (UTC): ${params.signedAt}`, { x: 280, y: y - 50, size: 8.5, color: muted, fonts });
  drawSmartText(page, `School Code: ${params.schoolCode}`, { x: 280, y: y - 66, size: 8.5, color: muted, fonts });
  drawSmartText(page, `Integrity SHA-256: ${params.documentHash.slice(0, 36)}`, { x: 56, y: y - 99, size: 7.5, color: muted, fonts });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function generateAgreementPdf(params: {
  agreementNumber: string;
  schoolName: string;
  schoolCode: string;
  ownerName: string;
  city: string;
  address?: string;
  email: string;
  primaryMobile: string;
  monthlyFeePkr: number;
  paymentDueDay: number;
  gracePeriodDays: number;
  enabledModules: string[];
  clauses?: string[];
  signerName: string;
  signedAt: string;
  signaturePngBuffer?: Buffer;
  signatureDataUrl?: string;
  documentHash: string;
  customNotes?: string;
}): Promise<Buffer> {
  let sigBuffer = params.signaturePngBuffer;
  if (!sigBuffer && params.signatureDataUrl) {
    const match = params.signatureDataUrl.match(/^data:image\/png;base64,(.+)$/i);
    if (match) {
      sigBuffer = Buffer.from(match[1], 'base64');
    }
  }
  const extraNotes = [
    params.address ? `Address: ${params.address}` : '',
    params.clauses && params.clauses.length > 0 ? params.clauses.join(' | ') : '',
    params.customNotes || '',
  ]
    .filter(Boolean)
    .join(' — ');

  return generateSignedAgreementPdf({
    agreementNumber: params.agreementNumber,
    schoolName: params.schoolName,
    schoolCode: params.schoolCode,
    ownerName: params.ownerName,
    city: params.city,
    email: params.email,
    primaryMobile: params.primaryMobile,
    monthlyFeePkr: params.monthlyFeePkr,
    paymentDueDay: params.paymentDueDay,
    gracePeriodDays: params.gracePeriodDays,
    enabledModules: params.enabledModules,
    signerName: params.signerName,
    signedAt: params.signedAt,
    signaturePngBuffer: sigBuffer || Buffer.alloc(0),
    documentHash: params.documentHash,
    customNotes: extraNotes || undefined,
  });
}

export async function generateSimpleDocumentPdf(params: {
  title: string;
  schoolName: string;
  schoolCode: string;
  subtitle: string;
  rows?: Array<[string, string]>;
  fields?: Array<[string, string]>;
  footerNote?: string;
}): Promise<Buffer> {
  const entries = params.rows ?? params.fields ?? [];
  const { pdf, fonts } = await preparePdfWithFonts();
  const pageHeight = Math.max(460, 210 + entries.length * 24);
  const page = pdf.addPage([595.28, pageHeight]);
  const { width, height } = page.getSize();
  const brand = rgb(0.043, 0.31, 0.247);
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);

  page.drawRectangle({ x: 0, y: height - 74, width, height: 74, color: brand });
  drawSmartText(page, params.schoolName, { x: 36, y: height - 34, size: 15, bold: true, color: rgb(1, 1, 1), fonts });
  drawSmartText(page, `${params.title}  |  ${params.schoolCode}`, {
    x: 36,
    y: height - 54,
    size: 9.5,
    color: rgb(0.86, 0.93, 0.91),
    fonts,
  });

  let y = height - 104;
  drawSmartText(page, params.subtitle, { x: 36, y, size: 10.5, bold: true, color: brand, fonts });
  y -= 24;

  for (const [k, v] of entries) {
    drawSmartText(page, k, { x: 36, y, size: 9, bold: true, color: muted, fonts });
    drawSmartText(page, v, { x: 195, y, size: 9.5, color: ink, fonts });
    y -= 21;
  }

  drawSmartText(page, params.footerNote || 'Generated by EdVance Pakistan School ERP', {
    x: 36,
    y: 28,
    size: 8,
    color: muted,
    fonts,
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length > maxChars) {
      if (current) lines.push(current.trim());
      current = word;
    } else {
      current = `${current} ${word}`.trim();
    }
  }
  if (current) lines.push(current.trim());
  return lines;
}
