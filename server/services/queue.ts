import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { REDIS_URL, REQUIRE_REDIS_QUEUE } from '../config.ts';
import {
  catchUpMissedMonthlyBilling,
  generateMonthlyInvoices,
  runOrphanMediaCleanup,
  runOverdueAndGraceCheck,
  recordJobLog,
} from './scheduler.ts';
import { db } from '../db/store.ts';

export const QUEUE_NAME = 'edvance-background-jobs';

let redisConnection: IORedis | null = null;
let jobQueue: Queue | null = null;
let jobWorker: Worker | null = null;
let queueMode: 'bullmq' | 'local_timer' = 'local_timer';
let queueError = '';

export function getQueueStatus() {
  return {
    mode: queueMode,
    redisConfigured: Boolean(REDIS_URL),
    redisQueueActive: queueMode === 'bullmq' && Boolean(jobQueue && jobWorker),
    requireRedisQueue: REQUIRE_REDIS_QUEUE,
    lastError: queueError,
  };
}

async function executeJob(name: string, data: Record<string, unknown> = {}) {
  const startedAt = new Date().toISOString();
  try {
    let result: unknown = null;
    if (name === 'cleanup-sessions') {
      result = await db.purgeExpiredSessionsAndLimits();
    } else if (name === 'monthly-invoices') {
      const month = String(data.month || new Date().toISOString().slice(0, 7));
      const created = await generateMonthlyInvoices(month, 'BullMQ Worker', 'bullmq');
      result = { month, generatedCount: created.length };
    } else if (name === 'overdue-check') {
      result = await runOverdueAndGraceCheck('BullMQ Worker', 'bullmq');
    } else if (name === 'orphan-media-cleanup') {
      result = await runOrphanMediaCleanup('BullMQ Worker', 'bullmq');
    } else if (name === 'catchup-billing') {
      result = await catchUpMissedMonthlyBilling('BullMQ Worker', 'bullmq');
    } else {
      throw new Error(`Unknown background job: ${name}`);
    }
    await recordJobLog({
      jobName: name,
      driver: 'bullmq',
      status: 'completed',
      summary: JSON.stringify(result).slice(0, 400),
      startedAt,
    });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Job failed';
    await recordJobLog({
      jobName: name,
      driver: 'bullmq',
      status: 'failed',
      summary: msg.slice(0, 400),
      startedAt,
    });
    throw err;
  }
}

export async function initBackgroundQueue(): Promise<{ mode: 'bullmq' | 'local_timer'; message: string }> {
  if (!REDIS_URL) {
    if (REQUIRE_REDIS_QUEUE) {
      throw new Error(
        '[CRITICAL] REDIS_URL is not configured in production mode. Refusing silent local timer fallback. Configure REDIS_URL (or explicitly set ALLOW_LOCAL_TIMER_FALLBACK=true for single-node testing).'
      );
    }
    queueMode = 'local_timer';
    return {
      mode: 'local_timer',
      message: 'REDIS_URL not configured; using single-node in-process scheduler with DB idempotency.',
    };
  }

  try {
    redisConnection = new IORedis(REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 5000,
    });
    await redisConnection.ping();

    jobQueue = new Queue(QUEUE_NAME, {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    });

    jobWorker = new Worker(
      QUEUE_NAME,
      async (job) => executeJob(job.name, (job.data || {}) as Record<string, unknown>),
      { connection: redisConnection, concurrency: 2 }
    );

    jobWorker.on('failed', (job, err) => {
      console.error(`[BullMQ] Job ${job?.name} (${job?.id}) failed:`, err.message);
    });

    // Register repeatable schedules with deterministic scheduler IDs (safe across multiple instances!)
    await jobQueue.upsertJobScheduler(
      'repeat:cleanup-sessions',
      { every: 15 * 60 * 1000 },
      { name: 'cleanup-sessions', data: {} }
    );
    await jobQueue.upsertJobScheduler(
      'repeat:overdue-check',
      { every: 6 * 60 * 60 * 1000 },
      { name: 'overdue-check', data: {} }
    );
    await jobQueue.upsertJobScheduler(
      'repeat:catchup-billing',
      { every: 6 * 60 * 60 * 1000 },
      { name: 'catchup-billing', data: {} }
    );
    await jobQueue.upsertJobScheduler(
      'repeat:orphan-media-cleanup',
      { every: 24 * 60 * 60 * 1000 },
      { name: 'orphan-media-cleanup', data: {} }
    );

    // Trigger immediate startup catch-up
    await jobQueue.add('cleanup-sessions', {}, { jobId: `startup-cleanup-${Date.now()}` });
    await jobQueue.add('catchup-billing', {}, { jobId: `startup-billing-${new Date().toISOString().slice(0, 10)}` });

    queueMode = 'bullmq';
    queueError = '';
    return {
      mode: 'bullmq',
      message: 'Connected to Redis/BullMQ persistent background queue with retries and job deduplication.',
    };
  } catch (err) {
    queueError = err instanceof Error ? err.message : 'Redis connection error';
    try {
      await jobWorker?.close();
      await jobQueue?.close();
      redisConnection?.disconnect();
    } catch {
      /* ignore */
    }
    jobWorker = null;
    jobQueue = null;
    redisConnection = null;

    if (REQUIRE_REDIS_QUEUE) {
      throw new Error(`[CRITICAL] Redis/BullMQ connection failed (${queueError}) and REQUIRE_REDIS_QUEUE=true.`);
    }
    queueMode = 'local_timer';
    console.error('[Queue] Redis unavailable, falling back to local timer scheduler:', queueError);
    return {
      mode: 'local_timer',
      message: `Redis unavailable (${queueError}). Running local timer fallback.`,
    };
  }
}

export async function enqueueJob(name: string, data: Record<string, unknown> = {}, jobId?: string) {
  if (queueMode === 'bullmq' && jobQueue) {
    const job = await jobQueue.add(name, data, jobId ? { jobId } : undefined);
    return { queued: true, driver: 'bullmq' as const, jobId: job.id };
  }
  const result = await executeJob(name, data);
  return { queued: false, driver: 'local_timer' as const, result };
}
