import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

function cleanAscii(text: string): string {
  // Standard PDF Helvetica supports WinAnsi; strip unsupported characters safely for PDF layout.
  return String(text ?? '')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function generateAgreementPdf(params: {
  agreementNumber: string;
  schoolName: string;
  schoolCode: string;
  city: string;
  address: string;
  ownerName: string;
  primaryMobile: string;
  email: string;
  monthlyFeePkr: number;
  paymentDueDay: number;
  gracePeriodDays: number;
  enabledModules: string[];
  clauses: string[];
  signerName: string;
  signedAt: string;
  signatureDataUrl?: string;
  documentHash: string;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const brand = rgb(0.043, 0.31, 0.247); // #0B4F3F
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const line = rgb(0.88, 0.91, 0.94);

  let y = 795;

  // Header band
  page.drawRectangle({ x: 0, y: 742, width: 595.28, height: 100, color: brand });
  page.drawText('EDVANCE PAKISTAN', {
    x: 42,
    y: 792,
    size: 20,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText('Next-Gen School & Institute ERP  |  SaaS Service Agreement', {
    x: 42,
    y: 770,
    size: 10,
    font,
    color: rgb(0.86, 0.94, 0.91),
  });
  page.drawText(cleanAscii(`Agreement No: ${params.agreementNumber}`), {
    x: 42,
    y: 752,
    size: 9,
    font: bold,
    color: rgb(1, 1, 1),
  });

  y = 716;

  // School Details Block
  page.drawText('1. Contracting Parties & School Details', {
    x: 42,
    y,
    size: 12,
    font: bold,
    color: brand,
  });
  y -= 18;

  const details: Array<[string, string]> = [
    ['Service Provider', 'EdVance Pakistan (Multi-Tenant School ERP SaaS)'],
    ['Client School', `${params.schoolName} (${params.schoolCode})`],
    ['Location', `${params.address}, ${params.city}`],
    ['Authorized Owner', params.ownerName],
    ['Contact / Email', `${params.primaryMobile}  |  ${params.email}`],
    ['Monthly Fee', `PKR ${params.monthlyFeePkr.toLocaleString('en-PK')} / month`],
    ['Payment Schedule', `Due on day ${params.paymentDueDay} of each month  |  Grace Period: ${params.gracePeriodDays} days`],
  ];

  for (const [label, value] of details) {
    page.drawText(cleanAscii(`${label}:`), { x: 42, y, size: 9, font: bold, color: muted });
    page.drawText(cleanAscii(value), { x: 165, y, size: 9, font, color: ink });
    y -= 15;
  }

  y -= 8;
  page.drawLine({ start: { x: 42, y }, end: { x: 553, y }, thickness: 1, color: line });
  y -= 20;

  // Modules
  page.drawText('2. Enabled ERP Modules & Services', {
    x: 42,
    y,
    size: 12,
    font: bold,
    color: brand,
  });
  y -= 16;
  const modText = cleanAscii(params.enabledModules.join(', '));
  const modLines = wrapText(modText, 88);
  for (const ml of modLines.slice(0, 4)) {
    page.drawText(ml, { x: 42, y, size: 8.5, font, color: ink });
    y -= 13;
  }

  y -= 10;
  page.drawLine({ start: { x: 42, y }, end: { x: 553, y }, thickness: 1, color: line });
  y -= 20;

  // Terms & Clauses
  page.drawText('3. Subscription, Suspension, Data Protection & Cancellation Terms', {
    x: 42,
    y,
    size: 12,
    font: bold,
    color: brand,
  });
  y -= 16;

  for (const clause of params.clauses) {
    const wrapped = wrapText(cleanAscii(clause), 90);
    for (const wl of wrapped) {
      if (y < 190) break;
      page.drawText(wl, { x: 42, y, size: 8.5, font, color: ink });
      y -= 12.5;
    }
    y -= 5;
  }

  // Signature block
  y = Math.min(y - 8, 175);
  page.drawLine({ start: { x: 42, y }, end: { x: 553, y }, thickness: 1, color: line });
  y -= 20;

  page.drawText('4. Digital Execution & Verification', {
    x: 42,
    y,
    size: 11,
    font: bold,
    color: brand,
  });
  y -= 14;

  // Embed signature image if valid PNG data URL
  if (params.signatureDataUrl && params.signatureDataUrl.startsWith('data:image/png;base64,')) {
    try {
      const b64 = params.signatureDataUrl.split(',')[1];
      const pngBytes = Buffer.from(b64, 'base64');
      const embeddedPng = await pdf.embedPng(pngBytes);
      const maxW = 190;
      const maxH = 58;
      const ratio = Math.min(maxW / embeddedPng.width, maxH / embeddedPng.height);
      page.drawRectangle({
        x: 42,
        y: y - 66,
        width: 210,
        height: 62,
        borderColor: line,
        borderWidth: 1,
        color: rgb(0.985, 0.99, 0.995),
      });
      page.drawImage(embeddedPng, {
        x: 50,
        y: y - 62,
        width: embeddedPng.width * ratio,
        height: embeddedPng.height * ratio,
      });
    } catch {
      page.drawText('[Signature image recorded electronically]', {
        x: 42,
        y: y - 28,
        size: 8.5,
        font,
        color: muted,
      });
    }
  }

  page.drawText(cleanAscii(`Signed By: ${params.signerName}`), {
    x: 278,
    y: y - 16,
    size: 9,
    font: bold,
    color: ink,
  });
  page.drawText(cleanAscii(`Signed At (UTC): ${params.signedAt}`), {
    x: 278,
    y: y - 31,
    size: 8.5,
    font,
    color: muted,
  });
  page.drawText(cleanAscii(`School Code: ${params.schoolCode}`), {
    x: 278,
    y: y - 46,
    size: 8.5,
    font,
    color: muted,
  });

  // Footer hash
  page.drawText(cleanAscii(`Integrity SHA-256: ${params.documentHash}`), {
    x: 42,
    y: 42,
    size: 7.5,
    font,
    color: muted,
  });
  page.drawText('Preserved securely by EdVance Pakistan.', {
    x: 42,
    y: 28,
    size: 7.5,
    font,
    color: muted,
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function generateSimpleDocumentPdf(params: {
  schoolName: string;
  schoolCode: string;
  title: string;
  subtitle: string;
  fields: Array<[string, string]>;
  footerNote?: string;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 420]); // Half A4 landscape-ish slip
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const brand = rgb(0.043, 0.31, 0.247);
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);

  page.drawRectangle({ x: 0, y: 356, width: 595.28, height: 64, color: brand });
  page.drawText(cleanAscii(params.schoolName.toUpperCase()), {
    x: 36,
    y: 388,
    size: 16,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(cleanAscii(`${params.title}  |  ${params.schoolCode}`), {
    x: 36,
    y: 369,
    size: 9.5,
    font,
    color: rgb(0.86, 0.94, 0.91),
  });

  page.drawText(cleanAscii(params.subtitle), { x: 36, y: 330, size: 10, font: bold, color: brand });

  let y = 304;
  for (const [k, v] of params.fields) {
    page.drawText(cleanAscii(k), { x: 36, y, size: 9, font: bold, color: muted });
    page.drawText(cleanAscii(v), { x: 190, y, size: 9.5, font, color: ink });
    y -= 20;
    if (y < 48) break;
  }

  page.drawText(cleanAscii(params.footerNote || 'Generated by EdVance Pakistan School ERP'), {
    x: 36,
    y: 26,
    size: 7.5,
    font,
    color: muted,
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxChars) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}
