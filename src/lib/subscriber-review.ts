import { createHash } from 'node:crypto';
import { getDb, importSubscribers, isEmailSuppressed, updateSubscriberGroups } from './db';

export type ImportRow = { email: string; name?: string; groupNames?: string[] };
export type GroupAction = 'merge' | 'replace' | 'new';
export type ReviewOptions = { action: GroupAction; selectedEmails?: string[]; newGroupName?: string; fingerprint: string; allowUngrouped?: boolean };

export function validateGroupIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 500 || value.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('invalid_groups');
  const ids = [...new Set(value)] as number[];
  const find = getDb().prepare('SELECT id FROM groups WHERE id=?');
  if (ids.some(id => !find.get(id))) throw new Error('invalid_groups');
  return ids;
}

function createNewGroup(name: unknown): number {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new Error('invalid_group_name');
  const db = getDb();
  if (db.prepare('SELECT id FROM groups WHERE name=? COLLATE NOCASE').get(name.trim())) throw new Error('group_exists');
  return Number(db.prepare('INSERT INTO groups(name) VALUES (?)').run(name.trim()).lastInsertRowid);
}

function normalizedRows(rows: ImportRow[]) {
  const unique = new Map<string, ImportRow>();
  for (const row of rows) {
    const email = row.email.trim().toLowerCase();
    const prior = unique.get(email);
    unique.set(email, { email, name: row.name || prior?.name, groupNames: [...new Set([...(prior?.groupNames || []), ...(row.groupNames || [])].map(n => n.trim()).filter(Boolean))] });
  }
  return [...unique.values()];
}

export function previewSubscribers(rows: ImportRow[], groupIds: number[], page = 1) {
  const db = getDb();
  validateGroupIds(groupIds);
  const defaults = groupIds.map(id => (db.prepare('SELECT name FROM groups WHERE id=?').get(id) as {name:string}).name);
  const entries = normalizedRows(rows).map(row => {
    const current = db.prepare('SELECT id,name,status FROM subscribers WHERE email=? COLLATE NOCASE').get(row.email) as {id:number;name:string|null;status:string} | undefined;
    const groups = current ? db.prepare('SELECT g.name FROM groups g JOIN subscriber_groups sg ON sg.group_id=g.id WHERE sg.subscriber_id=? ORDER BY g.id').all(current.id) as {name:string}[] : [];
    const blocked = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) || isEmailSuppressed(row.email);
    return { ...row, current: current ? {...current, groups:groups.map(g=>g.name)} : null, incomingGroups:[...new Set([...defaults,...(row.groupNames || [])])], blocked };
  });
  const eligible = entries.filter(row=>!row.blocked);
  const groupCounts = new Map<string,number>();
  for (const row of eligible) for (const name of row.incomingGroups) groupCounts.set(name,(groupCounts.get(name)||0)+1);
  const newUngroupedCount = eligible.filter(row=>!row.current && row.incomingGroups.length===0).length;
  const duplicates = entries.filter(row => row.current && !row.blocked);
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, Math.ceil(duplicates.length / 30)));
  return {
    fingerprint: createHash('sha256').update(JSON.stringify({entries,groupIds})).digest('hex'),
    groupSummary: [...groupCounts].map(([name,count])=>({name,count})), newUngroupedCount,
    total: entries.length, newCount: entries.filter(row=>!row.current&&!row.blocked).length,
    blockedCount: entries.filter(row=>row.blocked).length, repeatedCount:rows.length-entries.length,
    duplicateCount:duplicates.length, page:safePage, items:duplicates.slice((safePage-1)*30,safePage*30),
  };
}

export function applySubscriberReview(rows: ImportRow[], groupIds: number[], options: ReviewOptions) {
  return getDb().transaction(() => {
    if (!['merge','replace','new'].includes(options.action)) throw new Error('invalid_action');
    const preview = previewSubscribers(rows,groupIds);
    if (preview.fingerprint !== options.fingerprint) throw new Error('review_changed');
    if (options.action !== 'new' && preview.newUngroupedCount > 0 && options.allowUngrouped !== true) throw new Error('ungrouped_confirmation_required');
    if (options.selectedEmails !== undefined && (!Array.isArray(options.selectedEmails) || options.selectedEmails.some(e=>typeof e!=='string'))) throw new Error('invalid_selection');
    const selected = options.selectedEmails === undefined ? null : new Set(options.selectedEmails);
    const eligible = normalizedRows(rows).filter(row => {
      const exists = getDb().prepare('SELECT id FROM subscribers WHERE email=? COLLATE NOCASE').get(row.email);
      return !exists || selected === null || selected.has(row.email);
    });
    const eligibleEmails = new Set(eligible.map(row=>row.email));
    const result = { imported:0,updated:0,skipped:0,created_groups:0,skipped_rows:[] as {email:string;reason:string}[] };
    const newId = options.action === 'new' && eligible.some(r=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)&&!isEmailSuppressed(r.email)) ? createNewGroup(options.newGroupName) : undefined;
    if (newId) result.created_groups++;
    for (const row of normalizedRows(rows)) {
      if (!eligibleEmails.has(row.email)) { result.skipped++; result.skipped_rows.push({email:row.email,reason:'not_selected'}); continue; }
      const existing = getDb().prepare('SELECT id FROM subscribers WHERE email=? COLLATE NOCASE').get(row.email) as {id:number}|undefined;
      if (existing && options.action==='replace' && !isEmailSuppressed(row.email) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) updateSubscriberGroups(existing.id,[]);
      const imported = importSubscribers([newId ? {...row,groupNames:[]} : row],newId ? [newId] : groupIds);
      result.imported+=imported.imported; result.updated+=imported.updated; result.skipped+=imported.skipped; result.created_groups+=imported.created_groups; result.skipped_rows.push(...imported.skipped_rows);
    }
    return result;
  })();
}

export function bulkSubscriberGroups(ids: unknown, groupIds: unknown, action: GroupAction, newGroupName?: string) {
  return getDb().transaction(() => {
    if (!Array.isArray(ids) || !ids.length || ids.length>500 || ids.some(id=>!Number.isSafeInteger(id)||id<=0)) throw new Error('invalid_selection');
    if (!['merge','replace','new'].includes(action)) throw new Error('invalid_action');
    const db=getDb(), unique=[...new Set(ids)] as number[];
    if (unique.some(id=>!db.prepare('SELECT id FROM subscribers WHERE id=?').get(id))) throw new Error('review_changed');
    const targets=action==='new' ? [createNewGroup(newGroupName)] : validateGroupIds(groupIds);
    for(const id of unique) {
      if(action==='replace') updateSubscriberGroups(id,targets);
      else for(const gid of targets) db.prepare('INSERT OR IGNORE INTO subscriber_groups(subscriber_id,group_id) VALUES (?,?)').run(id,gid);
    }
    return {updated:unique.length};
  })();
}
