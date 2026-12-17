import type { Db } from '../db/connection.ts';
import type { CanvasNode, Character } from '../db/models.ts';
import { getNode, updateNode } from '../db/repositories/canvas.ts';
import { getCharacter } from '../db/repositories/shots.ts';
import { nowIso } from '../ids.ts';

export function markDirtyForShot(db: Db, shotId: string, reason: string): void {
  const nodes = db.prepare('SELECT id, kind FROM canvas_nodes WHERE shot_id = ?').all(shotId) as Array<{ id: string; kind: CanvasNode['kind'] }>;
  for (const n of nodes) {
    const includeSelf = n.kind === 'image' || n.kind === 'video' || n.kind === 'tts';
    markDirty(db, n.id, reason, { includeSelf });
  }
}

export function markDirtyForEpisodeShots(db: Db, episodeId: string, reason: string): void {
  const shots = db.prepare('SELECT id FROM shots WHERE episode_id = ?').all(episodeId) as Array<{ id: string }>;
  for (const s of shots) markDirtyForShot(db, s.id, reason);
}

export function markDirtyForProjectGeneratableNodes(db: Db, projectId: string, reason: string): number {
  const nodes = db.prepare("SELECT id FROM canvas_nodes WHERE project_id = ? AND kind IN ('image','video','tts')").all(projectId) as Array<{ id: string }>;
  const now = nowIso();
  for (const n of nodes) updateNode(db, n.id, { dirty: true, dirtyReason: reason, dirtyAt: now });
  return nodes.length;
}

export interface ResolvedInputs {
  /** 上游文本来源（prompt 节点的文本 / 角色外观描述） */
  promptParts: Array<{ nodeId: string; kind: string; title: string; text: string }>;
  /** 角色卡参考图素材 */
  characterAssetIds: string[];
  /** 上游图片节点当前选用的 take 对应素材 */
  upstreamImageAssetIds: string[];
  /** 上游视频节点当前选用的 take 对应素材 */
  upstreamVideoAssetIds: string[];
  /** 贡献了文本/素材的上游节点 ID 列表（用于快照追踪） */
  sourceNodeIds: string[];
}

interface IncomingEdge {
  sourceNodeId: string;
  sourceHandle: string;
  targetHandle: string;
}

function incomingEdges(db: Db, nodeId: string): IncomingEdge[] {
  return db
    .prepare('SELECT source_node_id AS sourceNodeId, source_handle AS sourceHandle, target_handle AS targetHandle FROM canvas_edges WHERE target_node_id = ? ORDER BY created_at, id')
    .all(nodeId) as unknown as IncomingEdge[];
}

/** 从 nodeId 出发的全部下游节点（不含自身），BFS */
export function downstreamIds(db: Db, nodeId: string): string[] {
  const rows = db.prepare('SELECT source_node_id AS s, target_node_id AS t FROM canvas_edges WHERE project_id = (SELECT project_id FROM canvas_nodes WHERE id = ?)').all(nodeId) as Array<{ s: string; t: string }>;
  const adj = new Map<string, string[]>();
  for (const r of rows) {
    const list = adj.get(r.s) ?? [];
    list.push(r.t);
    adj.set(r.s, list);
  }
  const seen = new Set<string>();
  const queue = [...(adj.get(nodeId) ?? [])];
  while (queue.length) {
    const cur = queue.shift()!;
    if (seen.has(cur) || cur === nodeId) continue;
    seen.add(cur);
    for (const next of adj.get(cur) ?? []) if (!seen.has(next)) queue.push(next);
  }
  return [...seen];
}

/**
 * 标脏下游（可选包含自身）。只打标记、清空下游的当前选用状态？——不清空：
 * Take 仍保留用于展示与对比，但节点上 dirty=1 提示"上游已变，需重新生成"。
 * 绝不自动触发任何生成任务。
 */
export function markDirty(
  db: Db,
  nodeId: string,
  reason: string,
  opts: { includeSelf?: boolean } = {},
): string[] {
  const ids = downstreamIds(db, nodeId);
  if (opts.includeSelf) ids.unshift(nodeId);
  const now = nowIso();
  for (const id of ids) {
    updateNode(db, id, { dirty: true, dirtyReason: reason, dirtyAt: now });
  }
  return ids;
}

export function markClean(db: Db, nodeId: string): void {
  updateNode(db, nodeId, { dirty: false, dirtyReason: null, dirtyAt: null });
}

function characterText(character: Character | undefined): string {
  if (!character) return '';
  if (character.appearancePrompt.trim()) return character.appearancePrompt.trim();
  return [character.name, character.description].filter((s) => s && s.trim()).join('，');
}

/** 解析节点直接上游的输入快照 */
export function resolveInputs(db: Db, node: CanvasNode): ResolvedInputs {
  const result: ResolvedInputs = {
    promptParts: [],
    characterAssetIds: [],
    upstreamImageAssetIds: [],
    upstreamVideoAssetIds: [],
    sourceNodeIds: [],
  };
  const pushUnique = (arr: string[], value: string | null | undefined) => {
    if (value && !arr.includes(value)) arr.push(value);
  };

  for (const edge of incomingEdges(db, node.id)) {
    const src = getNode(db, edge.sourceNodeId);
    if (!src) continue;
    if (!result.sourceNodeIds.includes(src.id)) result.sourceNodeIds.push(src.id);

    if (src.kind === 'prompt') {
      const text = String((src.data as { text?: unknown }).text ?? '').trim();
      if (text) result.promptParts.push({ nodeId: src.id, kind: src.kind, title: src.title, text });
    } else if (src.kind === 'character') {
      const character = src.refId ? getCharacter(db, src.refId) : undefined;
      const text = characterText(character);
      if (text) result.promptParts.push({ nodeId: src.id, kind: src.kind, title: src.title || character?.name || '角色', text });
      for (const a of character?.assets ?? []) pushUnique(result.characterAssetIds, a.assetId);
    } else if (src.kind === 'image') {
      const take = src.currentTakeId
        ? (db.prepare('SELECT asset_id FROM takes WHERE id = ?').get(src.currentTakeId) as { asset_id: string | null } | undefined)
        : undefined;
      if (take?.asset_id) pushUnique(result.upstreamImageAssetIds, take.asset_id);
    } else if (src.kind === 'video') {
      const take = src.currentTakeId
        ? (db.prepare('SELECT asset_id FROM takes WHERE id = ?').get(src.currentTakeId) as { asset_id: string | null } | undefined)
        : undefined;
      if (take?.asset_id) pushUnique(result.upstreamVideoAssetIds, take.asset_id);
    }
  }
  return result;
}

/** 合并节点自身提示词与上游文本，得到最终送给模型的 prompt */
export function composePrompt(node: CanvasNode, inputs: ResolvedInputs): string {
  const own = String((node.data as { prompt?: unknown }).prompt ?? '').trim();
  const parts = inputs.promptParts.map((p) => p.text.trim()).filter(Boolean);
  return [own, ...parts].filter(Boolean).join('\n');
}
