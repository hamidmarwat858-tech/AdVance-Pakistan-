import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, MONGODB_URI, SQLITE_PATH } from '../config.ts';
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
  | 'rate_limits';

export interface StoredDoc {
  id: string;
  schoolId?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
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
  `);
  sqliteDb = db;
  return db;
}

export async function initDatabase(): Promise<{ backend: 'mongodb' | 'sqlite'; message: string }> {
  ensureSqlite();
  if (MONGODB_URI) {
    try {
      await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
      mongoConnected = true;
      activeBackend = 'mongodb';
      return { backend: 'mongodb', message: 'Connected to MongoDB via Mongoose with schema validation enabled.' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown connection error';
      console.error('[DB] MongoDB connection failed, falling back to local SQLite store:', msg);
      activeBackend = 'sqlite';
      return {
        backend: 'sqlite',
        message: `MongoDB connection failed (${msg}). Using persistent local SQLite store.`,
      };
    }
  }
  activeBackend = 'sqlite';
  return {
    backend: 'sqlite',
    message: 'MONGODB_URI not configured; using persistent server-side SQLite store (.data/edvance.sqlite).',
  };
}

export function getDatabaseStatus() {
  return {
    activeBackend,
    mongoConnected,
    mongodbUriConfigured: Boolean(MONGODB_URI),
    schemaValidationEnforced: mongoConnected && activeBackend === 'mongodb',
  };
}

function parseDoc(raw: string): StoredDoc {
  return JSON.parse(raw) as StoredDoc;
}

function getModel(collection: CollectionName) {
  return MODEL_MAP[collection] || null;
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

  async purgeExpiredSessionsAndLimits(): Promise<{ sessionsRemoved: number; limitsRemoved: number }> {
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    let sessionsRemoved = 0;
    let limitsRemoved = 0;

    if (mongoConnected && activeBackend === 'mongodb') {
      const sRes = await MODEL_MAP.sessions.deleteMany({
        $or: [{ revoked: true }, { refreshExpiresAt: { $lte: nowIso } }],
      });
      const rRes = await MODEL_MAP.rate_limits.deleteMany({ resetAt: { $lte: nowMs } });
      return { sessionsRemoved: sRes.deletedCount || 0, limitsRemoved: rRes.deletedCount || 0 };
    }

    const sdb = ensureSqlite();
    const sessionRows = sdb
      .prepare(`SELECT id, payload FROM documents WHERE collection = 'sessions'`)
      .all() as Array<{ id: string; payload: string }>;
    const delStmt = sdb.prepare(`DELETE FROM documents WHERE collection = ? AND id = ?`);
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
    const limitRows = sdb
      .prepare(`SELECT id, payload FROM documents WHERE collection = 'rate_limits'`)
      .all() as Array<{ id: string; payload: string }>;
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
    return { sessionsRemoved, limitsRemoved };
  },
};
