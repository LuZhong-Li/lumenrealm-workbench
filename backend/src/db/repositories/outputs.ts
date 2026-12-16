import type { Db } from '../connection.ts';
import { camelRow, camelRows, toJson, toSqlValue, updateColumns } from '../helpers.ts';
import type { Composition, ExportJob, ProviderConfig } from '../models.ts';
import { newId, nowIso } from '../../ids.ts';

// ---------- 时间线合成 ----------

export function createComposition(db: Db, projectId: string, input: { episodeId?: string | null; name?: string; data?: Composition['data'] } = {}): Composition {
  const id = newId('cmp');
  const now = nowIso();
  db.prepare(
    `INSERT INTO compositions (id, project_id, episode_id, name, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, projectId, input.episodeId ?? null, input.name ?? '主时间线', toJson(input.data ?? { clips: [] }), now, now);
  return getComposition(db, id)!;
}

export function getComposition(db: Db, id: string): Composition | undefined {
  return camelRow<Composition>(db.prepare('SELECT * FROM compositions WHERE id = ?').get(id));
}

export function listCompositions(db: Db, projectId: string): Composition[] {
  return camelRows<Composition>(db.prepare('SELECT * FROM compositions WHERE project_id = ? ORDER BY created_at').all(projectId));
}

export function updateComposition(db: Db, id: string, patch: { name?: string; episodeId?: string | null; data?: Composition['data'] }): Composition | undefined {
  const cols: Record<string, unknown> = {};
  if (patch.name !== undefined) cols.name = patch.name;
  if (patch.episodeId !== undefined) cols.episode_id = toSqlValue(patch.episodeId);
  if (patch.data !== undefined) cols.data_json = toJson(patch.data);
  if (Object.keys(cols).length) {
    cols.updated_at = nowIso();
    updateColumns(db, 'compositions', id, cols);
  }
  return getComposition(db, id);
}

export function deleteComposition(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM compositions WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

// ---------- 导出任务 ----------

export function insertExport(
  db: Db,
  input: { projectId: string; compositionId?: string | null; target: ExportJob['target']; params?: Record<string, unknown> },
): ExportJob {
  const id = newId('exp');
  const now = nowIso();
  db.prepare(
    `INSERT INTO exports (id, project_id, composition_id, target, status, params_json, queued_at, created_at)
     VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`,
  ).run(id, input.projectId, input.compositionId ?? null, input.target, toJson(input.params ?? {}), now, now);
  return getExport(db, id)!;
}

export function getExport(db: Db, id: string): ExportJob | undefined {
  return camelRow<ExportJob>(db.prepare('SELECT * FROM exports WHERE id = ?').get(id));
}

const EXPORT_COLUMNS: Record<string, string> = {
  status: 'status',
  outputAssetId: 'output_asset_id',
  outputPath: 'output_path',
  log: 'log',
  errorMessage: 'error_message',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
};

export function updateExport(
  db: Db,
  id: string,
  patch: Partial<Pick<ExportJob, 'status' | 'outputAssetId' | 'outputPath' | 'log' | 'errorMessage' | 'startedAt' | 'finishedAt'>>,
): ExportJob | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && EXPORT_COLUMNS[key]) cols[EXPORT_COLUMNS[key]] = toSqlValue(value);
  }
  if (Object.keys(cols).length) updateColumns(db, 'exports', id, cols);
  return getExport(db, id);
}

export function listExports(db: Db, filter: { projectId?: string; limit?: number } = {}): ExportJob[] {
  const where = filter.projectId ? 'WHERE project_id = ?' : '';
  const params: Array<string | number> = filter.projectId ? [filter.projectId] : [];
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  return camelRows<ExportJob>(db.prepare(`SELECT * FROM exports ${where} ORDER BY created_at DESC, id DESC LIMIT ?`).all(...params, limit));
}

// ---------- 发布记录（二期使用，一期提供基础读写） ----------

export interface PublishRecord {
  id: string;
  projectId: string;
  episodeId: string | null;
  platform: string;
  accountAlias: string;
  title: string;
  description: string;
  tags: string[];
  videoAssetId: string | null;
  exportId: string | null;
  coverAssetId: string | null;
  status: 'draft' | 'package_ready' | 'awaiting_confirm' | 'published' | 'failed' | 'canceled';
  packagePath: string | null;
  warnings: string[];
  externalUrl: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createPublishRecord(
  db: Db,
  input: {
    projectId: string;
    episodeId?: string | null;
    platform: string;
    accountAlias?: string;
    title?: string;
    description?: string;
    tags?: string[];
    videoAssetId?: string | null;
    exportId?: string | null;
    coverAssetId?: string | null;
    scheduledAt?: string | null;
  },
): PublishRecord {
  const id = newId('pub');
  const now = nowIso();
  db.prepare(
    `INSERT INTO publish_records (id, project_id, episode_id, platform, account_alias, title, description, tags_json, video_asset_id, export_id, cover_asset_id, scheduled_at, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.episodeId ?? null,
    input.platform,
    input.accountAlias ?? '',
    input.title ?? '',
    input.description ?? '',
    toJson(input.tags ?? [], []),
    input.videoAssetId ?? null,
    input.exportId ?? null,
    input.coverAssetId ?? null,
    input.scheduledAt || null,
    now,
    now,
  );
  return getPublishRecord(db, id)!;
}

export function getPublishRecord(db: Db, id: string): PublishRecord | undefined {
  return camelRow<PublishRecord>(db.prepare('SELECT * FROM publish_records WHERE id = ?').get(id));
}

export function listPublishRecords(db: Db, projectId: string): PublishRecord[] {
  return camelRows<PublishRecord>(db.prepare('SELECT * FROM publish_records WHERE project_id = ? ORDER BY created_at DESC').all(projectId));
}

export function updatePublishRecord(db: Db, id: string, patch: Partial<Omit<PublishRecord, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>>): PublishRecord | undefined {
  const columns: Record<string, string> = {
    episodeId: 'episode_id',
    platform: 'platform',
    accountAlias: 'account_alias',
    title: 'title',
    description: 'description',
    tags: 'tags_json',
    videoAssetId: 'video_asset_id',
    exportId: 'export_id',
    coverAssetId: 'cover_asset_id',
    status: 'status',
    packagePath: 'package_path',
    warnings: 'warnings_json',
    externalUrl: 'external_url',
    scheduledAt: 'scheduled_at',
    publishedAt: 'published_at',
    errorMessage: 'error_message',
  };
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && columns[key]) cols[columns[key]] = toSqlValue(value);
  }
  if (Object.keys(cols).length) {
    cols.updated_at = nowIso();
    updateColumns(db, 'publish_records', id, cols);
  }
  return getPublishRecord(db, id);
}

export function deletePublishRecord(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM publish_records WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

// ---------- Provider 配置与应用设置 ----------

export function getProviderConfig(db: Db, providerId: string): ProviderConfig | undefined {
  return camelRow<ProviderConfig>(db.prepare('SELECT * FROM provider_configs WHERE provider_id = ?').get(providerId));
}

export function listProviderConfigs(db: Db): ProviderConfig[] {
  return camelRows<ProviderConfig>(db.prepare('SELECT * FROM provider_configs').all());
}

export function upsertProviderConfig(
  db: Db,
  providerId: string,
  patch: { enabled?: boolean; baseUrl?: string | null; models?: Record<string, unknown>; extra?: Record<string, unknown> },
): ProviderConfig {
  const existing = getProviderConfig(db, providerId);
  const now = nowIso();
  if (!existing) {
    db.prepare('INSERT INTO provider_configs (provider_id, enabled, base_url, models_json, extra_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      providerId,
      // 与「无配置行 = 启用」保持一致：只改 Base URL / 模型列表时不应隐式停用 Provider
      patch.enabled === undefined ? 1 : patch.enabled ? 1 : 0,
      patch.baseUrl ?? null,
      toJson(patch.models ?? {}, {}),
      toJson(patch.extra ?? {}, {}),
      now,
    );
  } else {
    const cols: Record<string, unknown> = {};
    if (patch.enabled !== undefined) cols.enabled = patch.enabled ? 1 : 0;
    if (patch.baseUrl !== undefined) cols.base_url = toSqlValue(patch.baseUrl);
    if (patch.models !== undefined) cols.models_json = toJson(patch.models);
    if (patch.extra !== undefined) cols.extra_json = toJson(patch.extra);
    cols.updated_at = now;
    updateColumns(db, 'provider_configs', providerId, cols, 'provider_id');
  }
  return getProviderConfig(db, providerId)!;
}

export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as { value_json: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), nowIso());
}

export function getAllSettings(db: Db): Record<string, unknown> {
  const rows = db.prepare('SELECT key, value_json FROM app_settings').all() as Array<{ key: string; value_json: string }>;
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value_json);
    } catch {
      out[r.key] = null;
    }
  }
  return out;
}
