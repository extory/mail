import { campaignWhere, type CampaignFilter } from "./campaign-filter";
import { pageInfo, type PageRequest } from "./server-pagination";
import { chmodSync, existsSync } from "node:fs";
import Database from "better-sqlite3";
import path from "path";
import type { Subscriber, SendLog, Group, Draft, SavedImage } from "./types";

const DB_PATH = path.join(process.cwd(), "data", "mail.db");

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    chmodSync(path.dirname(DB_PATH), 0o700);
    db = new Database(DB_PATH);
    chmodSync(DB_PATH, 0o600);
    db.pragma("journal_mode = WAL");
    for (const file of [DB_PATH + "-wal", DB_PATH + "-shm"]) if (existsSync(file)) chmodSync(file, 0o600);
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS invitations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        code TEXT UNIQUE NOT NULL,
        invited_by INTEGER NOT NULL,
        used INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (invited_by) REFERENCES users(id)
      );
      CREATE TABLE IF NOT EXISTS groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS subscribers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        name TEXT,
        group_id INTEGER,
        created_at TEXT DEFAULT (datetime('now')),
        status TEXT DEFAULT 'active',
        FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS email_suppressions (
        email TEXT PRIMARY KEY COLLATE NOCASE,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT OR IGNORE INTO email_suppressions(email)
        SELECT lower(trim(email)) FROM subscribers WHERE status = 'unsubscribed';
      CREATE TABLE IF NOT EXISTS saved_images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject TEXT NOT NULL DEFAULT '',
        html_content TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL DEFAULT '',
        updated_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS send_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject TEXT NOT NULL,
        html_content TEXT NOT NULL,
        recipient_count INTEGER,
        sent_at TEXT DEFAULT (datetime('now')),
        status TEXT DEFAULT 'sent',
        prompt TEXT
      );
      CREATE TABLE IF NOT EXISTS sent_emails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        send_log_id INTEGER NOT NULL,
        resend_id TEXT UNIQUE NOT NULL,
        recipient_email TEXT NOT NULL,
        last_event TEXT DEFAULT 'sent',
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (send_log_id) REFERENCES send_log(id)
      );
      CREATE TABLE IF NOT EXISTS email_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        resend_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        data TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS subscriber_groups (
        subscriber_id INTEGER NOT NULL,
        group_id INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (subscriber_id, group_id),
        FOREIGN KEY (subscriber_id) REFERENCES subscribers(id) ON DELETE CASCADE,
        FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS draft_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        draft_id INTEGER NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        html_content TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL DEFAULT '',
        label TEXT,
        note TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (draft_id) REFERENCES drafts(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sent_emails_send_log ON sent_emails(send_log_id);
      CREATE INDEX IF NOT EXISTS idx_sent_emails_resend_id ON sent_emails(resend_id);
      CREATE INDEX IF NOT EXISTS idx_email_events_resend_id ON email_events(resend_id);
      CREATE INDEX IF NOT EXISTS idx_subscriber_groups_group ON subscriber_groups(group_id);
      CREATE INDEX IF NOT EXISTS idx_subscriber_groups_subscriber ON subscriber_groups(subscriber_id);
      CREATE INDEX IF NOT EXISTS idx_draft_revisions_draft ON draft_revisions(draft_id);
      CREATE TABLE IF NOT EXISTS scheduled_sends (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject TEXT NOT NULL,
        html_content TEXT NOT NULL,
        prompt TEXT,
        group_id INTEGER,
        embed_images INTEGER DEFAULT 0,
        scheduled_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        send_log_id INTEGER,
        error TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        sent_at TEXT,
        created_by INTEGER,
        FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE SET NULL,
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_scheduled_sends_pending ON scheduled_sends(status, scheduled_at);
    `);

    const userColumns = db.prepare("PRAGMA table_info(users)").all() as {name:string}[];
    if (!userColumns.some(c => c.name === "session_version")) db.exec("ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0");
    db.exec("CREATE TABLE IF NOT EXISTS auth_attempts (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL)");
    db.exec(`
      CREATE TABLE IF NOT EXISTS mfa_factors (user_id INTEGER PRIMARY KEY, method TEXT NOT NULL, secret TEXT, last_counter INTEGER NOT NULL DEFAULT -1);
      CREATE TABLE IF NOT EXISTS mfa_recovery (user_id INTEGER NOT NULL, code_hash TEXT NOT NULL, PRIMARY KEY(user_id,code_hash));
      CREATE TABLE IF NOT EXISTS mfa_challenges (id_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, method TEXT NOT NULL,
        purpose TEXT NOT NULL, version INTEGER NOT NULL, secret TEXT, code_hash TEXT, expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, last_sent INTEGER NOT NULL DEFAULT 0, sends INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS mfa_delivery (user_id INTEGER PRIMARY KEY, last_sent INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_mfa_challenges_user ON mfa_challenges(user_id,purpose);
    `);
    // One-time migration: move legacy single group_id into join table
    const migrated = db.prepare("SELECT COUNT(*) as c FROM subscriber_groups").get() as { c: number };
    if (migrated.c === 0) {
      db.exec(`
        INSERT OR IGNORE INTO subscriber_groups (subscriber_id, group_id)
        SELECT id, group_id FROM subscribers WHERE group_id IS NOT NULL
      `);
    }

    const campaignColumns = db.prepare("PRAGMA table_info(send_log)").all() as {name:string}[];
    if (!campaignColumns.some(c=>c.name === "target_group_id")) {
      db.exec("ALTER TABLE send_log ADD COLUMN target_group_id INTEGER; ALTER TABLE send_log ADD COLUMN target_group_name TEXT");
      // Only recover targets explicitly recorded by the scheduler. Do not infer from current memberships.
      db.exec(`UPDATE send_log SET target_group_id=(SELECT COALESCE(j.group_id,0) FROM scheduled_sends j WHERE j.send_log_id=send_log.id LIMIT 1),
        target_group_name=(SELECT g.name FROM scheduled_sends j JOIN groups g ON g.id=j.group_id WHERE j.send_log_id=send_log.id LIMIT 1)
        WHERE EXISTS(SELECT 1 FROM scheduled_sends j WHERE j.send_log_id=send_log.id)`);
    }
    db.exec("CREATE TABLE IF NOT EXISTS statistics_test_groups(group_id INTEGER PRIMARY KEY); CREATE INDEX IF NOT EXISTS idx_send_log_target_group ON send_log(target_group_id)");

    const draftColumns = db.prepare("PRAGMA table_info(drafts)").all() as { name: string }[];
    if (!draftColumns.some(column => column.name === "source_send_log_id")) {
      db.exec("ALTER TABLE drafts ADD COLUMN source_send_log_id INTEGER");
    }

    if (!draftColumns.some(column => column.name === "images_json")) {
      db.exec("ALTER TABLE drafts ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'");
    }

    // Migration: add note column to draft_revisions if missing
    const cols = db.prepare("PRAGMA table_info(draft_revisions)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "note")) {
      db.exec("ALTER TABLE draft_revisions ADD COLUMN note TEXT");
    }
  }
  return db;
}

// --- Groups ---

export function getGroups(): Group[] {
  const db = getDb();
  return db
    .prepare(`
      SELECT g.*, EXISTS(SELECT 1 FROM statistics_test_groups tg WHERE tg.group_id=g.id) AS is_test, COUNT(DISTINCT sg.subscriber_id) as subscriber_count
      FROM groups g
      LEFT JOIN subscriber_groups sg ON sg.group_id = g.id
      LEFT JOIN subscribers s ON s.id = sg.subscriber_id AND s.status = 'active'
      GROUP BY g.id
      ORDER BY g.name
    `)
    .all() as Group[];
}

export function addGroup(name: string): Group {
  const db = getDb();
  const result = db.prepare("INSERT INTO groups (name) VALUES (?)").run(name);
  return db.prepare("SELECT *, 0 as subscriber_count FROM groups WHERE id = ?").get(result.lastInsertRowid) as Group;
}

export function renameGroup(id: number, name: string): { id: number; name: string } | "duplicate" | null {
  const db = getDb();
  return db.transaction(() => {
    if (!db.prepare("SELECT id FROM groups WHERE id = ?").get(id)) return null;
    if (db.prepare("SELECT id FROM groups WHERE trim(name) = ? COLLATE NOCASE AND id != ?").get(name, id)) return "duplicate";
    db.prepare("UPDATE groups SET name = ? WHERE id = ?").run(name, id);
    return { id, name };
  })();
}

export function deleteGroup(id: number): void {
  const db = getDb();
  db.prepare("DELETE FROM subscriber_groups WHERE group_id = ?").run(id);
  db.prepare("DELETE FROM groups WHERE id = ?").run(id);
}

export function removeGroupMembers(groupId: number, subscriberIds: number[]): number | null {
  const db = getDb();
  return db.transaction(() => {
    if (!db.prepare("SELECT id FROM groups WHERE id = ?").get(groupId)) return null;
    const remove = db.prepare("DELETE FROM subscriber_groups WHERE group_id = ? AND subscriber_id = ?");
    // Clear legacy membership too, so startup migration cannot restore it.
    const clearLegacy = db.prepare("UPDATE subscribers SET group_id = NULL WHERE id = ? AND group_id = ?");
    let removed = 0;
    for (const id of new Set(subscriberIds)) {
      removed += remove.run(groupId, id).changes;
      clearLegacy.run(id, groupId);
    }
    return removed;
  })();
}

// --- Subscribers ---

interface RawSubscriberRow {
  id: number;
  email: string;
  name: string | null;
  created_at: string;
  status: "active" | "unsubscribed";
}

function attachGroups(rows: RawSubscriberRow[]): Subscriber[] {
  if (rows.length === 0) return [];
  const db = getDb();
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => "?").join(",");
  const groupRows = db
    .prepare(`
      SELECT sg.subscriber_id, g.id as gid, g.name as gname
      FROM subscriber_groups sg
      JOIN groups g ON g.id = sg.group_id
      WHERE sg.subscriber_id IN (${placeholders})
      ORDER BY g.name
    `)
    .all(...ids) as { subscriber_id: number; gid: number; gname: string }[];

  const byId = new Map<number, { id: number; name: string }[]>();
  for (const r of rows) byId.set(r.id, []);
  for (const g of groupRows) {
    byId.get(g.subscriber_id)?.push({ id: g.gid, name: g.gname });
  }

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    created_at: r.created_at,
    status: r.status,
    groups: byId.get(r.id) || [],
  }));
}

export function getSubscribers(search?: string, groupId?: number): Subscriber[] {
  return querySubscribers(search, groupId).items;
}

export function querySubscribers(search?: string, groupId?: number, paging?: PageRequest) {
  const db = getDb();
  let sql = `
    SELECT s.id, s.email, s.name, s.created_at, s.status
    FROM subscribers s
    WHERE s.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM email_suppressions es WHERE es.email = s.email COLLATE NOCASE)
  `;
  const params: (string | number)[] = [];

  if (search) {
    sql += " AND (instr(lower(s.email), ?) > 0 OR instr(lower(COALESCE(s.name, '')), ?) > 0)";
    params.push(search.trim().toLowerCase(), search.trim().toLowerCase());
  }
  if (groupId !== undefined) {
    if (groupId === 0) {
      sql += " AND NOT EXISTS (SELECT 1 FROM subscriber_groups sg2 WHERE sg2.subscriber_id = s.id)";
    } else {
      sql += " AND EXISTS (SELECT 1 FROM subscriber_groups sg2 WHERE sg2.subscriber_id = s.id AND sg2.group_id = ?)";
      params.push(groupId);
    }
  }

  const total = (db.prepare(`SELECT COUNT(*) as total FROM (${sql})`).get(...params) as {total:number}).total;
  const info = pageInfo(total, paging ?? {page:1, pageSize:Math.max(1,total)});
  sql += " ORDER BY s.created_at DESC, s.id DESC";
  if (paging) { sql += " LIMIT ? OFFSET ?"; params.push(info.pageSize, info.offset); }
  const rows = db.prepare(sql).all(...params) as RawSubscriberRow[];
  return {...info, items: attachGroups(rows)};
}

export function getSubscriberCount(): number {
  const db = getDb();
  const row = db
    .prepare("SELECT COUNT(*) as count FROM subscribers WHERE status = 'active'")
    .get() as { count: number };
  return row.count;
}

function setSubscriberGroups(subscriberId: number, groupIds: number[]): void {
  const db = getDb();
  db.prepare("DELETE FROM subscriber_groups WHERE subscriber_id = ?").run(subscriberId);
  if (groupIds.length === 0) return;
  const insert = db.prepare("INSERT OR IGNORE INTO subscriber_groups (subscriber_id, group_id) VALUES (?, ?)");
  const tx = db.transaction(() => {
    for (const gid of groupIds) insert.run(subscriberId, gid);
  });
  tx();
}

function addToGroups(subscriberId: number, groupIds: number[]): void {
  if (groupIds.length === 0) return;
  const db = getDb();
  const insert = db.prepare("INSERT OR IGNORE INTO subscriber_groups (subscriber_id, group_id) VALUES (?, ?)");
  const tx = db.transaction(() => {
    for (const gid of groupIds) insert.run(subscriberId, gid);
  });
  tx();
}

function getSubscriberById(id: number): Subscriber | undefined {
  const db = getDb();
  const row = db.prepare(`
    SELECT s.id, s.email, s.name, s.created_at, s.status
    FROM subscribers s WHERE s.id = ?
  `).get(id) as RawSubscriberRow | undefined;
  if (!row) return undefined;
  return attachGroups([row])[0];
}

export function addSubscriber(email: string, name?: string, groupIds?: number[]): Subscriber {
  const db = getDb();
  email = email.trim().toLowerCase();
  if (isEmailSuppressed(email)) throw new Error("email_unsubscribed");
  const existing = db.prepare("SELECT id FROM subscribers WHERE email = ? COLLATE NOCASE").get(email) as { id: number } | undefined;
  let sub: { id: number };
  if (existing) {
    db.prepare("UPDATE subscribers SET name = COALESCE(?, name) WHERE id = ?").run(name || null, existing.id);
    sub = existing;
  } else {
    const result = db.prepare("INSERT INTO subscribers (email, name) VALUES (?, ?)").run(email, name || null);
    sub = { id: Number(result.lastInsertRowid) };
  }

  if (groupIds && groupIds.length > 0) {
    addToGroups(sub.id, groupIds);
  }

  return getSubscriberById(sub.id)!;
}

export function updateSubscriberDetails(id: number, email: string, name: string): Subscriber | "duplicate" | "unsubscribed" | undefined {
  const db = getDb();
  return db.transaction(() => {
    const current = getSubscriberById(id);
    if (!current) return undefined;
    if (current.email.toLowerCase() !== email.toLowerCase() && isEmailSuppressed(email)) return "unsubscribed";
    const duplicate = db.prepare("SELECT id FROM subscribers WHERE email = ? COLLATE NOCASE AND id != ?").get(email, id);
    if (duplicate) return "duplicate";
    db.prepare("UPDATE subscribers SET email = ?, name = ? WHERE id = ?").run(email, name || null, id);
    return getSubscriberById(id);
  })();
}

export function updateSubscriberGroups(id: number, groupIds: number[]): void {
  setSubscriberGroups(id, groupIds);
}

export function isEmailSuppressed(email: string): boolean {
  const db = getDb();
  return Boolean(db.prepare("SELECT 1 FROM email_suppressions WHERE email = ? COLLATE NOCASE").get(email.trim()) ||
    db.prepare("SELECT 1 FROM subscribers WHERE email = ? COLLATE NOCASE AND status = 'unsubscribed'").get(email.trim()));
}

export function getUnsubscribedEmails(): { email: string; created_at: string; subscriber_count: number }[] {
  return getDb().prepare(`SELECT es.email, es.created_at,
    (SELECT COUNT(*) FROM subscribers s WHERE s.email = es.email COLLATE NOCASE) AS subscriber_count
    FROM email_suppressions es ORDER BY es.created_at DESC, es.email`).all() as { email: string; created_at: string; subscriber_count: number }[];
}

// Remove subscriber records and group memberships, never suppression records.
export function deleteSuppressedSubscribers(emails: string[]): number {
  const db = getDb();
  return db.transaction(() => {
    const findSuppression = db.prepare("SELECT 1 FROM email_suppressions WHERE email = ? COLLATE NOCASE");
    if (emails.some(email => !findSuppression.get(email))) throw new Error("not_suppressed");
    const findSubscribers = db.prepare("SELECT id FROM subscribers WHERE email = ? COLLATE NOCASE");
    let removed = 0;
    for (const email of new Set(emails)) {
      const subscribers = findSubscribers.all(email) as { id: number }[];
      for (const subscriber of subscribers) removed += deleteSubscribers([subscriber.id]);
    }
    return removed;
  })();
}

export function removeSubscriber(id: number): void {
  const subscriber = getSubscriberById(id);
  if (subscriber) unsubscribeByEmail(subscriber.email);
}

export function unsubscribeByEmail(email: string): boolean {
  const db = getDb();
  const normalized = email.trim().toLowerCase();
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO email_suppressions(email) VALUES (?)").run(normalized);
    db.prepare("UPDATE subscribers SET status = 'unsubscribed' WHERE email = ? COLLATE NOCASE").run(normalized);
  })();
  return true;
}

function getOrCreateGroupByName(name: string): number {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM groups WHERE name = ?").get(name) as { id: number } | undefined;
  if (existing) return existing.id;
  const result = db.prepare("INSERT INTO groups (name) VALUES (?)").run(name);
  return Number(result.lastInsertRowid);
}

export interface SkippedRow {
  email: string;
  name?: string;
  groupNames?: string[];
  reason: string;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  created_groups: number;
  updated: number;
  skipped_rows: SkippedRow[];
}

export function importSubscribers(
  rows: { email: string; name?: string; groupNames?: string[] }[],
  defaultGroupIds?: number[]
): ImportResult {
  const db = getDb();
  const findByEmail = db.prepare("SELECT id, name, status FROM subscribers WHERE email = ? COLLATE NOCASE");
  const insertSub = db.prepare("INSERT INTO subscribers (email, name) VALUES (?, ?)");
  const updateStatusAndName = db.prepare(
    "UPDATE subscribers SET status = 'active', name = COALESCE(?, name) WHERE id = ?"
  );
  const insertGroup = db.prepare(
    "INSERT OR IGNORE INTO subscriber_groups (subscriber_id, group_id) VALUES (?, ?)"
  );

  const uniqueNames = new Set<string>();
  for (const row of rows) {
    if (row.groupNames) {
      for (const n of row.groupNames) {
        const trimmed = n.trim();
        if (trimmed) uniqueNames.add(trimmed);
      }
    }
  }

  const transaction = db.transaction(() => {
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    let createdGroups = 0;
    const skipped_rows: SkippedRow[] = [];
    const seenEmails = new Set<string>();

    const nameToId = new Map<string, number>();
    for (const name of uniqueNames) {
      const existing = db.prepare("SELECT id FROM groups WHERE name = ?").get(name) as { id: number } | undefined;
      if (existing) {
        nameToId.set(name, existing.id);
      } else {
        const result = db.prepare("INSERT INTO groups (name) VALUES (?)").run(name);
        nameToId.set(name, Number(result.lastInsertRowid));
        createdGroups++;
      }
    }

    for (const row of rows) {
      const email = row.email.toLowerCase().trim();

      // Validate email format
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        skipped++;
        skipped_rows.push({ ...row, reason: "invalid_email" });
        continue;
      }

      // Duplicate within this CSV
      if (seenEmails.has(email)) {
        skipped++;
        skipped_rows.push({ ...row, reason: "duplicate_in_csv" });
        continue;
      }
      seenEmails.add(email);

      if (isEmailSuppressed(email)) {
        skipped++;
        skipped_rows.push({ ...row, reason: "previously_unsubscribed" });
        continue;
      }
      const existing = findByEmail.get(email) as { id: number; name: string | null; status: string } | undefined;
      let subscriberId: number;

      if (existing) {
        // Only active, non-suppressed addresses reach this update.
        updateStatusAndName.run(row.name || null, existing.id);
        subscriberId = existing.id;
        updated++;
      } else {
        // New subscriber
        try {
          const result = insertSub.run(email, row.name || null);
          subscriberId = Number(result.lastInsertRowid);
          imported++;
        } catch (err) {
          skipped++;
          skipped_rows.push({
            ...row,
            reason: err instanceof Error ? `db_error: ${err.message}` : "db_error",
          });
          continue;
        }
      }

      if (defaultGroupIds && defaultGroupIds.length > 0) {
        for (const gid of defaultGroupIds) insertGroup.run(subscriberId, gid);
      }
      if (row.groupNames) {
        for (const name of row.groupNames) {
          const trimmed = name.trim();
          if (!trimmed) continue;
          const gid = nameToId.get(trimmed);
          if (gid) insertGroup.run(subscriberId, gid);
        }
      }
    }

    return { imported, updated, skipped, created_groups: createdGroups, skipped_rows };
  });
  return transaction();
}

// Bulk delete (hard delete — for cleanup of bad imports)
export function deleteSubscribers(ids: number[]): number {
  if (ids.length === 0) return 0;
  const db = getDb();
  const placeholders = ids.map(() => "?").join(",");
  // join table rows cascade via FK; do explicit delete to be safe even if FK
  // pragma is not active
  db.prepare(`DELETE FROM subscriber_groups WHERE subscriber_id IN (${placeholders})`).run(...ids);
  const result = db.prepare(`DELETE FROM subscribers WHERE id IN (${placeholders})`).run(...ids);
  return result.changes;
}

// Exported for use elsewhere
export { getOrCreateGroupByName };

// --- Drafts ---

export function getDrafts(): Draft[] {
  const db = getDb();
  return db.prepare("SELECT * FROM drafts ORDER BY updated_at DESC").all() as Draft[];
}

export function getDraft(id: number): Draft | undefined {
  const db = getDb();
  return db.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as Draft | undefined;
}

export function saveDraft(subject: string, htmlContent: string, prompt: string, id?: number, imagesJson?: string): Draft {
  const db = getDb();
  if (id) {
    db.prepare("UPDATE drafts SET subject = ?, html_content = ?, prompt = ?, images_json = COALESCE(?, images_json), updated_at = datetime('now') WHERE id = ?")
      .run(subject, htmlContent, prompt, imagesJson ?? null, id);
    return db.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as Draft;
  }
  const result = db.prepare("INSERT INTO drafts (subject, html_content, prompt, images_json) VALUES (?, ?, ?, ?)").run(subject, htmlContent, prompt, imagesJson ?? "[]");
  return db.prepare("SELECT * FROM drafts WHERE id = ?").get(result.lastInsertRowid) as Draft;
}

export function deleteDraft(id: number): void {
  deleteDrafts([id]);
}

export function deleteDrafts(ids: number[]): number {
  const db = getDb();
  const deleteRevisions = db.prepare("DELETE FROM draft_revisions WHERE draft_id = ?");
  const deleteOne = db.prepare("DELETE FROM drafts WHERE id = ?");
  return db.transaction(() => {
    let deleted = 0;
    for (const id of new Set(ids)) {
      deleteRevisions.run(id);
      deleted += deleteOne.run(id).changes;
    }
    return deleted;
  })();
}

// --- Draft Revisions ---

export interface DraftRevision {
  id: number;
  draft_id: number;
  subject: string;
  html_content: string;
  prompt: string;
  label: string | null;
  note: string | null;
  created_at: string;
}

export function addDraftRevision(
  draftId: number,
  subject: string,
  htmlContent: string,
  prompt: string,
  label?: string,
  note?: string
): DraftRevision {
  const db = getDb();
  const result = db
    .prepare(
      "INSERT INTO draft_revisions (draft_id, subject, html_content, prompt, label, note) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(draftId, subject, htmlContent, prompt, label || null, note || null);
  return db
    .prepare("SELECT * FROM draft_revisions WHERE id = ?")
    .get(result.lastInsertRowid) as DraftRevision;
}

export function getDraftRevisions(draftId: number): DraftRevision[] {
  const db = getDb();
  return db
    .prepare("SELECT * FROM draft_revisions WHERE draft_id = ? ORDER BY id DESC")
    .all(draftId) as DraftRevision[];
}

export function getDraftRevision(id: number): DraftRevision | undefined {
  const db = getDb();
  return db
    .prepare("SELECT * FROM draft_revisions WHERE id = ?")
    .get(id) as DraftRevision | undefined;
}

export function deleteDraftRevision(id: number): void {
  const db = getDb();
  db.prepare("DELETE FROM draft_revisions WHERE id = ?").run(id);
}

// --- Users ---

export interface DbUser {
  session_version: number;
  id: number;
  email: string;
  password_hash: string;
  role: string;
  created_at: string;
}

export function getUserCount(): number {
  const db = getDb();
  const row = db.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };
  return row.count;
}

export function getUserByEmail(email: string): DbUser | undefined {
  const db = getDb();
  return db.prepare("SELECT * FROM users WHERE email = ?").get(email) as DbUser | undefined;
}

export function createUser(email: string, passwordHash: string, role: string = "user"): DbUser {
  const db = getDb();
  const result = db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)").run(email, passwordHash, role);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid) as DbUser;
}

export function updateUserPassword(id: number, passwordHash: string): void {
  const db = getDb();
  db.prepare("UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?").run(passwordHash, id);
}

export function revokeUserSessions(id: number): void {
  getDb().prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").run(id);
}

export function getUserById(id: number): DbUser | undefined {
  const db = getDb();
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as DbUser | undefined;
}

// --- Invitations ---

export interface DbInvitation {
  id: number;
  email: string;
  code: string;
  invited_by: number;
  used: number;
  created_at: string;
}

export function createInvitation(email: string, code: string, invitedBy: number): DbInvitation {
  const db = getDb();
  const result = db.prepare("INSERT INTO invitations (email, code, invited_by) VALUES (?, ?, ?)").run(email, code, invitedBy);
  return db.prepare("SELECT * FROM invitations WHERE id = ?").get(result.lastInsertRowid) as DbInvitation;
}

export function getInvitationByCode(code: string): DbInvitation | undefined {
  const db = getDb();
  return db.prepare("SELECT * FROM invitations WHERE code = ? AND used = 0").get(code) as DbInvitation | undefined;
}

export function markInvitationUsed(id: number): void {
  const db = getDb();
  db.prepare("UPDATE invitations SET used = 1 WHERE id = ?").run(id);
}

export function getInvitations(): DbInvitation[] {
  const db = getDb();
  return db.prepare("SELECT * FROM invitations ORDER BY created_at DESC").all() as DbInvitation[];
}

export function deleteInvitation(id: number): void {
  const db = getDb();
  db.prepare("DELETE FROM invitations WHERE id = ?").run(id);
}

// --- Send Log ---

export function addSendLog(
  subject: string,
  htmlContent: string,
  recipientCount: number,
  status: string,
  prompt?: string,
  targetGroupId?: number
): SendLog {
  const db = getDb();
  const result = db
    .prepare(
      "INSERT INTO send_log (subject, html_content, recipient_count, status, prompt, target_group_id, target_group_name) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .run(subject, htmlContent, recipientCount, status, prompt || null, targetGroupId ?? null, targetGroupId ? (db.prepare("SELECT name FROM groups WHERE id=?").get(targetGroupId) as {name:string}|undefined)?.name ?? null : null);
  return db
    .prepare("SELECT * FROM send_log WHERE id = ?")
    .get(result.lastInsertRowid) as SendLog;
}

export function getSendLog(id: number): SendLog | undefined {
  return getDb().prepare("SELECT * FROM send_log WHERE id = ?").get(id) as SendLog | undefined;
}

export function copySendToDraft(id: number): Draft | undefined {
  const db = getDb();
  return db.transaction(() => {
    const source = getSendLog(id);
    if (!source) return undefined;
    const draft = saveDraft(source.subject, source.html_content, "");
    db.prepare("UPDATE drafts SET source_send_log_id = ? WHERE id = ?").run(id,draft.id);
    addDraftRevision(draft.id,source.subject,source.html_content,"","copied");
    return getDraft(draft.id);
  })();
}

export function getHistoryPage(paging: PageRequest) {
  const connection = getDb();
  const total = (connection.prepare("SELECT COUNT(*) as total FROM send_log").get() as {total:number}).total;
  const info = pageInfo(total, paging);
  const items = connection.prepare("SELECT * FROM send_log ORDER BY sent_at DESC, id DESC LIMIT ? OFFSET ?").all(info.pageSize, info.offset) as SendLog[];
  return {...info, items};
}

export function getSendLogs(): SendLog[] {
  const db = getDb();
  return db
    .prepare("SELECT * FROM send_log ORDER BY sent_at DESC")
    .all() as SendLog[];
}

// --- Sent Emails & Events ---

export function saveSentEmail(sendLogId: number, resendId: string, recipientEmail: string): void {
  const db = getDb();
  db.prepare("INSERT OR IGNORE INTO sent_emails (send_log_id, resend_id, recipient_email) VALUES (?, ?, ?)")
    .run(sendLogId, resendId, recipientEmail);
}

export function recordEmailEvent(resendId: string, eventType: string, data?: string): void {
  const db = getDb();
  db.prepare("INSERT INTO email_events (resend_id, event_type, data) VALUES (?, ?, ?)").run(resendId, eventType, data || null);
  db.prepare("UPDATE sent_emails SET last_event = ? WHERE resend_id = ?").run(eventType, resendId);
}

// Recognize both current events and explicit suppression markers in older imports/webhooks.
// CASE protects JSON extraction from malformed legacy data. Alias is internal, never user input.
export function suppressedEmailSql(alias: "se" | "sent_emails"): string {
  return `(COALESCE(${alias}.last_event = 'suppressed', 0) OR EXISTS (
    SELECT 1 FROM email_events ev WHERE ev.resend_id = ${alias}.resend_id AND (
      ev.event_type = 'suppressed' OR (ev.event_type = 'failed' AND
        CASE WHEN json_valid(ev.data) THEN
          json_extract(ev.data, '$.reason') = 'suppressed' OR json_extract(ev.data, '$.provider_state') = 'suppressed'
        ELSE 0 END)
    )))`;
}

export interface SendLogStats {
  target_group_id: number | null;
  group_name: string | null;
  send_log_id: number;
  subject: string;
  sent_at: string;
  recipient_count: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  failed: number;
  suppressed: number;
}

// Email lifecycle is cumulative: sent → delivered → opened → clicked.
// last_event holds only the most recent state, so a clicked email no longer
// counts toward opened/delivered if we look at last_event alone.
// We use the email_events history to count whether each event has *ever*
// occurred for a given email.
//
// "sent" falls back to send_log.recipient_count when sent_emails is empty
// for a campaign — this happens when Resend's batch response shape changes
// and IDs aren't saved. Even without webhook events, the user should see
// how many emails left.
export function getSendLogStats(paging?: PageRequest, filter: CampaignFilter = {}): SendLogStats[] {
  const db = getDb();
  const where = campaignWhere(filter);
  return db.prepare(`
    SELECT
      sl.id as send_log_id,
      sl.target_group_id,
      COALESCE((SELECT name FROM groups WHERE id=sl.target_group_id),sl.target_group_name) AS group_name,
      sl.subject,
      sl.sent_at,
      sl.recipient_count,
      CASE
        WHEN COUNT(DISTINCT se.id) > 0 THEN COUNT(DISTINCT se.id)
        ELSE COALESCE(sl.recipient_count, 0)
      END as sent,
      COALESCE(SUM(CASE
        WHEN se.last_event IN ('delivered','opened','clicked')
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = se.resend_id AND ev.event_type IN ('delivered','opened','clicked'))
        THEN 1 ELSE 0 END), 0) as delivered,
      COALESCE(SUM(CASE
        WHEN se.last_event IN ('opened','clicked')
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = se.resend_id AND ev.event_type IN ('opened','clicked'))
        THEN 1 ELSE 0 END), 0) as opened,
      COALESCE(SUM(CASE
        WHEN se.last_event = 'clicked'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = se.resend_id AND ev.event_type = 'clicked')
        THEN 1 ELSE 0 END), 0) as clicked,
      COALESCE(SUM(CASE
        WHEN se.last_event = 'bounced'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = se.resend_id AND ev.event_type = 'bounced')
        THEN 1 ELSE 0 END), 0) as bounced,
      COALESCE(SUM(CASE
        WHEN se.last_event = 'complained'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = se.resend_id AND ev.event_type = 'complained')
        THEN 1 ELSE 0 END), 0) as complained,
      COALESCE(SUM(CASE
        WHEN NOT ${suppressedEmailSql('se')} AND (se.last_event = 'failed'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = se.resend_id AND ev.event_type = 'failed'))
        THEN 1 ELSE 0 END), 0) as failed,
      COALESCE(SUM(CASE WHEN ${suppressedEmailSql('se')} THEN 1 ELSE 0 END), 0) as suppressed
    FROM send_log sl
    LEFT JOIN sent_emails se ON se.send_log_id = sl.id
    ${where.sql}
    GROUP BY sl.id
    ORDER BY sl.sent_at DESC, sl.id DESC
    ${paging ? "LIMIT ? OFFSET ?" : ""}
  `).all(...where.params, ...(paging ? [paging.pageSize, (paging.page - 1) * paging.pageSize] : [])) as SendLogStats[];
}

export function getOverallStats(): {
  total_sent: number;
  total_delivered: number;
  total_opened: number;
  total_clicked: number;
  total_bounced: number;
  total_failed: number;
  total_suppressed: number;
} {
  const db = getDb();
  const fromEvents = db.prepare(`
    SELECT
      COUNT(*) as total_sent,
      SUM(CASE
        WHEN last_event IN ('delivered','opened','clicked')
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = sent_emails.resend_id AND ev.event_type IN ('delivered','opened','clicked'))
        THEN 1 ELSE 0 END) as total_delivered,
      SUM(CASE
        WHEN last_event IN ('opened','clicked')
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = sent_emails.resend_id AND ev.event_type IN ('opened','clicked'))
        THEN 1 ELSE 0 END) as total_opened,
      SUM(CASE
        WHEN last_event = 'clicked'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = sent_emails.resend_id AND ev.event_type = 'clicked')
        THEN 1 ELSE 0 END) as total_clicked,
      SUM(CASE
        WHEN last_event = 'bounced'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = sent_emails.resend_id AND ev.event_type = 'bounced')
        THEN 1 ELSE 0 END) as total_bounced,
      SUM(CASE
        WHEN NOT ${suppressedEmailSql('sent_emails')} AND (last_event = 'failed'
          OR EXISTS (SELECT 1 FROM email_events ev WHERE ev.resend_id = sent_emails.resend_id AND ev.event_type = 'failed'))
        THEN 1 ELSE 0 END) as total_failed,
      SUM(CASE WHEN ${suppressedEmailSql('sent_emails')} THEN 1 ELSE 0 END) as total_suppressed
    FROM sent_emails
  `).get() as { total_sent: number; total_delivered: number; total_opened: number; total_clicked: number; total_bounced: number; total_failed: number; total_suppressed: number };

  // Fallback: when sent_emails is empty (e.g. ID save failed), fall back
  // to send_log.recipient_count totals so the user still sees how many
  // emails actually went out.
  if (!fromEvents.total_sent || fromEvents.total_sent === 0) {
    const fromLogs = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status IN ('sent','partial') THEN recipient_count ELSE 0 END), 0) as total_sent,
        COALESCE(SUM(CASE WHEN status = 'failed' THEN recipient_count ELSE 0 END), 0) as total_failed
      FROM send_log
    `).get() as { total_sent: number; total_failed: number };
    return {
      total_sent: fromLogs.total_sent,
      total_delivered: 0,
      total_opened: 0,
      total_clicked: 0,
      total_bounced: 0,
      total_failed: fromLogs.total_failed,
      total_suppressed: 0,
    };
  }
  return fromEvents;
}

// --- Scheduled sends ---

export interface ScheduledSend {
  id: number;
  subject: string;
  html_content: string;
  prompt: string | null;
  group_id: number | null;
  embed_images: number;
  scheduled_at: string; // ISO UTC
  status: "pending" | "sending" | "sent" | "failed" | "canceled";
  send_log_id: number | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
  created_by: number | null;
}

export function createScheduledSend(
  subject: string,
  htmlContent: string,
  prompt: string | null,
  groupId: number | null,
  embedImages: boolean,
  scheduledAtIso: string,
  createdBy: number | null
): ScheduledSend {
  const db = getDb();
  const result = db
    .prepare(
      "INSERT INTO scheduled_sends (subject, html_content, prompt, group_id, embed_images, scheduled_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .run(
      subject,
      htmlContent,
      prompt,
      groupId,
      embedImages ? 1 : 0,
      scheduledAtIso,
      createdBy
    );
  return db
    .prepare("SELECT * FROM scheduled_sends WHERE id = ?")
    .get(result.lastInsertRowid) as ScheduledSend;
}

export function getScheduledSends(): ScheduledSend[] {
  const db = getDb();
  return db
    .prepare("SELECT * FROM scheduled_sends ORDER BY scheduled_at DESC")
    .all() as ScheduledSend[];
}

export function getScheduledSend(id: number): ScheduledSend | undefined {
  const db = getDb();
  return db
    .prepare("SELECT * FROM scheduled_sends WHERE id = ?")
    .get(id) as ScheduledSend | undefined;
}

export function cancelScheduledSend(id: number): boolean {
  const db = getDb();
  const result = db
    .prepare("UPDATE scheduled_sends SET status = 'canceled' WHERE id = ? AND status = 'pending'")
    .run(id);
  return result.changes > 0;
}

export function getDueScheduledSends(nowIso: string): ScheduledSend[] {
  const db = getDb();
  return db
    .prepare(
      "SELECT * FROM scheduled_sends WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 20"
    )
    .all(nowIso) as ScheduledSend[];
}

export function markScheduledSendRunning(id: number): boolean {
  const db = getDb();
  // Atomic claim so two workers can't pick up the same row.
  const result = db
    .prepare(
      "UPDATE scheduled_sends SET status = 'sending' WHERE id = ? AND status = 'pending'"
    )
    .run(id);
  return result.changes > 0;
}

export function markScheduledSendDone(
  id: number,
  sendLogId: number,
  status: "sent" | "failed",
  error: string | null
): void {
  const db = getDb();
  db.prepare(
    "UPDATE scheduled_sends SET status = ?, send_log_id = ?, error = ?, sent_at = datetime('now') WHERE id = ?"
  ).run(status, sendLogId, error, id);
}

// --- Dashboard ---

export function getDashboardData() {
  const db = getDb();

  const subscriberCount = (db.prepare("SELECT COUNT(*) as c FROM subscribers WHERE status = 'active'").get() as { c: number }).c;
  const unsubscribedCount = (db.prepare("SELECT COUNT(*) as c FROM email_suppressions").get() as { c: number }).c;
  const groupCount = (db.prepare("SELECT COUNT(*) as c FROM groups").get() as { c: number }).c;
  const draftCount = (db.prepare("SELECT COUNT(*) as c FROM drafts").get() as { c: number }).c;
  const campaignCount = (db.prepare("SELECT COUNT(*) as c FROM send_log").get() as { c: number }).c;

  const groups = db.prepare(`
    SELECT g.name, COUNT(DISTINCT sg.subscriber_id) as count
    FROM groups g
    LEFT JOIN subscriber_groups sg ON sg.group_id = g.id
    LEFT JOIN subscribers s ON s.id = sg.subscriber_id AND s.status = 'active'
    GROUP BY g.id ORDER BY count DESC LIMIT 5
  `).all() as { name: string; count: number }[];

  const emailStats = getOverallStats();

  const recentCampaigns = db.prepare(`
    SELECT sl.subject, sl.sent_at, sl.recipient_count, sl.status
    FROM send_log sl ORDER BY sl.sent_at DESC LIMIT 5
  `).all() as { subject: string; sent_at: string; recipient_count: number; status: string }[];

  return {
    subscriberCount,
    unsubscribedCount,
    groupCount,
    draftCount,
    campaignCount,
    groups,
    emailStats,
    recentCampaigns,
  };
}

// Shared image library, like groups and drafts. Deleting an entry must not
// remove its upload: previously sent emails and saved drafts still reference it.
export function getSavedImages(): SavedImage[] {
  return getDb().prepare("SELECT * FROM saved_images ORDER BY updated_at DESC, id DESC").all() as SavedImage[];
}

export function saveImage(url: string, name: string, description: string): SavedImage {
  const db = getDb();
  db.prepare(`INSERT INTO saved_images (url, name, description) VALUES (?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = datetime('now')`)
    .run(url, name, description);
  return db.prepare("SELECT * FROM saved_images WHERE url = ?").get(url) as SavedImage;
}

export function updateSavedImage(id: number, name: string, description: string): SavedImage | undefined {
  const db = getDb();
  db.prepare("UPDATE saved_images SET name = ?, description = ?, updated_at = datetime('now') WHERE id = ?").run(name, description, id);
  return db.prepare("SELECT * FROM saved_images WHERE id = ?").get(id) as SavedImage | undefined;
}

export function deleteSavedImage(id: number): boolean {
  return getDb().prepare("DELETE FROM saved_images WHERE id = ?").run(id).changes > 0;
}
