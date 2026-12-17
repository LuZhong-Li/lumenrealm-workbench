import type { Db } from '../connection.ts';
import { newId, nowIso } from '../../ids.ts';
import type { PromptTemplate } from '../models.ts';
import { BUILTIN_PROMPT_TEMPLATES } from '../../../../providers/src/prompts/index.ts';

function map(row: any): PromptTemplate {
  let variables: any[] = [];
  try { variables = JSON.parse(row.variables_json || '[]'); } catch {}
  return { id: row.id, kind: row.kind, name: row.name, body: row.body ?? '', variables, builtin: !!row.builtin, createdAt: row.created_at, updatedAt: row.updated_at };
}

export function syncBuiltinPromptTemplates(db: Db): void {
  const now = nowIso();
  const stmt = db.prepare(`INSERT INTO prompt_templates (id,kind,name,body,variables_json,builtin,created_at,updated_at)
    VALUES (@id,@kind,@name,@body,@variables_json,@builtin,@created_at,@updated_at)
    ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,name=excluded.name,body=excluded.body,variables_json=excluded.variables_json,builtin=excluded.builtin,updated_at=excluded.updated_at`);
  db.exec('BEGIN');
  try {
    for (const t of BUILTIN_PROMPT_TEMPLATES) {
      stmt.run({ id: t.id, kind: t.kind, name: t.name, body: t.body, variables_json: JSON.stringify(t.variables ?? []), builtin: 1, created_at: now, updated_at: now });
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function listPromptTemplates(db: Db, kind?: string): PromptTemplate[] {
  if (kind) return (db.prepare('SELECT * FROM prompt_templates WHERE kind=? ORDER BY builtin DESC, updated_at DESC').all(kind) as any[]).map(map);
  return (db.prepare('SELECT * FROM prompt_templates ORDER BY builtin DESC, updated_at DESC').all() as any[]).map(map);
}
export function getPromptTemplate(db: Db, id: string): PromptTemplate | undefined { const row = db.prepare('SELECT * FROM prompt_templates WHERE id=?').get(id); return row ? map(row) : undefined; }
export function createPromptTemplate(db: Db, data: Pick<PromptTemplate,'kind'|'name'|'body'|'variables'>): PromptTemplate {
  const now = nowIso(); const rec: PromptTemplate = { id: newId('pt'), ...data, builtin: false, createdAt: now, updatedAt: now };
  db.prepare('INSERT INTO prompt_templates (id,kind,name,body,variables_json,builtin,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(rec.id, rec.kind, rec.name, rec.body, JSON.stringify(rec.variables ?? []), 0, rec.createdAt, rec.updatedAt);
  return rec;
}
export function updatePromptTemplate(db: Db, id: string, patch: Partial<Pick<PromptTemplate,'kind'|'name'|'body'|'variables'>>): PromptTemplate | undefined {
  const cur = getPromptTemplate(db, id); if (!cur) return undefined;
  const next = { ...cur, ...patch, updatedAt: nowIso() };
  db.prepare('UPDATE prompt_templates SET kind=?,name=?,body=?,variables_json=?,updated_at=? WHERE id=?')
    .run(next.kind, next.name, next.body, JSON.stringify(next.variables ?? []), next.updatedAt, id);
  return next;
}
export function deletePromptTemplate(db: Db, id: string): boolean { return db.prepare('DELETE FROM prompt_templates WHERE id=? AND builtin=0').run(id).changes > 0; }
