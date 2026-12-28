import crypto from 'node:crypto';
import { db, isDuplicateKeyError, type StoredDoc } from '../db/store.ts';
import { logAudit, revokeSchoolSessions } from '../security/auth.ts';
import { cleanupOrphanLocalFiles } from '../security/storage.ts';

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
  status: 'unpaid' | 'partial' | 'paid' | 'overdue' | 'waived' | 'voided';
}

interface MediaDoc extends StoredDoc {
  id: string;
  filePath: string;
  storageDriver?: 'local' | 's3';
}

export async function recordJobLog(params: {
  jobName: string;
  driver: 'bullmq' | 'local_timer';
  status: 'completed' | 'failed';
  summary: string;
  startedAt: string;
}) {
  try {
    const now = new Date().toISOString();
    await db.insert('job_logs', {
      id: crypto.randomUUID(),
      jobName: params.jobName,
      driver: params.driver,
      status: params.status,
      summary: params.summary,
      startedAt: params.startedAt,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  } catch {
    /* non-fatal log error */
  }
}

export async function runOverdueAndGraceCheck(actorName = 'Scheduled Billing Job', actorId = 'scheduler') {
  const startedAt = new Date().toISOString();
  const todayStr = new Date().toISOString().slice(0, 10);
  const invoices = await db.listAll<InvoiceDoc>('invoices');
  let markedOverdue = 0;
  let suspendedCount = 0;

  for (const inv of invoices) {
    if (inv.status === 'paid' || inv.status === 'waived' || inv.status === 'voided') continue;
    const balance = inv.amountPkr - inv.discountPkr - inv.paidPkr;
    if (balance <= 0) continue;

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
      if (school && school.status !== 'suspended' && school.status !== 'archived') {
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
  const result = { markedOverdue, suspendedCount, checkedAt: new Date().toISOString() };
  await recordJobLog({
    jobName: 'overdue-check',
    driver: actorId === 'bullmq' ? 'bullmq' : 'local_timer',
    status: 'completed',
    summary: `Overdue: ${markedOverdue}, Auto-suspended: ${suspendedCount}`,
    startedAt,
  });
  return result;
}

// Idempotent across multiple server instances thanks to DB partial unique index on (schoolId, month) where status != 'voided'
export async function generateMonthlyInvoices(
  monthInput: string,
  actorName = 'Scheduled Billing Job',
  actorId = 'scheduler'
) {
  const startedAt = new Date().toISOString();
  const schools = await db.listAll<SchoolDoc>('schools');
  const [yr, mo] = monthInput.split('-').map(Number);
  const created: InvoiceDoc[] = [];
  let duplicatesSkipped = 0;

  for (const school of schools) {
    if (school.status === 'pending_agreement' || school.status === 'archived') continue;
    const dueDate = new Date(Date.UTC(yr, mo - 1, Math.min(28, Number(school.paymentDueDay) || 10)));
    const graceEnd = new Date(dueDate.getTime() + (Number(school.gracePeriodDays) || 7) * 86400000);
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

    try {
      await db.createStrict('invoices', inv);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        duplicatesSkipped += 1;
        continue;
      }
      throw err;
    }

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
      details: `Generated ${created.length} invoice(s); skipped ${duplicatesSkipped} duplicate(s).`,
    });
  }
  await recordJobLog({
    jobName: 'monthly-invoices',
    driver: actorId === 'bullmq' ? 'bullmq' : 'local_timer',
    status: 'completed',
    summary: `Month ${monthInput}: created=${created.length}, skipped=${duplicatesSkipped}`,
    startedAt,
  });
  return created;
}

// Recover missed current/previous month billing runs after server downtime
export async function catchUpMissedMonthlyBilling(actorName = 'Recovery Billing Job', actorId = 'scheduler') {
  const now = new Date();
  const currentMonth = now.toISOString().slice(0, 7);
  const createdCurrent = await generateMonthlyInvoices(currentMonth, actorName, actorId);
  const overdue = await runOverdueAndGraceCheck(actorName, actorId);
  return { currentMonth, generatedCount: createdCurrent.length, overdue };
}

// Clean up unreferenced local upload files older than 10 minutes
export async function runOrphanMediaCleanup(actorName = 'Storage Cleanup Job', actorId = 'scheduler') {
  const startedAt = new Date().toISOString();
  const allMedia = await db.listAll<MediaDoc>('media_files');
  const referenced = new Set<string>(
    allMedia
      .filter((m) => (m.storageDriver || 'local') === 'local' && m.filePath)
      .map((m) => m.filePath)
  );
  const res = cleanupOrphanLocalFiles(referenced);
  await recordJobLog({
    jobName: 'orphan-media-cleanup',
    driver: actorId === 'bullmq' ? 'bullmq' : 'local_timer',
    status: 'completed',
    summary: `Scanned ${res.scanned} local file(s), removed ${res.removed} orphan(s).`,
    startedAt,
  });
  if (res.removed > 0) {
    await logAudit({
      actorRole: 'SYSTEM',
      actorId,
      actorName,
      action: 'ORPHAN_MEDIA_CLEANED',
      details: `Removed ${res.removed} orphaned file(s) out of ${res.scanned} scanned.`,
    });
  }
  return res;
}

let schedulerStarted = false;

export function startBackgroundScheduler(queueMode: 'bullmq' | 'local_timer' = 'local_timer') {
  if (schedulerStarted) return;
  schedulerStarted = true;
  if (queueMode === 'bullmq') {
    // BullMQ owns repeatable timers when Redis is active
    return;
  }

  // Immediate startup cleanup + missed-job recovery
  db.purgeExpiredSessionsAndLimits().catch((e) => console.error('[Cleanup Error]', e));
  catchUpMissedMonthlyBilling('Startup Recovery Job', 'scheduler').catch((e) =>
    console.error('[Billing Recovery Error]', e)
  );

  // Every 15 minutes: purge expired sessions, rate limit buckets, and used password resets
  const cleanupTimer = setInterval(() => {
    db.purgeExpiredSessionsAndLimits().catch((e) => console.error('[Cleanup Error]', e));
  }, 15 * 60 * 1000);
  cleanupTimer.unref();

  // Every 6 hours: check overdue invoices & idempotently generate monthly invoices
  const billingTimer = setInterval(() => {
    catchUpMissedMonthlyBilling().catch((e) => console.error('[Billing Scheduler Error]', e));
  }, 6 * 60 * 60 * 1000);
  billingTimer.unref();

  // Daily: clean orphaned local upload files
  const orphanTimer = setInterval(() => {
    runOrphanMediaCleanup().catch((e) => console.error('[Orphan Cleanup Error]', e));
  }, 24 * 60 * 60 * 1000);
  orphanTimer.unref();
}
