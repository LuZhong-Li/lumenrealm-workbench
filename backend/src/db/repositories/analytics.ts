import type { Db } from '../connection.ts';
import { newId, nowIso } from '../../ids.ts';
import type { AnalyticsRecord } from '../models.ts';

function map(row: any): AnalyticsRecord {
  return { id: row.id, projectId: row.project_id, episodeId: row.episode_id ?? null, publishRecordId: row.publish_record_id ?? null, platform: row.platform, accountAlias: row.account_alias ?? '', statDate: row.stat_date, plays: row.plays ?? 0, likes: row.likes ?? 0, comments: row.comments ?? 0, shares: row.shares ?? 0, favorites: row.favorites ?? 0, newFans: row.new_fans ?? 0, note: row.note ?? '', createdAt: row.created_at, updatedAt: row.updated_at };
}

export function listAnalytics(db: Db, q: { projectId?: string; platform?: string; accountAlias?: string; fromDate?: string; toDate?: string; limit?: number }): AnalyticsRecord[] {
  const conds: string[] = []; const args: any[] = [];
  if (q.projectId) { conds.push('project_id=?'); args.push(q.projectId); }
  if (q.platform) { conds.push('platform=?'); args.push(q.platform); }
  if (q.accountAlias) { conds.push('account_alias=?'); args.push(q.accountAlias); }
  if (q.fromDate) { conds.push('stat_date>=?'); args.push(q.fromDate); }
  if (q.toDate) { conds.push('stat_date<=?'); args.push(q.toDate); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const limit = Math.min(Math.max(q.limit ?? 200, 1), 1000);
  return (db.prepare(`SELECT * FROM analytics_records ${where} ORDER BY stat_date DESC, created_at DESC LIMIT ?`).all(...args, limit) as any[]).map(map);
}
export function getAnalytics(db: Db, id: string): AnalyticsRecord | undefined { const row = db.prepare('SELECT * FROM analytics_records WHERE id=?').get(id); return row ? map(row) : undefined; }
export function createAnalytics(db: Db, data: Omit<AnalyticsRecord, 'id'|'createdAt'|'updatedAt'>): AnalyticsRecord {
  const now = nowIso(); const rec: AnalyticsRecord = { id: newId('ana'), createdAt: now, updatedAt: now, ...data };
  db.prepare(`INSERT INTO analytics_records (id,project_id,episode_id,publish_record_id,platform,account_alias,stat_date,plays,likes,comments,shares,favorites,new_fans,note,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(rec.id, rec.projectId, rec.episodeId, rec.publishRecordId, rec.platform, rec.accountAlias, rec.statDate, rec.plays, rec.likes, rec.comments, rec.shares, rec.favorites, rec.newFans, rec.note, rec.createdAt, rec.updatedAt);
  return rec;
}
export function updateAnalytics(db: Db, id: string, patch: Partial<Omit<AnalyticsRecord,'id'|'projectId'|'createdAt'|'updatedAt'>>): AnalyticsRecord | undefined {
  const cur = getAnalytics(db, id); if (!cur) return undefined;
  const next = { ...cur, ...patch, updatedAt: nowIso() };
  db.prepare(`UPDATE analytics_records SET episode_id=?,publish_record_id=?,platform=?,account_alias=?,stat_date=?,plays=?,likes=?,comments=?,shares=?,favorites=?,new_fans=?,note=?,updated_at=? WHERE id=?`)
    .run(next.episodeId, next.publishRecordId, next.platform, next.accountAlias, next.statDate, next.plays, next.likes, next.comments, next.shares, next.favorites, next.newFans, next.note, next.updatedAt, next.id);
  return next;
}
export function deleteAnalytics(db: Db, id: string): boolean { return db.prepare('DELETE FROM analytics_records WHERE id=?').run(id).changes > 0; }

export function aggregateAnalytics(db: Db, q: { projectId?: string; fromDate?: string; toDate?: string }) {
  const conds: string[] = []; const args: any[] = [];
  if (q.projectId) { conds.push('a.project_id=?'); args.push(q.projectId); }
  if (q.fromDate) { conds.push('a.stat_date>=?'); args.push(q.fromDate); }
  if (q.toDate) { conds.push('a.stat_date<=?'); args.push(q.toDate); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT a.project_id as projectId, p.name as projectName, a.platform, a.account_alias as accountAlias,
      MIN(a.stat_date) as fromDate, MAX(a.stat_date) as toDate,
      SUM(a.plays) as totalPlays, SUM(a.likes) as totalLikes, SUM(a.comments) as totalComments,
      SUM(a.shares) as totalShares, SUM(a.favorites) as totalFavorites, SUM(a.new_fans) as totalNewFans,
      COUNT(*) as recordCount
    FROM analytics_records a LEFT JOIN projects p ON p.id=a.project_id
    ${where}
    GROUP BY a.project_id, a.platform, a.account_alias
    ORDER BY totalPlays DESC`).all(...args) as any[];
  return rows.map((r) => {
    const plays = Number(r.totalPlays || 0);
    const likes = Number(r.totalLikes || 0); const comments = Number(r.totalComments || 0);
    const shares = Number(r.totalShares || 0); const favorites = Number(r.totalFavorites || 0);
    return { ...r, totalPlays: plays, totalLikes: likes, totalComments: comments, totalShares: shares, totalFavorites: favorites, totalNewFans: Number(r.totalNewFans || 0), recordCount: Number(r.recordCount || 0),
      engagementRate: plays > 0 ? (likes + comments + shares + favorites) / plays : 0,
      likeRate: plays > 0 ? likes / plays : 0,
      shareRate: plays > 0 ? shares / plays : 0 };
  });
}
