import crypto from 'node:crypto';
import { db, type StoredDoc } from '../db/store.ts';
import { logAudit, revokeSchoolSessions } from '../security/auth.ts';

interface SchoolDoc extends StoredDoc {
  id: string;
  schoolCode: string;
  name: string;
  monthlyFeePkr: number;
  paymentDueDay: number;
  gracePeriodDays: number;
  status: string;
}

interface InvoiceDoc extends StoredDoc {
  id: string;
  schoolId: string;
  schoolName: string;
  invoiceNumber: string;
  month: string;
  amountPkr: number;
  paidPkr: number;
  discountPkr: number;
  dueDate: string;
  graceEndDate: string;
  status: 'unpaid' | 'partial' | 'paid' | 'overdue' | 'waived';
}

export async function runOverdueAndGraceCheck(actorName = 'Scheduled Billing Job', actorId = 'scheduler') {
  const todayStr = new Date().toISOString().slice(0, 10);
  const invoices = await db.listAll<InvoiceDoc>('invoices');
  let markedOverdue = 0;
  let suspendedCount = 0;

  for (const inv of invoices) {
    const balance = inv.amountPkr - inv.discountPkr - inv.paidPkr;
    if (balance <= 0 || inv.status === 'paid' || inv.status === 'waived') continue;

    if (todayStr > inv.dueDate && inv.status !== 'overdue') {
      await db.update<InvoiceDoc>('invoices', inv.id, { status: 'overdue' });
      markedOverdue += 1;
      const school = await db.getById<SchoolDoc>('schools', inv.schoolId);
      if (school && school.status === 'active') {
        await db.update<SchoolDoc>('schools', school.id, { status: 'overdue' });
      }
    }
    if (todayStr > inv.graceEndDate) {
      const school = await db.getById<SchoolDoc>('schools', inv.schoolId);
      if (school && school.status !== 'suspended') {
        await db.update<SchoolDoc>('schools', school.id, { status: 'suspended' });
        await revokeSchoolSessions(school.id);
        suspendedCount += 1;
        await logAudit({
          actorRole: 'SYSTEM',
          actorId,
          actorName,
          schoolId: school.id,
          action: 'SCHOOL_AUTO_SUSPENDED',
          target: inv.invoiceNumber,
          details: `Unpaid balance PKR ${balance} past grace end ${inv.graceEndDate}. Data safely retained.`,
        });
      }
    }
  }
  return { markedOverdue, suspendedCount, checkedAt: new Date().toISOString() };
}

export async function generateMonthlyInvoices(
  monthInput: string,
  actorName = 'Scheduled Billing Job',
  actorId = 'scheduler'
) {
  const schools = await db.listAll<SchoolDoc>('schools');
  const existingInvoices = await db.listAll<InvoiceDoc>('invoices');
  const existingKeys = new Set(existingInvoices.map((i) => `${i.schoolId}:${i.month}`));
  const [yr, mo] = monthInput.split('-').map(Number);
  const created: InvoiceDoc[] = [];

  for (const school of schools) {
    if (school.status === 'pending_agreement') continue;
    if (existingKeys.has(`${school.id}:${monthInput}`)) continue;
    const dueDate = new Date(Date.UTC(yr, mo - 1, Math.min(28, school.paymentDueDay)));
    const graceEnd = new Date(dueDate.getTime() + school.gracePeriodDays * 86400000);
    const now = new Date().toISOString();
    const invoiceNumber = `INV-${monthInput.replace('-', '')}-${school.schoolCode.slice(-4)}-${crypto.randomInt(10, 99)}`;
    const inv: InvoiceDoc = {
      id: crypto.randomUUID(),
      schoolId: school.id,
      schoolName: school.name,
      invoiceNumber,
      month: monthInput,
      amountPkr: school.monthlyFeePkr,
      paidPkr: 0,
      discountPkr: 0,
      dueDate: dueDate.toISOString().slice(0, 10),
      graceEndDate: graceEnd.toISOString().slice(0, 10),
      status: 'unpaid',
      createdAt: now,
      updatedAt: now,
    };
    await db.insert('invoices', inv);
    await db.insert('ledger_entries', {
      id: crypto.randomUUID(),
      schoolId: school.id,
      schoolName: school.name,
      type: 'invoice',
      amountPkr: school.monthlyFeePkr,
      referenceNo: invoiceNumber,
      notes: `Monthly subscription invoice for ${monthInput}`,
      recordedBy: actorName,
      month: monthInput,
      createdAt: now,
      updatedAt: now,
    });
    created.push(inv);
  }
  if (created.length > 0) {
    await logAudit({
      actorRole: 'SYSTEM',
      actorId,
      actorName,
      action: 'MONTHLY_INVOICES_GENERATED',
      target: monthInput,
      details: `Generated ${created.length} invoice(s)`,
    });
  }
  return created;
}

let schedulerStarted = false;

export function startBackgroundScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Immediate startup cleanup of expired/revoked sessions & rate limit buckets
  db.purgeExpiredSessionsAndLimits().catch((e) => console.error('[Cleanup Error]', e));

  // Every 15 minutes: purge expired sessions & rate limit buckets
  const cleanupTimer = setInterval(() => {
    db.purgeExpiredSessionsAndLimits().catch((e) => console.error('[Cleanup Error]', e));
  }, 15 * 60 * 1000);
  cleanupTimer.unref();

  // Every 6 hours: check overdue invoices & auto-generate current month invoices on day >= 1
  const billingTimer = setInterval(async () => {
    try {
      const now = new Date();
      const month = now.toISOString().slice(0, 7);
      await generateMonthlyInvoices(month);
      await runOverdueAndGraceCheck();
    } catch (e) {
      console.error('[Billing Scheduler Error]', e);
    }
  }, 6 * 60 * 60 * 1000);
  billingTimer.unref();
}
