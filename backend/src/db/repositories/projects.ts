import type { Db } from '../connection.ts';
import { camelRow, camelRows, toJson, toSqlValue, updateColumns } from '../helpers.ts';
import type { Episode, Project } from '../models.ts';
import { newId, nowIso } from '../../ids.ts';

export interface CreateProjectInput {
  name: string;
  description?: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  fps?: number;
  settings?: Record<string, unknown>;
}

const ASPECT_DIMENSIONS: Record<string, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:3': { width: 1440, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
  '21:9': { width: 2520, height: 1080 },
};

export function createProject(db: Db, input: CreateProjectInput): Project {
  const id = newId('prj');
  const now = nowIso();
  const aspectRatio = input.aspectRatio ?? '16:9';
  const dims = ASPECT_DIMENSIONS[aspectRatio] ?? ASPECT_DIMENSIONS['16:9'];
  db.prepare(
    `INSERT INTO projects (id, name, description, aspect_ratio, width, height, fps, settings_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.description ?? '',
    aspectRatio,
    input.width ?? dims.width,
    input.height ?? dims.height,
    input.fps ?? 24,
    toJson(input.settings ?? {}, {}),
    now,
    now,
  );
  return getProject(db, id)!;
}

export function getProject(db: Db, id: string): Project | undefined {
  return camelRow<Project>(db.prepare('SELECT * FROM projects WHERE id = ?').get(id));
}

export interface ProjectListItem extends Project {
  episodeCount: number;
  shotCount: number;
  characterCount: number;
  nodeCount: number;
}

export function listProjects(db: Db, opts: { includeArchived?: boolean } = {}): ProjectListItem[] {
  const where = opts.includeArchived ? '' : 'WHERE p.archived_at IS NULL';
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM episodes e WHERE e.project_id = p.id) AS episode_count,
        (SELECT COUNT(*) FROM shots s JOIN episodes e ON e.id = s.episode_id WHERE e.project_id = p.id) AS shot_count,
        (SELECT COUNT(*) FROM characters c WHERE c.project_id = p.id) AS character_count,
        (SELECT COUNT(*) FROM canvas_nodes n WHERE n.project_id = p.id) AS node_count
       FROM projects p ${where} ORDER BY p.updated_at DESC`,
    )
    .all();
  return camelRows<ProjectListItem>(rows);
}

const PROJECT_COLUMNS: Record<string, string> = {
  name: 'name',
  description: 'description',
  aspectRatio: 'aspect_ratio',
  width: 'width',
  height: 'height',
  fps: 'fps',
  settings: 'settings_json',
  archivedAt: 'archived_at',
};

export function updateProject(db: Db, id: string, patch: Partial<Omit<CreateProjectInput, 'settings'> & { settings: Record<string, unknown>; archivedAt: string | null }>): Project | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const col = PROJECT_COLUMNS[key];
    if (!col) continue;
    cols[col] = key === 'settings' ? toJson(value) : toSqlValue(value);
  }
  cols.updated_at = nowIso();
  updateColumns(db, 'projects', id, cols);
  return getProject(db, id);
}

export function deleteProject(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function touchProject(db: Db, id: string): void {
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), id);
}

// ---------- 集 / 分集 ----------

export function createEpisode(db: Db, projectId: string, input: { title: string; synopsis?: string; orderIndex?: number }): Episode {
  const id = newId('ep');
  const now = nowIso();
  let orderIndex = input.orderIndex;
  if (orderIndex === undefined) {
    const row = db.prepare('SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM episodes WHERE project_id = ?').get(projectId) as { next: number };
    orderIndex = row.next;
  }
  db.prepare(
    `INSERT INTO episodes (id, project_id, title, order_index, synopsis, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, projectId, input.title, orderIndex, input.synopsis ?? '', now, now);
  touchProject(db, projectId);
  return getEpisode(db, id)!;
}

export function getEpisode(db: Db, id: string): Episode | undefined {
  return camelRow<Episode>(db.prepare('SELECT * FROM episodes WHERE id = ?').get(id));
}

export function listEpisodes(db: Db, projectId: string): Episode[] {
  return camelRows<Episode>(db.prepare('SELECT * FROM episodes WHERE project_id = ? ORDER BY order_index, created_at').all(projectId));
}

const EPISODE_COLUMNS: Record<string, string> = {
  title: 'title',
  synopsis: 'synopsis',
  orderIndex: 'order_index',
};

export function updateEpisode(db: Db, id: string, patch: { title?: string; synopsis?: string; orderIndex?: number }): Episode | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && EPISODE_COLUMNS[key]) cols[EPISODE_COLUMNS[key]] = toSqlValue(value);
  }
  if (Object.keys(cols).length) {
    cols.updated_at = nowIso();
    updateColumns(db, 'episodes', id, cols);
  }
  return getEpisode(db, id);
}

export function deleteEpisode(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM episodes WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}
