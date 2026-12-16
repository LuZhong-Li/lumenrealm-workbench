import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { deleteEdge, deleteNode, findEdge, getAsset, getGeneration, getNode, getTake, insertEdge, insertNode, listEdges, listGenerations, listNodes, listTakesByGeneration, listTakesByNode, updateNode } from '../db/repositories/canvas.ts';
import { generationCostSummary } from '../db/repositories/canvas.ts';
import { getProject } from '../db/repositories/projects.ts';
import { getCharacter, getShot, updateCharacter } from '../db/repositories/shots.ts';
import { badRequest, notFound } from '../errors.ts';
import { markDirty } from '../services/graph.ts';
import type { CanvasNodeKind } from '../db/models.ts';
import { parseBody, parseIdParam } from './util.ts';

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

  app.get('/api/projects/:id/canvas', async (req) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const nodes = listNodes(db, projectId).map((n) => ({ ...n, takes: listTakesByNode(db, n.id) }));
    const edges = listEdges(db, projectId);
    const assetIds = new Set<string>();
    for (const n of nodes) for (const t of n.takes) if (t.assetId) assetIds.add(t.assetId);
    const assets: Record<string, unknown> = {};
    for (const id of assetIds) {
      const a = getAsset(db, id);
      if (a) assets[id] = { id: a.id, kind: a.kind, mimeType: a.mimeType, width: a.width, height: a.height, durationMs: a.durationMs };
    }
    return { nodes, edges, assets };
  });

  app.post('/api/projects/:id/canvas/nodes', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(createNodeSchema, req.body);
    if (body.kind === 'character') {
      if (!body.refId || !getCharacter(db, body.refId)) throw badRequest('character 节点必须引用已存在的角色卡（refId）');
    }
    if (body.shotId && !getShot(db, body.shotId)) throw badRequest('绑定的镜头不存在');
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

    if (body.data !== undefined) {
      // data 采用合并语义：只更新传入的键
      const merged = { ...node.data, ...body.data };
      if (!isDeepStrictEqual(merged, node.data)) {
        const changed = Object.keys(body.data).filter((k) => !isDeepStrictEqual((node.data as any)[k], (body.data as any)[k]));
        updateNode(db, id, { data: merged });
        markDirty(db, id, `节点「${node.title || node.kind}」配置已修改（${changed.join('、') || '参数'}）`, { includeSelf: true });
      }
    }

    if (body.refId !== undefined && body.refId !== node.refId) {
      if (body.refId && !getCharacter(db, body.refId)) throw badRequest('引用的角色卡不存在');
      updateNode(db, id, { refId: body.refId });
      markDirty(db, id, `节点「${node.title || node.kind}」引用的角色卡已更换`, { includeSelf: true });
    }

    if (body.shotId !== undefined && body.shotId !== node.shotId) {
      if (body.shotId && !getShot(db, body.shotId)) throw badRequest('绑定的镜头不存在');
      updateNode(db, id, { shotId: body.shotId });
    }

    if (body.currentTakeId !== undefined && body.currentTakeId !== node.currentTakeId) {
      if (body.currentTakeId !== null) {
        const take = getTake(db, body.currentTakeId);
        if (!take) throw badRequest('所选 Take 不存在');
        if (take.nodeId !== id) throw badRequest('只能选用本节点生成的 Take');
      }
      updateNode(db, id, { currentTakeId: body.currentTakeId });
      markDirty(db, id, `节点「${node.title || node.kind}」切换了产物版本`, { includeSelf: false });
    }

    if (body.title !== undefined && body.title !== node.title) {
      updateNode(db, id, { title: body.title });
      if (node.kind === 'character' && node.refId) updateCharacter(db, node.refId, { name: body.title });
    }

    if (body.x !== undefined || body.y !== undefined) {
      updateNode(db, id, { positionX: body.x ?? node.positionX, positionY: body.y ?? node.positionY });
    }

    return { ...getNode(db, id)!, takes: listTakesByNode(db, id) };
  });

  app.delete('/api/canvas/nodes/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteNode(db, id)) throw notFound('画布节点');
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
    reply.code(201);
    return edge;
  });

  app.delete('/api/canvas/edges/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteEdge(db, id)) throw notFound('连线');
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
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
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
