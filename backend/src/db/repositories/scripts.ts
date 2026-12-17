import type { Db } from '../connection.ts';
import { newId, nowIso } from '../../ids.ts';
import type { Script, ScriptVersion } from '../models.ts';
import { touchProject } from './projects.ts';

function mapScript(row: any): Script { return { id: row.id, projectId: row.project_id, episodeId: row.episode_id ?? null, title: row.title, currentVersion: row.current_version, createdAt: row.created_at, updatedAt: row.updated_at }; }
function mapVersion(row: any): ScriptVersion { return { id: row.id, scriptId: row.script_id, version: row.version, content: row.content, note: row.note ?? '', createdAt: row.created_at }; }

export function listScripts(db: Db, projectId: string): Script[] {
  return (db.prepare('SELECT * FROM scripts WHERE project_id = ? ORDER BY updated_at DESC').all(projectId) as any[]).map(mapScript);
}
export function getScript(db: Db, id: string): Script | undefined {
  const row = db.prepare('SELECT * FROM scripts WHERE id = ?').get(id);
  return row ? mapScript(row) : undefined;
}
export function listScriptVersions(db: Db, scriptId: string): ScriptVersion[] {
  return (db.prepare('SELECT * FROM script_versions WHERE script_id = ? ORDER BY version DESC').all(scriptId) as any[]).map(mapVersion);
}
export function getScriptVersion(db: Db, scriptId: string, version: number): ScriptVersion | undefined {
  const row = db.prepare('SELECT * FROM script_versions WHERE script_id = ? AND version = ?').get(scriptId, version);
  return row ? mapVersion(row) : undefined;
}

export function createScript(db: Db, projectId: string, data: { title: string; episodeId?: string | null; content?: string; note?: string }): Script & { versions: ScriptVersion[] } {
  const now = nowIso();
  const script: Script = { id: newId('scr'), projectId, episodeId: data.episodeId ?? null, title: data.title, currentVersion: 1, createdAt: now, updatedAt: now };
  const ver: ScriptVersion = { id: newId('scv'), scriptId: script.id, version: 1, content: data.content ?? '', note: data.note ?? '', createdAt: now };
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO scripts (id, project_id, episode_id, title, current_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(script.id, script.projectId, script.episodeId, script.title, script.currentVersion, script.createdAt, script.updatedAt);
    db.prepare('INSERT INTO script_versions (id, script_id, version, content, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(ver.id, ver.scriptId, ver.version, ver.content, ver.note, ver.createdAt);
    touchProject(db, projectId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { ...script, versions: [ver] };
}

export function updateScript(db: Db, id: string, patch: Partial<Pick<Script, 'title' | 'episodeId'>>): Script | undefined {
  const cur = getScript(db, id); if (!cur) return undefined;
  const next = { ...cur, ...patch, updatedAt: nowIso() };
  db.prepare('UPDATE scripts SET title=?, episode_id=?, updated_at=? WHERE id=?').run(next.title, next.episodeId, next.updatedAt, id);
  touchProject(db, cur.projectId);
  return next;
}

export function appendScriptVersion(db: Db, scriptId: string, data: { content: string; note?: string }): ScriptVersion | undefined {
  const cur = getScript(db, scriptId); if (!cur) return undefined;
  const version = cur.currentVersion + 1;
  const now = nowIso();
  const ver: ScriptVersion = { id: newId('scv'), scriptId, version, content: data.content, note: data.note ?? '', createdAt: now };
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO script_versions (id, script_id, version, content, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(ver.id, ver.scriptId, ver.version, ver.content, ver.note, ver.createdAt);
    db.prepare('UPDATE scripts SET current_version=?, updated_at=? WHERE id=?').run(version, now, scriptId);
    touchProject(db, cur.projectId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return ver;
}

export function deleteScript(db: Db, id: string): boolean {
  const cur = getScript(db, id); if (!cur) return false;
  db.prepare('DELETE FROM scripts WHERE id = ?').run(id);
  touchProject(db, cur.projectId);
  return true;
}
