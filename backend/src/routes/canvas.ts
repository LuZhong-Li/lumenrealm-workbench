import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { deleteEdge, deleteNode, findEdge, getAsset, getEdge, getGeneration, getNode, getTake, insertEdge, insertNode, listEdges, listGenerations, listNodes, listTakesByGeneration, listTakesByNode, updateNode } from '../db/repositories/canvas.ts';
import { generationCostSummary } from '../db/repositories/canvas.ts';
import { camelRows } from '../db/helpers.ts';
import { getProject } from '../db/repositories/projects.ts';
import { getCharacter, getShot, updateCharacter } from '../db/repositories/shots.ts';
import { badRequest, notFound } from '../errors.ts';
import { downstreamIds, markDirty } from '../services/graph.ts';
import type { CanvasNodeKind, Take } from '../db/models.ts';
import { parseBody, parseIdParam, parseOptionalInt } from './util.ts';

const NODE_KINDS = ['character', 'prompt', 'image', 'video', 'tts'] as const;
const NODE_TITLES: Record<CanvasNodeKind, string> = { character: '角色', prompt: '提示词', image: '生图', video: '生视频', tts: '配音' };
const DEFAULT_DATA: Record<CanvasNodeKind, Record<string, unknown>> = {
  character: {},
  prompt: { text: '' },
  image: { prompt: '', count: 1, seed: null },
  video: { prompt: '', durationSec: 5, resolution: '720p', seed: null },
  tts: { text: '', voice: '', speed: 1 },
};

const createNodeSchema = z.object({
  kind: z.enum(NODE_KINDS),
  title: z.string().max(200).optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  refId: z.string().nullable().optional(),
  shotId: z.string().nullable().optional(),
});

const patchNodeSchema = z.object({
  title: z.string().max(200).optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  refId: z.string().nullable().optional(),
  shotId: z.string().nullable().optional(),
  currentTakeId: z.string().nullable().optional(),
});

const createEdgeSchema = z.object({
  sourceNodeId: z.string().min(1),
  sourceHandle: z.string().max(40).optional(),
  targetNodeId: z.string().min(1),
  targetHandle: z.string().max(40).optional(),
});

const runSchema = z.object({
  providerId: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
});

function reachable(edges: Array<{ sourceNodeId: string; targetNodeId: string }>, from: string, to: string): boolean {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.sourceNodeId) ?? [];
    list.push(e.targetNodeId);
    adj.set(e.sourceNodeId, list);
  }
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === to) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of adj.get(cur) ?? []) stack.push(next);
  }
  return false;
}

export function registerCanvasRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  const isGeneratable = (kind: CanvasNodeKind) => kind === 'image' || kind === 'video' || kind === 'tts';
  const NODE_TAKE_KIND: Partial<Record<CanvasNodeKind, Take['kind']>> = { image: 'image', video: 'video', tts: 'audio' };
  const shotInProject = (shotId: string, projectId: string): boolean =>
    Boolean(db.prepare('SELECT 1 FROM shots s JOIN episodes e ON e.id = s.episode_id WHERE s.id = ? AND e.project_id = ?').get(shotId, projectId));

  app.get('/api/projects/:id/canvas', async (req) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const nodes = listNodes(db, projectId).map((n) => ({ ...n, takes: listTakesByNode(db, n.id) }));
    const edges = listEdges(db, projectId);
    // 镜头当前选用的 Take 可能来自已删除的节点：单独返回，保证前端与后端（合成时）看到同一份产物
    const looseTakes = camelRows<Take>(
      db
        .prepare(
          `SELECT DISTINCT t.* FROM takes t
           JOIN shot_takes st ON st.take_id = t.id
           JOIN shots s ON s.id = st.shot_id
           JOIN episodes e ON e.id = s.episode_id
           WHERE e.project_id = ?`,
        )
        .all(projectId),
    );
    const assetIds = new Set<string>();
    for (const n of nodes) for (const t of n.takes) if (t.assetId) assetIds.add(t.assetId);
    for (const t of looseTakes) if (t.assetId) assetIds.add(t.assetId);
    const assets: Record<string, unknown> = {};
    for (const id of assetIds) {
      const a = getAsset(db, id);
      if (a) assets[id] = { id: a.id, kind: a.kind, mimeType: a.mimeType, width: a.width, height: a.height, durationMs: a.durationMs };
    }
    return { nodes, edges, assets, looseTakes };
  });

  app.post('/api/projects/:id/canvas/nodes', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(createNodeSchema, req.body);
    if (body.kind === 'character') {
      const chr = body.refId ? getCharacter(db, body.refId) : undefined;
      if (!chr) throw badRequest('character 节点必须引用已存在的角色卡（refId）');
      if (chr.projectId !== projectId) throw badRequest('引用的角色卡不属于该项目');
    } else if (body.refId) {
      throw badRequest('只有 character 节点可以引用角色卡（refId）');
    }
    if (body.shotId && !shotInProject(body.shotId, projectId)) throw badRequest('绑定的镜头不存在或不属于该项目');
    const node = insertNode(db, {
      projectId,
      kind: body.kind,
      title: body.title ?? NODE_TITLES[body.kind],
      positionX: body.x ?? 120,
      positionY: body.y ?? 120,
      data: { ...DEFAULT_DATA[body.kind], ...(body.data ?? {}) },
      refId: body.refId ?? null,
      shotId: body.shotId ?? null,
    });
    reply.code(201);
    return node;
  });

  app.patch('/api/canvas/nodes/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const node = getNode(db, id);
    if (!node) throw notFound('画布节点');
    const body = parseBody(patchNodeSchema, req.body);
    // 「节点即任务」：生成类节点自身配置变化要标脏自身；prompt / character 节点不可生成，只标脏下游
    const selfDirty = isGeneratable(node.kind);

    // ---- 先完成全部校验，再写入（避免校验失败时留下半更新的节点） ----
    if (body.refId !== undefined && body.refId !== node.refId) {
      if (body.refId) {
        if (node.kind !== 'character') throw badRequest('只有 character 节点可以引用角色卡（refId）');
        const chr = getCharacter(db, body.refId);
        if (!chr) throw badRequest('引用的角色卡不存在');
        if (chr.projectId !== node.projectId) throw badRequest('引用的角色卡不属于该项目');
      }
    }
    if (body.shotId !== undefined && body.shotId !== node.shotId) {
      if (body.shotId && !shotInProject(body.shotId, node.projectId)) throw badRequest('绑定的镜头不存在或不属于该项目');
    }
    if (body.currentTakeId !== undefined && body.currentTakeId !== node.currentTakeId && body.currentTakeId !== null) {
      const take = getTake(db, body.currentTakeId);
      if (!take) throw badRequest('所选 Take 不存在');
      if (take.nodeId !== id) throw badRequest('只能选用本节点生成的 Take');
      const expected = NODE_TAKE_KIND[node.kind];
      if (expected && take.kind !== expected) throw badRequest(`节点当前产物类型不匹配：需要 ${expected}，实际是 ${take.kind}`);
    }

    // ---- 写入 ----
    if (body.data !== undefined) {
      // data 采用合并语义：只更新传入的键
      const merged = { ...node.data, ...body.data };
      if (!isDeepStrictEqual(merged, node.data)) {
        const changed = Object.keys(body.data).filter((k) => !isDeepStrictEqual((node.data as any)[k], (body.data as any)[k]));
        updateNode(db, id, { data: merged });
        markDirty(db, id, `节点「${node.title || node.kind}」配置已修改（${changed.join('、') || '参数'}）`, { includeSelf: selfDirty });
      }
    }

    if (body.refId !== undefined && body.refId !== node.refId) {
      updateNode(db, id, { refId: body.refId });
      markDirty(db, id, `节点「${node.title || node.kind}」引用的角色卡已更换`, { includeSelf: false });
    }

    if (body.shotId !== undefined && body.shotId !== node.shotId) {
      updateNode(db, id, { shotId: body.shotId });
      // 绑定镜头会改变 prompt / 台词 / 音色的回落来源
      markDirty(db, id, `节点「${node.title || node.kind}」的绑定镜头已变更`, { includeSelf: selfDirty });
    }

    if (body.currentTakeId !== undefined && body.currentTakeId !== node.currentTakeId) {
      updateNode(db, id, { currentTakeId: body.currentTakeId });
      markDirty(db, id, `节点「${node.title || node.kind}」切换了产物版本`, { includeSelf: false });
    }

    if (body.title !== undefined && body.title !== node.title) {
      updateNode(db, id, { title: body.title });
      if (node.kind === 'character' && node.refId) {
        const chr = updateCharacter(db, node.refId, { name: body.title });
        // 外观提示词为空时，角色名会参与拼装提示词，改名需要标脏下游
        if (chr && !chr.appearancePrompt.trim()) {
          markDirty(db, id, `角色卡「${chr.name}」已改名`, { includeSelf: false });
        }
      }
    }

    if (body.x !== undefined || body.y !== undefined) {
      updateNode(db, id, { positionX: body.x ?? node.positionX, positionY: body.y ?? node.positionY });
    }

    return { ...getNode(db, id)!, takes: listTakesByNode(db, id) };
  });

  app.delete('/api/canvas/nodes/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const node = getNode(db, id);
    if (!node) throw notFound('画布节点');
    // 先记下全部下游：删除后边被级联删除，下游输入已变，需要标脏
    const downstream = downstreamIds(db, id);
    deleteNode(db, id);
    const reason = `上游节点「${node.title || NODE_TITLES[node.kind]}」已删除，请确认输入或重新生成`;
    const now = new Date().toISOString();
    for (const nid of downstream) {
      const target = getNode(db, nid);
      if (target && isGeneratable(target.kind)) updateNode(db, nid, { dirty: true, dirtyReason: reason, dirtyAt: now });
    }
    return { ok: true };
  });

  app.post('/api/projects/:id/canvas/edges', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(createEdgeSchema, req.body);
    if (body.sourceNodeId === body.targetNodeId) throw badRequest('节点不能连接到自身');
    const source = getNode(db, body.sourceNodeId);
    const target = getNode(db, body.targetNodeId);
    if (!source || source.projectId !== projectId) throw badRequest('起点节点不存在');
    if (!target || target.projectId !== projectId) throw badRequest('终点节点不存在');
    const sourceHandle = body.sourceHandle ?? 'out';
    const targetHandle = body.targetHandle ?? 'in';
    const existing = findEdge(db, body.sourceNodeId, sourceHandle, body.targetNodeId, targetHandle);
    if (existing) return existing;
    if (reachable(listEdges(db, projectId), body.targetNodeId, body.sourceNodeId)) {
      throw badRequest('这条连线会形成环路，已拒绝');
    }
    const edge = insertEdge(db, { projectId, sourceNodeId: body.sourceNodeId, sourceHandle, targetNodeId: body.targetNodeId, targetHandle });
    // 新增上游输入会改变下游的提示词 / 参考素材：标脏下游及其所有下游（不自动重跑）
    markDirty(db, body.targetNodeId, `节点「${target.title || target.kind}」新增了上游输入`, { includeSelf: isGeneratable(target.kind) });
    reply.code(201);
    return edge;
  });

  app.delete('/api/canvas/edges/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const edge = getEdge(db, id);
    if (!edge) throw notFound('连线');
    deleteEdge(db, id);
    const target = getNode(db, edge.targetNodeId);
    if (target) {
      markDirty(db, target.id, `节点「${target.title || target.kind}」移除了上游输入`, { includeSelf: isGeneratable(target.kind) });
    }
    return { ok: true };
  });

  // ---------- 运行节点（创建生成任务并入队） ----------
  app.post('/api/canvas/nodes/:id/run', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const body = parseBody(runSchema, req.body);
    const generation = ctx.generations.createForNode(id, body);
    reply.code(201);
    return generation;
  });

  // ---------- 生成记录 ----------
  app.get('/api/generations', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const items = listGenerations(db, {
      projectId: q.projectId,
      status: q.status,
      kind: q.kind,
      nodeId: q.nodeId,
      limit: parseOptionalInt(q.limit, 'limit', { min: 1, max: 500 }),
      offset: parseOptionalInt(q.offset, 'offset', { min: 0 }),
    });
    return { items };
  });

  app.get('/api/generations/summary/cost', async () => generationCostSummary(db));

  app.get('/api/generations/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const generation = getGeneration(db, id);
    if (!generation) throw notFound('生成记录');
    return { generation, takes: listTakesByGeneration(db, id) };
  });

  app.post('/api/generations/:id/cancel', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!getGeneration(db, id)) throw notFound('生成记录');
    const ok = ctx.queue.cancelGeneration(id);
    if (!ok) throw badRequest('该任务不在排队或执行中，无法取消');
    return { ok: true, generation: getGeneration(db, id) };
  });

  app.post('/api/generations/:id/retry', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const generation = ctx.generations.retry(id);
    reply.code(201);
    return generation;
  });
}
