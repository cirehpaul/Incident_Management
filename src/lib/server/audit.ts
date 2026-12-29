import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Account } from '@/lib/auth';
import { AUDIT_ACTION_LABELS, type AuditAction, type AuditEntry, type AuditOutcome, type AuditPage, type AuditTarget } from '@/types/audit';
import { dataFile } from './data-files';
import { sqlUtcDate } from '../../../database/connection.cjs';
import { getDatabase, type Database } from './database';

let writeFailed = false;

export async function recordAudit(actor: Account | null, action: AuditAction, target: AuditTarget, outcome: AuditOutcome = 'success', reason?: AuditEntry['reason']) {
  const timestamp = new Date().toISOString();
  const entry: AuditEntry = {
    id: randomUUID(), timestamp, action, outcome,
    actor: actor ? { id: actor.id, name: actor.name, username: actor.username, role: actor.role } : null,
    target: { type: target.type, ...(typeof target.id === 'string' ? { id: target.id.slice(0, 300) } : {}), ...(typeof target.count === 'number' && Number.isFinite(target.count) ? { count: target.count } : {}) },
    ...(reason ? { reason } : {}),
  };
  try {
    const db = getDatabase();
    if (db) {
      await db.execute(`INSERT INTO audit_events (event_id, occurred_at, action, outcome, actor_username, target_type, target_id, payload)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [entry.id, sqlUtcDate(timestamp), action, outcome, entry.actor?.username ?? null,
        entry.target.type, entry.target.id ?? null, JSON.stringify(entry)]);
      return;
    }
    mkdirSync(dataFile('audit', ''), { recursive: true });
    appendFileSync(dataFile('audit', `events-${timestamp.slice(0, 10)}.jsonl`), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    writeFailed = true;
    console.error('Audit event could not be recorded. Check the configured audit storage.');
  }
}

export interface AuditFilter {
  cursor?: string;
  query?: string;
  group?: string;
  outcome?: AuditOutcome;
  limit?: number;
}

function isStoredAuditEntry(value: unknown): value is AuditEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<AuditEntry>;
  const actor = entry.actor;
  const target = entry.target;
  const validActor = actor === null || (actor && typeof actor.name === 'string' && typeof actor.username === 'string' && typeof actor.id === 'string' && ['admin', 'super-admin'].includes(actor.role));
  const validTarget = target && ['account', 'session', 'weekly', 'monthly', 'aging', 'reports', 'incident', 'department', 'analytics'].includes(target.type)
    && (target.id === undefined || typeof target.id === 'string')
    && (target.count === undefined || Number.isSafeInteger(target.count));
  return typeof entry.id === 'string' && typeof entry.timestamp === 'string' && Number.isFinite(Date.parse(entry.timestamp))
    && typeof entry.action === 'string' && Object.hasOwn(AUDIT_ACTION_LABELS, entry.action)
    && (entry.outcome === 'success' || entry.outcome === 'failure') && !!validActor && !!validTarget
    && (entry.reason === undefined || ['invalid_credentials', 'rate_limited', 'account_locked', 'username_unavailable', 'invalid_input'].includes(entry.reason));
}

function matchesFilter(entry: AuditEntry, filter: AuditFilter, query: string) {
  if (filter.group && !entry.action.startsWith(`${filter.group}.`)) return false;
  if (filter.outcome && entry.outcome !== filter.outcome) return false;
  return !query || [entry.actor?.name, entry.actor?.username, entry.target.id, entry.target.type, AUDIT_ACTION_LABELS[entry.action]]
    .some(value => value?.toLowerCase().includes(query));
}

interface AuditPosition {
  occurred_at: string;
  source_order: bigint;
}

async function readDatabaseAudit(db: Database, filter: AuditFilter, query: string, limit: number): Promise<AuditPage> {
  const entries: AuditEntry[] = [];
  let storageWarning = writeFailed;
  let position: AuditPosition | undefined;
  if (filter.cursor) {
    [position] = await db.execute<AuditPosition[]>(
      'SELECT occurred_at, source_order FROM audit_events WHERE event_id = ?', [filter.cursor],
    );
    if (!position) throw new Error('Audit cursor no longer exists.');
  }
  for (;;) {
    const rows: (AuditPosition & { payload: string })[] = await db.execute(
      `SELECT occurred_at, source_order, payload FROM audit_events
       ${position ? 'WHERE (occurred_at < ? OR (occurred_at = ? AND source_order < ?))' : ''}
       ORDER BY occurred_at DESC, source_order DESC LIMIT 100`,
      position ? [position.occurred_at, position.occurred_at, position.source_order] : [],
    );
    for (const row of rows) {
      const entry: unknown = JSON.parse(row.payload);
      if (!isStoredAuditEntry(entry)) { storageWarning = true; continue; }
      if (!matchesFilter(entry, filter, query)) continue;
      entries.push(entry);
      if (entries.length > limit) return { entries: entries.slice(0, limit), nextCursor: entries[limit - 1].id, storageWarning };
    }
    if (rows.length < 100) return { entries, nextCursor: null, storageWarning };
    position = rows[rows.length - 1];
  }
}

export async function readAudit(filter: AuditFilter = {}): Promise<AuditPage> {
  const limit = Math.min(100, Math.max(1, filter.limit || 25));
  const query = filter.query?.trim().toLowerCase() || '';
  const db = getDatabase();
  if (db) return readDatabaseAudit(db, filter, query, limit);
  let files: string[];
  try { files = readdirSync(dataFile('audit', '')).filter(name => /^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort().reverse(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { entries: [], nextCursor: null, storageWarning: writeFailed };
  }
  const entries: AuditEntry[] = [];
  let foundCursor = !filter.cursor;
  let storageWarning = writeFailed;
  for (const file of files) {
    const lines = readFileSync(dataFile('audit', file), 'utf8').split('\n');
    for (let index = lines.length - 1; index >= 0; index--) {
      if (!lines[index].trim()) continue;
      let entry: AuditEntry;
      try {
        entry = JSON.parse(lines[index]);
        if (!isStoredAuditEntry(entry)) throw new Error('Invalid audit entry');
      } catch { storageWarning = true; continue; }
      if (!foundCursor) { if (entry.id === filter.cursor) foundCursor = true; continue; }
      if (!matchesFilter(entry, filter, query)) continue;
      entries.push(entry);
      if (entries.length > limit) return { entries: entries.slice(0, limit), nextCursor: entries[limit - 1].id, storageWarning };
    }
  }
  if (!foundCursor) throw new Error('Audit cursor no longer exists.');
  return { entries, nextCursor: null, storageWarning };
}
