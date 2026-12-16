import type { Db } from '../connection.ts';
import { camelRow, camelRows, placeholders, toJson, toSqlValue, updateColumns } from '../helpers.ts';
import type { Asset, CanvasEdge, CanvasNode, CanvasNodeKind, Generation, Take, TakeKind } from '../models.ts';
import { newId, nowIso } from '../../ids.ts';

// ---------- 素材 ----------

export interface InsertAssetInput {
  id?: string;
  sha256: string;
  kind: Asset['kind'];
  mimeType: string;
  ext: string;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  storagePath: string;
  originalName?: string | null;
  source: Asset['source'];
}

export function insertAsset(db: Db, input: InsertAssetInput): Asset {
  const id = input.id ?? newId('asset');
  db.prepare(
    `INSERT INTO assets (id, sha256, kind, mime_type, ext, byte_size, width, height, duration_ms, storage_path, original_name, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.sha256,
    input.kind,
    input.mimeType,
    input.ext,
    input.byteSize,
    input.width ?? null,
    input.height ?? null,
    input.durationMs ?? null,
    input.storagePath,
    input.originalName ?? null,
    input.source,
    nowIso(),
  );
  return getAsset(db, id)!;
}

function attachTags(db: Db, asset: Asset | undefined): Asset | undefined {
  if (asset) asset.tags = listAssetTags(db, asset.id);
  return asset;
}

export function getAsset(db: Db, id: string): Asset | undefined {
  return attachTags(db, camelRow<Asset>(db.prepare('SELECT * FROM assets WHERE id = ?').get(id)));
}

export function getAssetBySha(db: Db, sha256: string): Asset | undefined {
  return attachTags(db, camelRow<Asset>(db.prepare('SELECT * FROM assets WHERE sha256 = ?').get(sha256)));
}

export function listAssets(
  db: Db,
  filter: { kind?: string; q?: string; tag?: string; source?: string; limit?: number; offset?: number } = {},
): { items: Asset[]; total: number } {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter.kind) {
    where.push('a.kind = ?');
    params.push(filter.kind);
  }
  if (filter.source) {
    where.push('a.source = ?');
    params.push(filter.source);
  }
  if (filter.tag) {
    where.push('EXISTS (SELECT 1 FROM asset_tags t WHERE t.asset_id = a.id AND t.tag = ?)');
    params.push(filter.tag);
  }
  if (filter.q) {
    where.push('(COALESCE(a.original_name, \'\') LIKE ? OR a.id = ? OR EXISTS (SELECT 1 FROM asset_tags t WHERE t.asset_id = a.id AND t.tag LIKE ?))');
    params.push(`%${filter.q}%`, filter.q, `%${filter.q}%`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM assets a ${clause}`).get(...params) as { c: number }).c;
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500);
  const offset = Math.max(filter.offset ?? 0, 0);
  const items = camelRows<Asset>(db.prepare(`SELECT a.* FROM assets a ${clause} ORDER BY a.created_at DESC, a.id LIMIT ? OFFSET ?`).all(...params, limit, offset));
  for (const item of items) item.tags = listAssetTags(db, item.id);
  return { items, total };
}

export function listAssetTags(db: Db, assetId: string): string[] {
  return (db.prepare('SELECT tag FROM asset_tags WHERE asset_id = ? ORDER BY tag').all(assetId) as Array<{ tag: string }>).map((r) => r.tag);
}

export function setAssetTags(db: Db, assetId: string, tags: string[]): string[] {
  const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM asset_tags WHERE asset_id = ?').run(assetId);
    const ins = db.prepare('INSERT INTO asset_tags (asset_id, tag) VALUES (?, ?)');
    for (const tag of clean) ins.run(assetId, tag);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return clean;
}

export function deleteAssetById(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM assets WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function listAssetsByIds(db: Db, ids: string[]): Asset[] {
  if (ids.length === 0) return [];
  const rows = db.prepare(`SELECT * FROM assets WHERE id IN (${placeholders(ids.length)})`).all(...ids);
  return camelRows<Asset>(rows);
}

// ---------- 画布节点与连线 ----------

/** SQLite 里 dirty 存 0/1，对外的节点模型统一为 boolean */
function mapNode(row: unknown): CanvasNode | undefined {
  const node = camelRow<CanvasNode>(row);
  if (node) node.dirty = Boolean(node.dirty);
  return node;
}

export function insertNode(
  db: Db,
  input: {
    id?: string;
    projectId: string;
    kind: CanvasNodeKind;
    title?: string;
    positionX?: number;
    positionY?: number;
    data?: Record<string, unknown>;
    refId?: string | null;
    shotId?: string | null;
  },
): CanvasNode {
  const id = input.id ?? newId('node');
  const now = nowIso();
  db.prepare(
    `INSERT INTO canvas_nodes (id, project_id, kind, title, position_x, position_y, data_json, ref_id, shot_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.kind,
    input.title ?? '',
    input.positionX ?? 0,
    input.positionY ?? 0,
    toJson(input.data ?? {}, {}),
    input.refId ?? null,
    input.shotId ?? null,
    now,
    now,
  );
  return getNode(db, id)!;
}

export function getNode(db: Db, id: string): CanvasNode | undefined {
  return mapNode(db.prepare('SELECT * FROM canvas_nodes WHERE id = ?').get(id));
}

export function listNodes(db: Db, projectId: string): CanvasNode[] {
  return (db.prepare('SELECT * FROM canvas_nodes WHERE project_id = ? ORDER BY created_at, id').all(projectId) as unknown[]).map((r) => mapNode(r)!);
}

const NODE_COLUMNS: Record<string, string> = {
  title: 'title',
  positionX: 'position_x',
  positionY: 'position_y',
  data: 'data_json',
  refId: 'ref_id',
  shotId: 'shot_id',
  currentTakeId: 'current_take_id',
  dirty: 'dirty',
  dirtyReason: 'dirty_reason',
  dirtyAt: 'dirty_at',
};

export interface NodePatch {
  title?: string;
  positionX?: number;
  positionY?: number;
  data?: Record<string, unknown>;
  refId?: string | null;
  shotId?: string | null;
  currentTakeId?: string | null;
  dirty?: boolean;
  dirtyReason?: string | null;
  dirtyAt?: string | null;
}

export function updateNode(db: Db, id: string, patch: NodePatch): CanvasNode | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const col = NODE_COLUMNS[key];
    if (!col) continue;
    cols[col] = key === 'data' ? toJson(value) : key === 'dirty' ? (value ? 1 : 0) : toSqlValue(value);
  }
  if (Object.keys(cols).length) {
    cols.updated_at = nowIso();
    updateColumns(db, 'canvas_nodes', id, cols);
  }
  return getNode(db, id);
}

export function deleteNode(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM canvas_nodes WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function insertEdge(
  db: Db,
  input: { projectId: string; sourceNodeId: string; sourceHandle?: string; targetNodeId: string; targetHandle?: string },
): CanvasEdge {
  const id = newId('edge');
  db.prepare(
    `INSERT INTO canvas_edges (id, project_id, source_node_id, source_handle, target_node_id, target_handle, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.projectId, input.sourceNodeId, input.sourceHandle ?? 'out', input.targetNodeId, input.targetHandle ?? 'in', nowIso());
  return camelRow<CanvasEdge>(db.prepare('SELECT * FROM canvas_edges WHERE id = ?').get(id))!;
}

export function getEdge(db: Db, id: string): CanvasEdge | undefined {
  return camelRow<CanvasEdge>(db.prepare('SELECT * FROM canvas_edges WHERE id = ?').get(id));
}

export function findEdge(db: Db, sourceNodeId: string, sourceHandle: string, targetNodeId: string, targetHandle: string): CanvasEdge | undefined {
  return camelRow<CanvasEdge>(
    db
      .prepare('SELECT * FROM canvas_edges WHERE source_node_id = ? AND source_handle = ? AND target_node_id = ? AND target_handle = ?')
      .get(sourceNodeId, sourceHandle, targetNodeId, targetHandle),
  );
}

export function listEdges(db: Db, projectId: string): CanvasEdge[] {
  return camelRows<CanvasEdge>(db.prepare('SELECT * FROM canvas_edges WHERE project_id = ? ORDER BY created_at, id').all(projectId));
}

export function deleteEdge(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM canvas_edges WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

// ---------- 生成记录 ----------

export interface InsertGenerationInput {
  id?: string;
  projectId: string;
  nodeId?: string | null;
  shotId?: string | null;
  kind: Generation['kind'];
  providerId: string;
  modelId: string;
  prompt?: string;
  negativePrompt?: string;
  params?: Record<string, unknown>;
  inputs?: Record<string, unknown>;
  seed?: number | null;
  retryOf?: string | null;
}

export function insertGeneration(db: Db, input: InsertGenerationInput): Generation {
  const id = input.id ?? newId('gen');
  const now = nowIso();
  db.prepare(
    `INSERT INTO generations (id, project_id, node_id, shot_id, kind, provider_id, model_id, prompt, negative_prompt, params_json, inputs_json, seed, status, retry_of, queued_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.nodeId ?? null,
    input.shotId ?? null,
    input.kind,
    input.providerId,
    input.modelId,
    input.prompt ?? '',
    input.negativePrompt ?? '',
    toJson(input.params ?? {}, {}),
    toJson(input.inputs ?? {}, {}),
    input.seed ?? null,
    input.retryOf ?? null,
    now,
    now,
  );
  return getGeneration(db, id)!;
}

export function getGeneration(db: Db, id: string): Generation | undefined {
  return camelRow<Generation>(db.prepare('SELECT * FROM generations WHERE id = ?').get(id));
}

const GENERATION_COLUMNS: Record<string, string> = {
  status: 'status',
  progress: 'progress_json',
  errorCode: 'error_code',
  errorMessage: 'error_message',
  providerRequestId: 'provider_request_id',
  seedUsed: 'seed_used',
  costAmount: 'cost_amount',
  costCurrency: 'cost_currency',
  costNote: 'cost_note',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
};

export interface GenerationPatch {
  status?: Generation['status'];
  progress?: Generation['progress'] | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  providerRequestId?: string | null;
  seedUsed?: string | number | null;
  costAmount?: number;
  costCurrency?: string;
  costNote?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export function updateGeneration(db: Db, id: string, patch: GenerationPatch): Generation | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const col = GENERATION_COLUMNS[key];
    if (!col) continue;
    cols[col] = key === 'progress' ? (value === null ? null : toJson(value)) : toSqlValue(value);
  }
  if (Object.keys(cols).length) updateColumns(db, 'generations', id, cols);
  return getGeneration(db, id);
}

export interface GenerationFilter {
  projectId?: string;
  status?: string;
  kind?: string;
  nodeId?: string;
  limit?: number;
  offset?: number;
}

export function listGenerations(db: Db, filter: GenerationFilter = {}): Generation[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter.projectId) {
    where.push('project_id = ?');
    params.push(filter.projectId);
  }
  if (filter.status) {
    where.push('status = ?');
    params.push(filter.status);
  }
  if (filter.kind) {
    where.push('kind = ?');
    params.push(filter.kind);
  }
  if (filter.nodeId) {
    where.push('node_id = ?');
    params.push(filter.nodeId);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const offset = Math.max(filter.offset ?? 0, 0);
  return camelRows<Generation>(db.prepare(`SELECT * FROM generations ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset));
}

export function listActiveGenerations(db: Db): Generation[] {
  return camelRows<Generation>(db.prepare(`SELECT * FROM generations WHERE status IN ('queued','running') ORDER BY queued_at, id`).all());
}

export function generationCostSummary(db: Db): { total: Record<string, number>; today: Record<string, number>; count: number } {
  const rows = db.prepare(`SELECT cost_currency AS currency, SUM(cost_amount) AS amount, COUNT(*) AS cnt FROM generations WHERE status = 'succeeded' GROUP BY cost_currency`).all() as Array<{ currency: string; amount: number; cnt: number }>;
  const total: Record<string, number> = {};
  let count = 0;
  for (const r of rows) {
    total[r.currency] = Math.round((r.amount ?? 0) * 10000) / 10000;
    count += r.cnt;
  }
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const todayRows = db
    .prepare(`SELECT cost_currency AS currency, SUM(cost_amount) AS amount FROM generations WHERE status = 'succeeded' AND created_at >= ? GROUP BY cost_currency`)
    .all(since.toISOString()) as Array<{ currency: string; amount: number }>;
  const today: Record<string, number> = {};
  for (const r of todayRows) today[r.currency] = Math.round((r.amount ?? 0) * 10000) / 10000;
  return { total, today, count };
}

// ---------- 产物版本（Take） ----------

export interface InsertTakeInput {
  generationId: string;
  projectId: string;
  nodeId?: string | null;
  shotId?: string | null;
  kind: TakeKind;
  assetId?: string | null;
  textContent?: string | null;
  label?: string;
  meta?: Record<string, unknown>;
}

export function nextTakeVersion(db: Db, nodeId: string | null, kind: TakeKind, generationId?: string): number {
  if (!nodeId) {
    // 节点已删除或未绑定节点：按「同一次生成 + 同类型」递增（一次生成通常只产生 1 个同类型 Take）
    if (!generationId) return 1;
    const row = db.prepare('SELECT COUNT(*) + 1 AS next FROM takes WHERE generation_id = ? AND kind = ?').get(generationId, kind) as { next: number };
    return row.next;
  }
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM takes WHERE node_id = ? AND kind = ?').get(nodeId, kind) as { next: number };
  return row.next;
}

export function insertTake(db: Db, input: InsertTakeInput, version?: number): Take {
  const id = newId('take');
  const ver = version ?? nextTakeVersion(db, input.nodeId ?? null, input.kind, input.generationId);
  db.prepare(
    `INSERT INTO takes (id, generation_id, project_id, node_id, shot_id, kind, asset_id, text_content, label, version, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.generationId,
    input.projectId,
    input.nodeId ?? null,
    input.shotId ?? null,
    input.kind,
    input.assetId ?? null,
    input.textContent ?? null,
    input.label ?? '',
    ver,
    toJson(input.meta ?? {}, {}),
    nowIso(),
  );
  return camelRow<Take>(db.prepare('SELECT * FROM takes WHERE id = ?').get(id))!;
}

export function getTake(db: Db, id: string): Take | undefined {
  return camelRow<Take>(db.prepare('SELECT * FROM takes WHERE id = ?').get(id));
}

export function listTakesByNode(db: Db, nodeId: string): Take[] {
  return camelRows<Take>(db.prepare('SELECT * FROM takes WHERE node_id = ? ORDER BY kind, version DESC').all(nodeId));
}

export function listTakesByProject(db: Db, projectId: string): Take[] {
  return camelRows<Take>(db.prepare('SELECT * FROM takes WHERE project_id = ? ORDER BY created_at DESC, id').all(projectId));
}

export function listTakesByGeneration(db: Db, generationId: string): Take[] {
  return camelRows<Take>(db.prepare('SELECT * FROM takes WHERE generation_id = ? ORDER BY version, id').all(generationId));
}

export function updateTake(db: Db, id: string, patch: { label?: string }): Take | undefined {
  if (patch.label !== undefined) db.prepare('UPDATE takes SET label = ? WHERE id = ?').run(patch.label, id);
  return getTake(db, id);
}

export function deleteTake(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM takes WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}
