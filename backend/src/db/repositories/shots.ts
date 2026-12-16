import type { Db } from '../connection.ts';
import { camelRow, camelRows, toJson, toSqlValue, updateColumns } from '../helpers.ts';
import type { Character, Shot, Take } from '../models.ts';
import { newId, nowIso } from '../../ids.ts';

// ---------- 角色卡 ----------

export interface CreateCharacterInput {
  name: string;
  role?: string;
  description?: string;
  appearancePrompt?: string;
  voiceProvider?: string | null;
  voiceId?: string | null;
  voiceParams?: Record<string, unknown>;
}

export function createCharacter(db: Db, projectId: string, input: CreateCharacterInput): Character {
  const id = newId('chr');
  const now = nowIso();
  db.prepare(
    `INSERT INTO characters (id, project_id, name, role, description, appearance_prompt, voice_provider, voice_id, voice_params_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    projectId,
    input.name,
    input.role ?? '',
    input.description ?? '',
    input.appearancePrompt ?? '',
    input.voiceProvider ?? null,
    input.voiceId ?? null,
    toJson(input.voiceParams ?? {}, {}),
    now,
    now,
  );
  return getCharacter(db, id)!;
}

export function getCharacter(db: Db, id: string): Character | undefined {
  const chr = camelRow<Character>(db.prepare('SELECT * FROM characters WHERE id = ?').get(id));
  if (chr) chr.assets = listCharacterAssets(db, id);
  return chr;
}

export function listCharacters(db: Db, projectId: string): Character[] {
  const list = camelRows<Character>(db.prepare('SELECT * FROM characters WHERE project_id = ? ORDER BY created_at').all(projectId));
  for (const c of list) c.assets = listCharacterAssets(db, c.id);
  return list;
}

const CHARACTER_COLUMNS: Record<string, string> = {
  name: 'name',
  role: 'role',
  description: 'description',
  appearancePrompt: 'appearance_prompt',
  voiceProvider: 'voice_provider',
  voiceId: 'voice_id',
  voiceParams: 'voice_params_json',
};

export function updateCharacter(db: Db, id: string, patch: Partial<CreateCharacterInput>): Character | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const col = CHARACTER_COLUMNS[key];
    if (!col) continue;
    cols[col] = key === 'voiceParams' ? toJson(value) : toSqlValue(value);
  }
  if (Object.keys(cols).length) {
    cols.updated_at = nowIso();
    updateColumns(db, 'characters', id, cols);
  }
  return getCharacter(db, id);
}

export function deleteCharacter(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM characters WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function listCharacterAssets(db: Db, characterId: string): Array<{ assetId: string; role: string }> {
  return camelRows<{ assetId: string; role: string }>(
    db.prepare('SELECT asset_id, role FROM character_assets WHERE character_id = ? ORDER BY role, asset_id').all(characterId),
  );
}

export function addCharacterAsset(db: Db, characterId: string, assetId: string, role: 'reference' | 'portrait' | 'turnaround' = 'reference'): void {
  db.prepare('INSERT OR IGNORE INTO character_assets (character_id, asset_id, role) VALUES (?, ?, ?)').run(characterId, assetId, role);
}

export function removeCharacterAsset(db: Db, characterId: string, assetId: string, role?: string): void {
  if (role) db.prepare('DELETE FROM character_assets WHERE character_id = ? AND asset_id = ? AND role = ?').run(characterId, assetId, role);
  else db.prepare('DELETE FROM character_assets WHERE character_id = ? AND asset_id = ?').run(characterId, assetId);
}

// ---------- 镜头 ----------

export interface CreateShotInput {
  title?: string;
  orderIndex?: number;
  scriptText?: string;
  prompt?: string;
  negativePrompt?: string;
  dialogue?: string;
  subtitleText?: string;
  durationMs?: number;
  notes?: string;
}

export function createShot(db: Db, episodeId: string, input: CreateShotInput = {}): Shot {
  const id = newId('shot');
  const now = nowIso();
  let orderIndex = input.orderIndex;
  if (orderIndex === undefined) {
    const row = db.prepare('SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM shots WHERE episode_id = ?').get(episodeId) as { next: number };
    orderIndex = row.next;
  }
  db.prepare(
    `INSERT INTO shots (id, episode_id, title, order_index, script_text, prompt, negative_prompt, dialogue, subtitle_text, duration_ms, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    episodeId,
    input.title ?? `镜头 ${orderIndex + 1}`,
    orderIndex,
    input.scriptText ?? '',
    input.prompt ?? '',
    input.negativePrompt ?? '',
    input.dialogue ?? '',
    input.subtitleText ?? '',
    input.durationMs ?? 5000,
    input.notes ?? '',
    now,
    now,
  );
  return getShot(db, id)!;
}

export function getShot(db: Db, id: string): Shot | undefined {
  const shot = camelRow<Shot>(db.prepare('SELECT * FROM shots WHERE id = ?').get(id));
  if (!shot) return undefined;
  shot.characterIds = (db.prepare('SELECT character_id FROM shot_characters WHERE shot_id = ?').all(id) as Array<{ character_id: string }>).map((r) => r.character_id);
  const takeRows = db.prepare('SELECT role, take_id FROM shot_takes WHERE shot_id = ?').all(id) as Array<{ role: string; take_id: string }>;
  shot.takes = Object.fromEntries(takeRows.map((r) => [r.role, r.take_id]));
  return shot;
}

export function listShotsByEpisode(db: Db, episodeId: string): Shot[] {
  const shots = camelRows<Shot>(db.prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY order_index, created_at').all(episodeId));
  for (const s of shots) {
    s.characterIds = (db.prepare('SELECT character_id FROM shot_characters WHERE shot_id = ?').all(s.id) as Array<{ character_id: string }>).map((r) => r.character_id);
    const takeRows = db.prepare('SELECT role, take_id FROM shot_takes WHERE shot_id = ?').all(s.id) as Array<{ role: string; take_id: string }>;
    s.takes = Object.fromEntries(takeRows.map((r) => [r.role, r.take_id]));
  }
  return shots;
}

export function listShotsByProject(db: Db, projectId: string): Shot[] {
  const rows = db
    .prepare('SELECT s.* FROM shots s JOIN episodes e ON e.id = s.episode_id WHERE e.project_id = ? ORDER BY e.order_index, s.order_index')
    .all(projectId);
  return camelRows<Shot>(rows);
}

const SHOT_COLUMNS: Record<string, string> = {
  title: 'title',
  orderIndex: 'order_index',
  scriptText: 'script_text',
  prompt: 'prompt',
  negativePrompt: 'negative_prompt',
  dialogue: 'dialogue',
  subtitleText: 'subtitle_text',
  durationMs: 'duration_ms',
  notes: 'notes',
};

export function updateShot(db: Db, id: string, patch: Partial<CreateShotInput>): Shot | undefined {
  const cols: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && SHOT_COLUMNS[key]) cols[SHOT_COLUMNS[key]] = toSqlValue(value);
  }
  if (Object.keys(cols).length) {
    cols.updated_at = nowIso();
    updateColumns(db, 'shots', id, cols);
  }
  return getShot(db, id);
}

export function deleteShot(db: Db, id: string): boolean {
  const res = db.prepare('DELETE FROM shots WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function addShotCharacter(db: Db, shotId: string, characterId: string): void {
  db.prepare('INSERT OR IGNORE INTO shot_characters (shot_id, character_id) VALUES (?, ?)').run(shotId, characterId);
}

export function removeShotCharacter(db: Db, shotId: string, characterId: string): void {
  db.prepare('DELETE FROM shot_characters WHERE shot_id = ? AND character_id = ?').run(shotId, characterId);
}

export function setShotTake(db: Db, shotId: string, role: 'image' | 'video' | 'audio' | 'subtitle', takeId: string | null): void {
  if (takeId === null) {
    db.prepare('DELETE FROM shot_takes WHERE shot_id = ? AND role = ?').run(shotId, role);
  } else {
    db.prepare(
      `INSERT INTO shot_takes (shot_id, role, take_id, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(shot_id, role) DO UPDATE SET take_id = excluded.take_id, updated_at = excluded.updated_at`,
    ).run(shotId, role, takeId, nowIso());
  }
}

export function getShotTake(db: Db, shotId: string, role: 'image' | 'video' | 'audio' | 'subtitle'): Take | undefined {
  const row = db
    .prepare('SELECT t.* FROM shot_takes st JOIN takes t ON t.id = st.take_id WHERE st.shot_id = ? AND st.role = ?')
    .get(shotId, role);
  return camelRow<Take>(row);
}
