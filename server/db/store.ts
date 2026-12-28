import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { DatabaseSync } from 'node:sqlite';
import {
  ALLOW_SQLITE_FALLBACK,
  DATA_DIR,
  IS_PRODUCTION,
  MONGODB_URI,
  SQLITE_PATH,
} from '../config.ts';
import { MODEL_MAP } from '../models/mongooseSchemas.ts';

export type CollectionName =
  | 'developer_accounts'
  | 'schools'
  | 'agreements'
  | 'school_users'
  | 'students'
  | 'staff'
  | 'attendance'
  | 'fee_challans'
  | 'payroll'
  | 'exams'
  | 'exam_results'
  | 'homework'
  | 'timetable'
  | 'certificates'
  | 'admission_applications'
  | 'public_site_configs'
  | 'invoices'
  | 'ledger_entries'
  | 'reminder_logs'
  | 'audit_logs'
  | 'media_files'
  | 'sessions'
  | 'rate_limits'
  | 'password_resets'
  | 'backup_snapshots'
  | 'job_logs';

export interface StoredDoc {
  id: string;
  schoolId?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface PageQueryOptions {
  schoolId?: string;
  search?: string;
  searchFields?: string[];
  filters?: Record<string, string | boolean | undefined>;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  predicate?: (doc: StoredDoc) => boolean;
}

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

let sqliteDb: DatabaseSync | null = null;
let mongoConnected = false;
let activeBackend: 'mongodb' | 'sqlite' = 'sqlite';

function ensureSqlite(): DatabaseSync {
  if (sqliteDb) return sqliteDb;
  const dir = path.dirname(SQLITE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(SQLITE_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS documents (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      school_id TEXT,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS idx_docs_col_school ON documents (collection, school_id);
    CREATE INDEX IF NOT EXISTS idx_docs_col_created ON documents (collection, created_at);
    CREATE INDEX IF NOT EXISTS idx_docs_col_updated ON documents (collection, updated_at);
    CREATE INDEX IF NOT EXISTS idx_docs_col_school_created ON documents (collection, school_id, created_at DESC);
    -- Safe partial unique index enforcing at most one non-voided invoice per school per month
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_invoice_school_month
      ON documents (school_id, json_extract(payload, '$.month'))
      WHERE collection = 'invoices' AND json_extract(payload, '$.status') != 'voided';
    -- Unique non-empty username per school in school_users
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_school_user_username
      ON documents (school_id, lower(json_extract(payload, '$.username')))
      WHERE collection = 'school_users' AND json_extract(payload, '$.username') IS NOT NULL AND trim(json_extract(payload, '$.username')) != '';
    -- Expression indexes for fast tenant-scoped aggregations & class filters
    CREATE INDEX IF NOT EXISTS idx_docs_col_school_class
      ON documents (collection, school_id, lower(json_extract(payload, '$.className')));
    CREATE INDEX IF NOT EXISTS idx_docs_col_school_date
      ON documents (collection, school_id, json_extract(payload, '$.date'));
    CREATE INDEX IF NOT EXISTS idx_docs_col_school_status
      ON documents (collection, school_id, json_extract(payload, '$.status'));
  `);
  sqliteDb = db;
  return db;
}

export async function initDatabase(): Promise<{ backend: 'mongodb' | 'sqlite'; message: string }> {
  if (MONGODB_URI) {
    try {
      await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
      mongoConnected = true;
      activeBackend = 'mongodb';
      // Ensure strict Mongoose indexes are built safely (idempotent)
      await Promise.allSettled(
        Object.values(MODEL_MAP).map((M) => M.syncIndexes())
      );
      return {
        backend: 'mongodb',
        message: 'Connected to MongoDB via Mongoose with strict schema validation and unique indexes.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown connection error';
      if (IS_PRODUCTION && !ALLOW_SQLITE_FALLBACK) {
        throw new Error(
          `[CRITICAL] Production MongoDB connection failed (${msg}). Refusing silent SQLite fallback. Verify MONGODB_URI or set ALLOW_SQLITE_FALLBACK=true explicitly.`
        );
      }
      console.error('[DB] MongoDB connection failed, falling back to local SQLite store (non-production):', msg);
      ensureSqlite();
      activeBackend = 'sqlite';
      return {
        backend: 'sqlite',
        message: `MongoDB connection failed (${msg}). Using persistent local SQLite store.`,
      };
    }
  }

  if (IS_PRODUCTION && !ALLOW_SQLITE_FALLBACK) {
    throw new Error(
      '[CRITICAL] MONGODB_URI is not configured in production mode. Set MONGODB_URI to a real MongoDB cluster (or explicitly set ALLOW_SQLITE_FALLBACK=true for single-node testing).'
    );
  }

  ensureSqlite();
  activeBackend = 'sqlite';
  return {
    backend: 'sqlite',
    message: 'MONGODB_URI not configured; using persistent local SQLite store (.data/edvance.sqlite) with unique indexes.',
  };
}

export function getDatabaseStatus() {
  return {
    activeBackend,
    mongoConnected,
    mongodbUriConfigured: Boolean(MONGODB_URI),
    schemaValidationEnforced: mongoConnected && activeBackend === 'mongodb',
    strictSchemas: true,
    allowSqliteFallback: ALLOW_SQLITE_FALLBACK,
  };
}

function parseDoc(raw: string): StoredDoc {
  return JSON.parse(raw) as StoredDoc;
}

function getModel(collection: CollectionName) {
  return MODEL_MAP[collection] || null;
}

export function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: number | string; message?: string };
  if (e.code === 11000) return true;
  const msg = String(e.message || '');
  return msg.includes('UNIQUE constraint failed') || msg.includes('E11000 duplicate key');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const db = {
  async insert<T extends StoredDoc>(collection: CollectionName, doc: T): Promise<T> {
    const now = new Date().toISOString();
    const record: T = {
      ...doc,
      createdAt: doc.createdAt || now,
      updatedAt: doc.updatedAt || now,
    };

    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        await Model.findOneAndUpdate(
          { id: record.id },
          { $set: { ...record } },
          { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
        );
        return record;
      }
    }

    const sdb = ensureSqlite();
    const stmt = sdb.prepare(
      `INSERT INTO documents (collection, id, school_id, payload, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(collection, id) DO UPDATE SET
         school_id = excluded.school_id,
         payload = excluded.payload,
         updated_at = excluded.updated_at`
    );
    stmt.run(
      collection,
      record.id,
      typeof record.schoolId === 'string' ? record.schoolId : null,
      JSON.stringify(record),
      record.createdAt,
      record.updatedAt
    );
    return record;
  },

  // Strict create (fails on unique index conflict instead of silently upserting — ideal for invoices!)
  async createStrict<T extends StoredDoc>(collection: CollectionName, doc: T): Promise<T> {
    const now = new Date().toISOString();
    const record: T = {
      ...doc,
      createdAt: doc.createdAt || now,
      updatedAt: doc.updatedAt || now,
    };
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        await Model.create(record);
        return record;
      }
    }
    const sdb = ensureSqlite();
    sdb
      .prepare(
        `INSERT INTO documents (collection, id, school_id, payload, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        collection,
        record.id,
        typeof record.schoolId === 'string' ? record.schoolId : null,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt
      );
    return record;
  },

  // Atomic conditional transaction helper for concurrent financial mutations (e.g., fee payments)
  async applyAtomicFeePayment(params: {
    challanId: string;
    schoolId: string;
    amount: number;
    event: Record<string, unknown>;
  }): Promise<{ ok: true; challan: StoredDoc } | { ok: false; code: 'NOT_FOUND' | 'OVERPAYMENT'; message: string; remaining?: number }> {
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = MODEL_MAP.fee_challans;
      const existing = await Model.findOne({ id: params.challanId, schoolId: params.schoolId }, { _id: 0 }).lean() as StoredDoc | null;
      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', message: 'Fee challan not found.' };
      }
      const total = Number(existing.totalAmount || 0);
      const maxPrevPaid = Math.max(0, Number((total - params.amount).toFixed(2)));
      const nowIso = new Date().toISOString();

      // Atomic conditional update prevents concurrent overpayment even across multiple app instances
      const updated = await Model.findOneAndUpdate(
        {
          id: params.challanId,
          schoolId: params.schoolId,
          paidAmount: { $lte: maxPrevPaid },
        },
        [
          {
            $set: {
              paidAmount: { $round: [{ $add: ['$paidAmount', params.amount] }, 2] },
              paidAt: nowIso,
              updatedAt: nowIso,
              paymentHistory: { $concatArrays: [{ $ifNull: ['$paymentHistory', []] }, [params.event]] },
              status: {
                $cond: [
                  { $gte: [{ $add: ['$paidAmount', params.amount] }, '$totalAmount'] },
                  'paid',
                  'partial',
                ],
              },
            },
          },
        ],
        { new: true }
      ).lean() as StoredDoc | null;

      if (!updated) {
        const fresh = await Model.findOne({ id: params.challanId, schoolId: params.schoolId }, { _id: 0 }).lean() as StoredDoc | null;
        const remaining = fresh ? Math.max(0, Number((Number(fresh.totalAmount || 0) - Number(fresh.paidAmount || 0)).toFixed(2))) : 0;
        return {
          ok: false,
          code: 'OVERPAYMENT',
          remaining,
          message: `Payment exceeds remaining balance of PKR ${remaining}.`,
        };
      }
      return { ok: true, challan: updated };
    }

    // SQLite atomic IMMEDIATE transaction serializes concurrent writers cleanly
    const sdb = ensureSqlite();
    sdb.exec('BEGIN IMMEDIATE');
    try {
      const row = sdb
        .prepare(`SELECT payload FROM documents WHERE collection = 'fee_challans' AND id = ? AND school_id = ?`)
        .get(params.challanId, params.schoolId) as { payload: string } | undefined;
      if (!row) {
        sdb.exec('ROLLBACK');
        return { ok: false, code: 'NOT_FOUND', message: 'Fee challan not found.' };
      }
      const existing = parseDoc(row.payload);
      const total = Number(existing.totalAmount || 0);
      const prevPaid = Number(existing.paidAmount || 0);
      const remaining = Math.max(0, Number((total - prevPaid).toFixed(2)));
      if (params.amount > remaining + 0.001) {
        sdb.exec('ROLLBACK');
        return {
          ok: false,
          code: 'OVERPAYMENT',
          remaining,
          message: `Payment amount (PKR ${params.amount}) exceeds remaining balance (PKR ${remaining}).`,
        };
      }
      const newPaid = Number((prevPaid + params.amount).toFixed(2));
      const nowIso = new Date().toISOString();
      const history = Array.isArray(existing.paymentHistory) ? [...existing.paymentHistory] : [];
      history.push(params.event);
      const updated: StoredDoc = {
        ...existing,
        paidAmount: newPaid,
        status: newPaid >= total ? 'paid' : 'partial',
        paidAt: nowIso,
        updatedAt: nowIso,
        paymentHistory: history,
      };
      sdb
        .prepare(`UPDATE documents SET payload = ?, updated_at = ? WHERE collection = 'fee_challans' AND id = ? AND school_id = ?`)
        .run(JSON.stringify(updated), nowIso, params.challanId, params.schoolId);
      sdb.exec('COMMIT');
      return { ok: true, challan: updated };
    } catch (err) {
      try { sdb.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  },

  async update<T extends StoredDoc>(
    collection: CollectionName,
    id: string,
    patch: Partial<T>,
    schoolIdScope?: string
  ): Promise<T | null> {
    const existing = await this.getById<T>(collection, id, schoolIdScope);
    if (!existing) return null;
    const updated: T = {
      ...existing,
      ...patch,
      id: existing.id,
      schoolId: schoolIdScope ?? existing.schoolId,
      updatedAt: new Date().toISOString(),
    };
    return this.insert(collection, updated);
  },

  async getById<T extends StoredDoc>(
    collection: CollectionName,
    id: string,
    schoolIdScope?: string
  ): Promise<T | null> {
    if (!id) return null;
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        const filter: Record<string, unknown> = { id };
        if (schoolIdScope !== undefined) filter.schoolId = schoolIdScope;
        const found = await Model.findOne(filter, { _id: 0 }).lean();
        return (found as unknown as T) || null;
      }
    }

    const sdb = ensureSqlite();
    const row = schoolIdScope
      ? (sdb
          .prepare(`SELECT payload FROM documents WHERE collection = ? AND id = ? AND school_id = ?`)
          .get(collection, id, schoolIdScope) as { payload: string } | undefined)
      : (sdb
          .prepare(`SELECT payload FROM documents WHERE collection = ? AND id = ?`)
          .get(collection, id) as { payload: string } | undefined);
    return row ? (parseDoc(row.payload) as T) : null;
  },

  async listAll<T extends StoredDoc>(collection: CollectionName): Promise<T[]> {
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        const rows = await Model.find({}, { _id: 0 }).sort({ createdAt: -1 }).lean();
        return rows as unknown as T[];
      }
    }

    const sdb = ensureSqlite();
    const rows = sdb
      .prepare(`SELECT payload FROM documents WHERE collection = ? ORDER BY created_at DESC`)
      .all(collection) as Array<{ payload: string }>;
    return rows.map((r) => parseDoc(r.payload) as T);
  },

  async listBySchool<T extends StoredDoc>(collection: CollectionName, schoolId: string): Promise<T[]> {
    if (!schoolId) return [];
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        const rows = await Model.find({ schoolId }, { _id: 0 }).sort({ createdAt: -1 }).lean();
        return rows as unknown as T[];
      }
    }

    const sdb = ensureSqlite();
    const rows = sdb
      .prepare(
        `SELECT payload FROM documents WHERE collection = ? AND school_id = ? ORDER BY created_at DESC`
      )
      .all(collection, schoolId) as Array<{ payload: string }>;
    return rows.map((r) => parseDoc(r.payload) as T);
  },

  // Server-side indexed pagination, search, filtering, and sorting
  async queryPage<T extends StoredDoc>(
    collection: CollectionName,
    opts: PageQueryOptions = {}
  ): Promise<PageResult<T>> {
    const page = Math.max(1, Math.floor(Number(opts.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(opts.pageSize) || 20)));
    const search = (opts.search || '').trim().toLowerCase();
    const sortBy = opts.sortBy || 'createdAt';
    const sortDir: 'asc' | 'desc' = opts.sortDir === 'asc' ? 'asc' : 'desc';

    if (mongoConnected && activeBackend === 'mongodb' && !opts.predicate) {
      const Model = getModel(collection);
      if (Model) {
        const filter: Record<string, unknown> = {};
        if (opts.schoolId) filter.schoolId = opts.schoolId;
        if (opts.filters) {
          for (const [k, v] of Object.entries(opts.filters)) {
            if (v !== undefined && v !== '') filter[k] = v;
          }
        }
        if (search && opts.searchFields?.length) {
          const rx = new RegExp(escapeRegex(search), 'i');
          filter.$or = opts.searchFields.map((f) => ({ [f]: rx }));
        }
        const safeSortField = /^[a-zA-Z0-9_]+$/.test(sortBy) ? sortBy : 'createdAt';
        const [total, items] = await Promise.all([
          Model.countDocuments(filter),
          Model.find(filter, { _id: 0 })
            .sort({ [safeSortField]: sortDir === 'asc' ? 1 : -1 })
            .skip((page - 1) * pageSize)
            .limit(pageSize)
            .lean(),
        ]);
        return {
          items: items as unknown as T[],
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        };
      }
    }

    const baseRows = opts.schoolId
      ? await this.listBySchool<T>(collection, opts.schoolId)
      : await this.listAll<T>(collection);

    const filtered = baseRows.filter((doc) => {
      if (opts.predicate && !opts.predicate(doc)) return false;
      if (opts.filters) {
        for (const [k, v] of Object.entries(opts.filters)) {
          if (v !== undefined && v !== '' && String(doc[k] ?? '') !== String(v)) return false;
        }
      }
      if (search && opts.searchFields?.length) {
        const hay = opts.searchFields.map((f) => String(doc[f] ?? '').toLowerCase()).join(' ');
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const av = a[sortBy] ?? '';
      const bv = b[sortBy] ?? '';
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const cmp = String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  },

  async findOneField<T extends StoredDoc>(
    collection: CollectionName,
    field: string,
    value: string
  ): Promise<T | null> {
    if (!value) return null;
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        const found = await Model.findOne({ [field]: value }, { _id: 0 }).lean();
        return (found as unknown as T) || null;
      }
    }
    const all = await this.listAll<T>(collection);
    return all.find((d) => String(d[field] ?? '') === value) || null;
  },

  async deleteById(collection: CollectionName, id: string, schoolIdScope?: string): Promise<boolean> {
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        const filter: Record<string, unknown> = { id };
        if (schoolIdScope !== undefined) filter.schoolId = schoolIdScope;
        const result = await Model.deleteOne(filter);
        return (result.deletedCount || 0) > 0;
      }
    }

    const sdb = ensureSqlite();
    const result = schoolIdScope
      ? sdb
          .prepare(`DELETE FROM documents WHERE collection = ? AND id = ? AND school_id = ?`)
          .run(collection, id, schoolIdScope)
      : sdb.prepare(`DELETE FROM documents WHERE collection = ? AND id = ?`).run(collection, id);
    return Number(result.changes) > 0;
  },

  async deleteBySchool(collection: CollectionName, schoolId: string): Promise<number> {
    if (!schoolId) return 0;
    if (mongoConnected && activeBackend === 'mongodb') {
      const Model = getModel(collection);
      if (Model) {
        const result = await Model.deleteMany({ schoolId });
        return result.deletedCount || 0;
      }
    }
    const sdb = ensureSqlite();
    const result = sdb
      .prepare(`DELETE FROM documents WHERE collection = ? AND school_id = ?`)
      .run(collection, schoolId);
    return Number(result.changes);
  },

  async purgeExpiredSessionsAndLimits(): Promise<{ sessionsRemoved: number; limitsRemoved: number; resetsRemoved: number }> {
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    let sessionsRemoved = 0;
    let limitsRemoved = 0;
    let resetsRemoved = 0;

    if (mongoConnected && activeBackend === 'mongodb') {
      const [sRes, rRes, pRes] = await Promise.all([
        MODEL_MAP.sessions.deleteMany({ $or: [{ revoked: true }, { refreshExpiresAt: { $lte: nowIso } }] }),
        MODEL_MAP.rate_limits.deleteMany({ resetAt: { $lte: nowMs } }),
        MODEL_MAP.password_resets.deleteMany({ $or: [{ expiresAt: { $lte: nowIso } }, { usedAt: { $ne: '' } }] }),
      ]);
      return {
        sessionsRemoved: sRes.deletedCount || 0,
        limitsRemoved: rRes.deletedCount || 0,
        resetsRemoved: pRes.deletedCount || 0,
      };
    }

    const sdb = ensureSqlite();
    const delStmt = sdb.prepare(`DELETE FROM documents WHERE collection = ? AND id = ?`);

    const sessionRows = sdb.prepare(`SELECT id, payload FROM documents WHERE collection = 'sessions'`).all() as Array<{ id: string; payload: string }>;
    for (const row of sessionRows) {
      try {
        const s = JSON.parse(row.payload) as { revoked?: boolean; refreshExpiresAt?: string; expiresAt?: string };
        const exp = s.refreshExpiresAt || s.expiresAt || '';
        if (s.revoked || (exp && exp <= nowIso)) {
          delStmt.run('sessions', row.id);
          sessionsRemoved += 1;
        }
      } catch {
        delStmt.run('sessions', row.id);
        sessionsRemoved += 1;
      }
    }

    const limitRows = sdb.prepare(`SELECT id, payload FROM documents WHERE collection = 'rate_limits'`).all() as Array<{ id: string; payload: string }>;
    for (const row of limitRows) {
      try {
        const l = JSON.parse(row.payload) as { resetAt?: number };
        if (!l.resetAt || l.resetAt <= nowMs) {
          delStmt.run('rate_limits', row.id);
          limitsRemoved += 1;
        }
      } catch {
        delStmt.run('rate_limits', row.id);
        limitsRemoved += 1;
      }
    }

    const resetRows = sdb.prepare(`SELECT id, payload FROM documents WHERE collection = 'password_resets'`).all() as Array<{ id: string; payload: string }>;
    for (const row of resetRows) {
      try {
        const pr = JSON.parse(row.payload) as { expiresAt?: string; usedAt?: string };
        if (pr.usedAt || (pr.expiresAt && pr.expiresAt <= nowIso)) {
          delStmt.run('password_resets', row.id);
          resetsRemoved += 1;
        }
      } catch {
        delStmt.run('password_resets', row.id);
        resetsRemoved += 1;
      }
    }

    return { sessionsRemoved, limitsRemoved, resetsRemoved };
  },

  // Atomic all-or-nothing transaction helper for propagating class renames across all tenant collections
  async runBatchUpdatesAtomic(
    updates: Array<{ collection: CollectionName; id: string; schoolId: string; patch: Record<string, unknown> }>
  ): Promise<number> {
    if (updates.length === 0) return 0;
    const nowIso = new Date().toISOString();

    if (mongoConnected && activeBackend === 'mongodb') {
      const grouped = new Map<CollectionName, typeof updates>();
      for (const u of updates) {
        const list = grouped.get(u.collection) || [];
        list.push(u);
        grouped.set(u.collection, list);
      }

      const executeWrites = async (session?: mongoose.ClientSession) => {
        let count = 0;
        for (const [col, items] of grouped.entries()) {
          const Model = getModel(col);
          if (!Model) continue;
          const ops = items.map((item) => ({
            updateOne: {
              filter: { id: item.id, schoolId: item.schoolId },
              update: { $set: { ...item.patch, updatedAt: nowIso } },
            },
          }));
          const res = await Model.bulkWrite(ops, session ? { session, ordered: true } : { ordered: true });
          count += res.modifiedCount || items.length;
        }
        return count;
      };

      // Use real MongoDB transaction when running on a replica set / Atlas; gracefully fall back on standalone
      let session: mongoose.ClientSession | undefined;
      try {
        session = await mongoose.startSession();
        let count = 0;
        await session.withTransaction(async () => {
          count = await executeWrites(session);
        });
        return count;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/replica set|transaction numbers|not supported/i.test(msg)) {
          return executeWrites();
        }
        throw err;
      } finally {
        if (session) await session.endSession().catch(() => {});
      }
    }

    // SQLite atomic IMMEDIATE transaction guarantees zero partial updates
    const sdb = ensureSqlite();
    sdb.exec('BEGIN IMMEDIATE');
    try {
      const getStmt = sdb.prepare(
        `SELECT payload FROM documents WHERE collection = ? AND id = ? AND school_id = ?`
      );
      const updStmt = sdb.prepare(
        `UPDATE documents SET payload = ?, updated_at = ? WHERE collection = ? AND id = ? AND school_id = ?`
      );
      let count = 0;
      for (const u of updates) {
        const row = getStmt.get(u.collection, u.id, u.schoolId) as { payload: string } | undefined;
        if (!row) continue;
        const doc = parseDoc(row.payload);
        const next = { ...doc, ...u.patch, id: doc.id, schoolId: doc.schoolId, updatedAt: nowIso };
        updStmt.run(JSON.stringify(next), nowIso, u.collection, u.id, u.schoolId);
        count += 1;
      }
      sdb.exec('COMMIT');
      return count;
    } catch (err) {
      try { sdb.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  },

  // Efficient database-level aggregation for School ERP Dashboard KPIs (never loads full collections into memory)
  async getSchoolDashboardStats(params: {
    schoolId: string;
    today: string;
    role: string;
    linkedStudentIds?: string[];
    assignedClasses?: string[];
  }): Promise<{
    totalStudents: number;
    totalStaff: number;
    todayPresent: number;
    feeCollectedPkr: number;
    feePendingPkr: number;
    payrollEntries: number;
    examsCount: number;
    pendingAdmissions: number;
    homeworkCount: number;
    queryMs: number;
    engine: 'mongodb_aggregate' | 'sqlite_sql';
  }> {
    const t0 = performance.now();
    const { schoolId, today, role } = params;
    const isAdminOrAcc = role === 'SCHOOL_ADMIN' || role === 'ACCOUNTANT';
    const isAdmin = role === 'SCHOOL_ADMIN';
    const linkedIds = params.linkedStudentIds || [];
    const assignedClasses = params.assignedClasses || [];

    if (mongoConnected && activeBackend === 'mongodb') {
      let studentFilter: Record<string, unknown> = { schoolId };
      let attFilter: Record<string, unknown> = { schoolId, date: today, status: 'present' };
      let hwFilter: Record<string, unknown> = { schoolId };

      if (role === 'TEACHER') {
        studentFilter = { schoolId, className: { $in: assignedClasses } };
        attFilter = { schoolId, date: today, status: 'present', className: { $in: assignedClasses } };
        hwFilter = { schoolId, className: { $in: assignedClasses } };
      } else if (role === 'PARENT' || role === 'STUDENT') {
        studentFilter = { schoolId, id: { $in: linkedIds } };
        attFilter = { schoolId, date: today, status: 'present', studentId: { $in: linkedIds } };
        const stuClasses = linkedIds.length
          ? await MODEL_MAP.students.distinct('className', { schoolId, id: { $in: linkedIds } })
          : [];
        hwFilter = { schoolId, className: { $in: stuClasses } };
      }

      const [
        totalStudents,
        totalStaff,
        todayPresent,
        feeAgg,
        payrollEntries,
        examsCount,
        pendingAdmissions,
        homeworkCount,
      ] = await Promise.all([
        MODEL_MAP.students.countDocuments(studentFilter),
        isAdminOrAcc ? MODEL_MAP.staff.countDocuments({ schoolId }) : Promise.resolve(0),
        MODEL_MAP.attendance.countDocuments(attFilter),
        isAdminOrAcc
          ? MODEL_MAP.fee_challans.aggregate([
              { $match: { schoolId } },
              {
                $group: {
                  _id: null,
                  collected: { $sum: { $ifNull: ['$paidAmount', 0] } },
                  pending: {
                    $sum: {
                      $cond: [
                        { $ne: ['$status', 'paid'] },
                        {
                          $max: [
                            0,
                            { $subtract: [{ $ifNull: ['$totalAmount', 0] }, { $ifNull: ['$paidAmount', 0] }] },
                          ],
                        },
                        0,
                      ],
                    },
                  },
                },
              },
            ])
          : Promise.resolve([]),
        isAdminOrAcc ? MODEL_MAP.payroll.countDocuments({ schoolId }) : Promise.resolve(0),
        MODEL_MAP.exams.countDocuments({ schoolId }),
        isAdmin ? MODEL_MAP.admission_applications.countDocuments({ schoolId, status: 'pending' }) : Promise.resolve(0),
        MODEL_MAP.homework.countDocuments(hwFilter),
      ]);

      const feeRow = (feeAgg as Array<{ collected?: number; pending?: number }>)[0] || {};
      return {
        totalStudents,
        totalStaff,
        todayPresent,
        feeCollectedPkr: Number((feeRow.collected || 0).toFixed(2)),
        feePendingPkr: Number((feeRow.pending || 0).toFixed(2)),
        payrollEntries,
        examsCount,
        pendingAdmissions,
        homeworkCount,
        queryMs: Number((performance.now() - t0).toFixed(2)),
        engine: 'mongodb_aggregate',
      };
    }

    // SQLite SQL aggregation using json_extract — zero full-collection JS array loads!
    const sdb = ensureSqlite();
    const countCol = (col: string, extraSql = '', args: (string | number)[] = []) => {
      const row = sdb
        .prepare(`SELECT COUNT(*) AS cnt FROM documents WHERE collection = ? AND school_id = ? ${extraSql}`)
        .get(col, schoolId, ...args) as { cnt: number };
      return Number(row?.cnt || 0);
    };

    const placeholders = (arr: string[]) => arr.map(() => '?').join(',');
    let totalStudents = 0;
    let todayPresent = 0;
    let homeworkCount = 0;

    if (isAdminOrAcc) {
      totalStudents = countCol('students');
      todayPresent = countCol(
        'attendance',
        `AND json_extract(payload, '$.date') = ? AND json_extract(payload, '$.status') = 'present'`,
        [today]
      );
      homeworkCount = countCol('homework');
    } else if (role === 'TEACHER') {
      if (assignedClasses.length > 0) {
        const lowerClasses = assignedClasses.map((c) => c.toLowerCase());
        const ph = placeholders(lowerClasses);
        totalStudents = countCol('students', `AND lower(json_extract(payload, '$.className')) IN (${ph})`, lowerClasses);
        todayPresent = countCol(
          'attendance',
          `AND json_extract(payload, '$.date') = ? AND json_extract(payload, '$.status') = 'present' AND lower(json_extract(payload, '$.className')) IN (${ph})`,
          [today, ...lowerClasses]
        );
        homeworkCount = countCol('homework', `AND lower(json_extract(payload, '$.className')) IN (${ph})`, lowerClasses);
      }
    } else if (role === 'PARENT' || role === 'STUDENT') {
      if (linkedIds.length > 0) {
        const ph = placeholders(linkedIds);
        totalStudents = countCol('students', `AND id IN (${ph})`, linkedIds);
        todayPresent = countCol(
          'attendance',
          `AND json_extract(payload, '$.date') = ? AND json_extract(payload, '$.status') = 'present' AND json_extract(payload, '$.studentId') IN (${ph})`,
          [today, ...linkedIds]
        );
        const classRows = sdb
          .prepare(
            `SELECT DISTINCT lower(json_extract(payload, '$.className')) AS cn FROM documents WHERE collection = 'students' AND school_id = ? AND id IN (${ph})`
          )
          .all(schoolId, ...linkedIds) as Array<{ cn: string }>;
        const clsList = classRows.map((r) => r.cn).filter(Boolean);
        if (clsList.length > 0) {
          const cph = placeholders(clsList);
          homeworkCount = countCol('homework', `AND lower(json_extract(payload, '$.className')) IN (${cph})`, clsList);
        }
      }
    }

    let feeCollectedPkr = 0;
    let feePendingPkr = 0;
    if (isAdminOrAcc) {
      const feeRow = sdb
        .prepare(
          `SELECT
             COALESCE(SUM(COALESCE(CAST(json_extract(payload, '$.paidAmount') AS REAL), 0)), 0) AS collected,
             COALESCE(SUM(CASE
               WHEN json_extract(payload, '$.status') != 'paid' THEN
                 MAX(0, COALESCE(CAST(json_extract(payload, '$.totalAmount') AS REAL), 0) - COALESCE(CAST(json_extract(payload, '$.paidAmount') AS REAL), 0))
               ELSE 0
             END), 0) AS pending
           FROM documents
           WHERE collection = 'fee_challans' AND school_id = ?`
        )
        .get(schoolId) as { collected: number; pending: number };
      feeCollectedPkr = Number((Number(feeRow?.collected || 0)).toFixed(2));
      feePendingPkr = Number((Number(feeRow?.pending || 0)).toFixed(2));
    }

    return {
      totalStudents,
      totalStaff: isAdminOrAcc ? countCol('staff') : 0,
      todayPresent,
      feeCollectedPkr,
      feePendingPkr,
      payrollEntries: isAdminOrAcc ? countCol('payroll') : 0,
      examsCount: countCol('exams'),
      pendingAdmissions: isAdmin
        ? countCol('admission_applications', `AND json_extract(payload, '$.status') = 'pending'`)
        : 0,
      homeworkCount,
      queryMs: Number((performance.now() - t0).toFixed(2)),
      engine: 'sqlite_sql',
    };
  },

  // Efficient database-level aggregation for Reports Summary
  async getSchoolReportSummary(schoolId: string): Promise<{
    studentsCount: number;
    attendanceRecords: number;
    attendanceRate: number;
    totalBilledPkr: number;
    totalCollectedPkr: number;
    totalOutstandingPkr: number;
    totalPayrollPkr: number;
    averageExamPercentage: number;
    classBreakdown: Array<{ className: string; count: number }>;
    queryMs: number;
    engine: 'mongodb_aggregate' | 'sqlite_sql';
  }> {
    const t0 = performance.now();
    if (mongoConnected && activeBackend === 'mongodb') {
      const [studentsCount, attAgg, feeAgg, payAgg, examAgg, classAgg] = await Promise.all([
        MODEL_MAP.students.countDocuments({ schoolId }),
        MODEL_MAP.attendance.aggregate([
          { $match: { schoolId } },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
            },
          },
        ]),
        MODEL_MAP.fee_challans.aggregate([
          { $match: { schoolId } },
          {
            $group: {
              _id: null,
              billed: { $sum: { $ifNull: ['$totalAmount', 0] } },
              collected: { $sum: { $ifNull: ['$paidAmount', 0] } },
            },
          },
        ]),
        MODEL_MAP.payroll.aggregate([
          { $match: { schoolId } },
          { $group: { _id: null, total: { $sum: { $ifNull: ['$netSalary', 0] } } } },
        ]),
        MODEL_MAP.exam_results.aggregate([
          { $match: { schoolId } },
          { $group: { _id: null, avgPct: { $avg: { $ifNull: ['$percentage', 0] } } } },
        ]),
        MODEL_MAP.students.aggregate([
          { $match: { schoolId } },
          { $group: { _id: { $ifNull: ['$className', 'Unassigned'] }, count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),
      ]);
      const a = (attAgg as Array<{ total?: number; present?: number }>)[0] || {};
      const f = (feeAgg as Array<{ billed?: number; collected?: number }>)[0] || {};
      const p = (payAgg as Array<{ total?: number }>)[0] || {};
      const e = (examAgg as Array<{ avgPct?: number }>)[0] || {};
      const totalAtt = Number(a.total || 0);
      const present = Number(a.present || 0);
      const billed = Number((f.billed || 0).toFixed(2));
      const collected = Number((f.collected || 0).toFixed(2));
      return {
        studentsCount,
        attendanceRecords: totalAtt,
        attendanceRate: totalAtt > 0 ? Number(((present / totalAtt) * 100).toFixed(1)) : 0,
        totalBilledPkr: billed,
        totalCollectedPkr: collected,
        totalOutstandingPkr: Math.max(0, Number((billed - collected).toFixed(2))),
        totalPayrollPkr: Number((p.total || 0).toFixed(2)),
        averageExamPercentage: Number((e.avgPct || 0).toFixed(1)),
        classBreakdown: (classAgg as Array<{ _id: string; count: number }>).map((r) => ({
          className: r._id || 'Unassigned',
          count: r.count,
        })),
        queryMs: Number((performance.now() - t0).toFixed(2)),
        engine: 'mongodb_aggregate',
      };
    }

    const sdb = ensureSqlite();
    const stuRow = sdb
      .prepare(`SELECT COUNT(*) AS cnt FROM documents WHERE collection = 'students' AND school_id = ?`)
      .get(schoolId) as { cnt: number };
    const attRow = sdb
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN json_extract(payload, '$.status') = 'present' THEN 1 ELSE 0 END) AS present
         FROM documents WHERE collection = 'attendance' AND school_id = ?`
      )
      .get(schoolId) as { total: number; present: number };
    const feeRow = sdb
      .prepare(
        `SELECT COALESCE(SUM(CAST(json_extract(payload, '$.totalAmount') AS REAL)), 0) AS billed,
                COALESCE(SUM(CAST(json_extract(payload, '$.paidAmount') AS REAL)), 0) AS collected
         FROM documents WHERE collection = 'fee_challans' AND school_id = ?`
      )
      .get(schoolId) as { billed: number; collected: number };
    const payRow = sdb
      .prepare(
        `SELECT COALESCE(SUM(CAST(json_extract(payload, '$.netSalary') AS REAL)), 0) AS total
         FROM documents WHERE collection = 'payroll' AND school_id = ?`
      )
      .get(schoolId) as { total: number };
    const examRow = sdb
      .prepare(
        `SELECT COALESCE(AVG(CAST(json_extract(payload, '$.percentage') AS REAL)), 0) AS avgPct
         FROM documents WHERE collection = 'exam_results' AND school_id = ?`
      )
      .get(schoolId) as { avgPct: number };
    const clsRows = sdb
      .prepare(
        `SELECT COALESCE(NULLIF(trim(json_extract(payload, '$.className')), ''), 'Unassigned') AS className,
                COUNT(*) AS count
         FROM documents
         WHERE collection = 'students' AND school_id = ?
         GROUP BY className
         ORDER BY count DESC`
      )
      .all(schoolId) as Array<{ className: string; count: number }>;

    const totalAtt = Number(attRow?.total || 0);
    const present = Number(attRow?.present || 0);
    const billed = Number(Number(feeRow?.billed || 0).toFixed(2));
    const collected = Number(Number(feeRow?.collected || 0).toFixed(2));
    return {
      studentsCount: Number(stuRow?.cnt || 0),
      attendanceRecords: totalAtt,
      attendanceRate: totalAtt > 0 ? Number(((present / totalAtt) * 100).toFixed(1)) : 0,
      totalBilledPkr: billed,
      totalCollectedPkr: collected,
      totalOutstandingPkr: Math.max(0, Number((billed - collected).toFixed(2))),
      totalPayrollPkr: Number(Number(payRow?.total || 0).toFixed(2)),
      averageExamPercentage: Number(Number(examRow?.avgPct || 0).toFixed(1)),
      classBreakdown: clsRows.map((r) => ({ className: r.className, count: Number(r.count) })),
      queryMs: Number((performance.now() - t0).toFixed(2)),
      engine: 'sqlite_sql',
    };
  },
};

