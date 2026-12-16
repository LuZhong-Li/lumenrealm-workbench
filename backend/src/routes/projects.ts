import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { insertNode, updateNode } from '../db/repositories/canvas.ts';
import { createEpisode, createProject, deleteEpisode, deleteProject, getEpisode, getProject, listEpisodes, listProjects, touchProject, updateEpisode, updateProject } from '../db/repositories/projects.ts';
import { listCompositions } from '../db/repositories/outputs.ts';
import {
  addCharacterAsset,
  addShotCharacter,
  createCharacter,
  createShot,
  deleteCharacter,
  deleteShot,
  getCharacter,
  getShot,
  listCharacters,
  listShotsByEpisode,
  removeCharacterAsset,
  removeShotCharacter,
  setShotTake,
  updateCharacter,
  updateShot,
} from '../db/repositories/shots.ts';
import { badRequest, notFound } from '../errors.ts';
import { markDirty } from '../services/graph.ts';
import { parseBody, parseIdParam } from './util.ts';

const projectCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']).optional(),
  fps: z.number().int().min(1).max(60).optional(),
});

const projectPatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']).optional(),
  width: z.number().int().min(64).max(8192).optional(),
  height: z.number().int().min(64).max(8192).optional(),
  fps: z.number().int().min(1).max(60).optional(),
  archived: z.boolean().optional(),
});

const episodeSchema = z.object({
  title: z.string().trim().min(1).max(200),
  synopsis: z.string().max(4000).optional(),
  orderIndex: z.number().int().min(0).optional(),
});

const characterSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().max(80).optional(),
  description: z.string().max(4000).optional(),
  appearancePrompt: z.string().max(4000).optional(),
  voiceProvider: z.string().max(80).nullable().optional(),
  voiceId: z.string().max(200).nullable().optional(),
});

const characterPatchSchema = characterSchema.partial();

const shotSchema = z.object({
  title: z.string().max(200).optional(),
  orderIndex: z.number().int().min(0).optional(),
  scriptText: z.string().max(8000).optional(),
  prompt: z.string().max(8000).optional(),
  negativePrompt: z.string().max(4000).optional(),
  dialogue: z.string().max(8000).optional(),
  subtitleText: z.string().max(8000).optional(),
  durationMs: z.number().int().min(200).max(600_000).optional(),
  notes: z.string().max(4000).optional(),
});

const shotPatchSchema = shotSchema.partial().extend({
  characterIds: z.array(z.string()).optional(),
  takes: z.record(z.string(), z.string().nullable()).optional(),
});

const SHOT_DIRTY_FIELDS = ['prompt', 'negativePrompt', 'dialogue', 'subtitleText', 'durationMs', 'scriptText'] as const;

export function registerProjectRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  // ---------- 项目 ----------
  app.get('/api/projects', async (req) => {
    const includeArchived = (req.query as { includeArchived?: string }).includeArchived === '1';
    return { items: listProjects(db, { includeArchived }) };
  });

  app.post('/api/projects', async (req, reply) => {
    const body = parseBody(projectCreateSchema, req.body);
    const project = createProject(db, body);
    reply.code(201);
    return project;
  });

  app.get('/api/projects/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const project = getProject(db, id);
    if (!project) throw notFound('项目');
    const episodes = listEpisodes(db, id).map((ep) => ({ ...ep, shots: listShotsByEpisode(db, ep.id) }));
    return {
      project,
      episodes,
      characters: listCharacters(db, id),
      compositions: listCompositions(db, id),
    };
  });

  app.patch('/api/projects/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const body = parseBody(projectPatchSchema, req.body);
    const existing = getProject(db, id);
    if (!existing) throw notFound('项目');
    const patch: Record<string, unknown> = { ...body };
    delete patch.archived;
    // 仅改画幅比例且未显式给宽高时，同步成片尺寸
    if (body.aspectRatio && body.aspectRatio !== existing.aspectRatio && body.width === undefined && body.height === undefined) {
      const dims: Record<string, [number, number]> = {
        '16:9': [1920, 1080],
        '9:16': [1080, 1920],
        '1:1': [1080, 1080],
        '4:3': [1440, 1080],
        '3:4': [1080, 1440],
        '21:9': [2520, 1080],
      };
      const [w, h] = dims[body.aspectRatio] ?? [1920, 1080];
      patch.width = w;
      patch.height = h;
    }
    if (body.archived !== undefined) patch.archivedAt = body.archived ? new Date().toISOString() : null;
    return updateProject(db, id, patch as any);
  });

  app.delete('/api/projects/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteProject(db, id)) throw notFound('项目');
    return { ok: true };
  });

  // ---------- 集 ----------
  app.post('/api/projects/:id/episodes', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(episodeSchema, req.body);
    reply.code(201);
    return createEpisode(db, projectId, body);
  });

  app.patch('/api/episodes/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!getEpisode(db, id)) throw notFound('集');
    const body = parseBody(episodeSchema.partial(), req.body);
    return updateEpisode(db, id, body);
  });

  app.delete('/api/episodes/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteEpisode(db, id)) throw notFound('集');
    return { ok: true };
  });

  // ---------- 角色卡 ----------
  app.post('/api/projects/:id/characters', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(characterSchema, req.body);
    const character = createCharacter(db, projectId, body);
    // 角色卡与画布节点一对：节点只引用角色卡 ID，不复制数据
    const existingNodes = (db.prepare("SELECT COUNT(*) AS c FROM canvas_nodes WHERE project_id = ? AND kind = 'character'").get(projectId) as { c: number }).c;
    const node = insertNode(db, {
      projectId,
      kind: 'character',
      title: character.name,
      positionX: 80 + (existingNodes % 4) * 280,
      positionY: 80 + Math.floor(existingNodes / 4) * 220,
      refId: character.id,
      data: {},
    });
    touchProject(db, projectId);
    reply.code(201);
    return { character, node };
  });

  app.patch('/api/characters/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getCharacter(db, id);
    if (!existing) throw notFound('角色卡');
    const body = parseBody(characterPatchSchema, req.body);
    const updated = updateCharacter(db, id, body) as NonNullable<ReturnType<typeof updateCharacter>>;
    const contentChanged =
      (body.name !== undefined && body.name !== existing.name) ||
      (body.description !== undefined && body.description !== existing.description) ||
      (body.appearancePrompt !== undefined && body.appearancePrompt !== existing.appearancePrompt) ||
      (body.role !== undefined && body.role !== existing.role);
    if (contentChanged) {
      const nodes = db.prepare("SELECT id FROM canvas_nodes WHERE ref_id = ? AND kind = 'character'").all(id) as Array<{ id: string }>;
      for (const n of nodes) {
        if (body.name !== undefined) updateNode(db, n.id, { title: body.name });
        markDirty(db, n.id, `角色卡「${updated.name}」已修改，请重新生成下游`, { includeSelf: true });
      }
    }
    return updated;
  });

  app.delete('/api/characters/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    // 删除角色卡时移除引用了它的画布节点（节点只是引用，不保存副本）
    db.prepare("DELETE FROM canvas_nodes WHERE kind = 'character' AND ref_id = ?").run(id);
    if (!deleteCharacter(db, id)) throw notFound('角色卡');
    return { ok: true };
  });

  app.post('/api/characters/:id/assets', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    if (!getCharacter(db, id)) throw notFound('角色卡');
    const body = parseBody(z.object({ assetId: z.string().min(1), role: z.enum(['reference', 'portrait', 'turnaround']).optional() }), req.body);
    addCharacterAsset(db, id, body.assetId, body.role ?? 'reference');
    reply.code(201);
    return getCharacter(db, id);
  });

  app.delete('/api/characters/:id/assets/:assetId', async (req) => {
    const { id, assetId } = req.params as { id: string; assetId: string };
    const role = (req.query as { role?: string }).role;
    removeCharacterAsset(db, id, assetId, role);
    return { ok: true };
  });

  // ---------- 镜头 ----------
  app.post('/api/episodes/:id/shots', async (req, reply) => {
    const episodeId = parseIdParam((req.params as any).id);
    const ep = getEpisode(db, episodeId);
    if (!ep) throw notFound('集');
    const body = parseBody(shotSchema, req.body);
    reply.code(201);
    return createShot(db, episodeId, body);
  });

  app.get('/api/shots/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const shot = getShot(db, id);
    if (!shot) throw notFound('镜头');
    return shot;
  });

  app.patch('/api/shots/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getShot(db, id);
    if (!existing) throw notFound('镜头');
    const body = parseBody(shotPatchSchema, req.body);
    const { characterIds, takes, ...fields } = body;
    const updated = updateShot(db, id, fields) as NonNullable<ReturnType<typeof updateShot>>;

    if (characterIds) {
      const current = new Set(existing.characterIds ?? []);
      const next = new Set(characterIds);
      for (const cid of next) if (!current.has(cid)) addShotCharacter(db, id, cid);
      for (const cid of current) if (!next.has(cid)) removeShotCharacter(db, id, cid);
    }
    if (takes) {
      for (const [role, takeId] of Object.entries(takes)) {
        if (!['image', 'video', 'audio', 'subtitle'].includes(role)) throw badRequest(`未知的产物角色：${role}`);
        if (takeId) {
          const take = db.prepare('SELECT id, kind FROM takes WHERE id = ?').get(takeId) as { id: string; kind: string } | undefined;
          if (!take) throw badRequest('所选 Take 不存在');
          const expected = role === 'audio' ? 'audio' : role;
          if (take.kind !== expected) throw badRequest(`Take 类型不匹配：${role} 需要 ${expected}，实际是 ${take.kind}`);
        }
        setShotTake(db, id, role as 'image' | 'video' | 'audio' | 'subtitle', takeId);
      }
    }

    const contentChanged = SHOT_DIRTY_FIELDS.some((f) => fields[f] !== undefined && fields[f] !== (existing as any)[f]);
    if (contentChanged) {
      const nodes = db.prepare('SELECT id FROM canvas_nodes WHERE shot_id = ?').all(id) as Array<{ id: string }>;
      for (const n of nodes) markDirty(db, n.id, `镜头「${updated.title}」信息已更新`, { includeSelf: true });
    }
    return getShot(db, id);
  });

  app.delete('/api/shots/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteShot(db, id)) throw notFound('镜头');
    return { ok: true };
  });

  app.post('/api/shots/:id/characters', async (req, reply) => {
    const shotId = parseIdParam((req.params as any).id);
    if (!getShot(db, shotId)) throw notFound('镜头');
    const body = parseBody(z.object({ characterId: z.string().min(1) }), req.body);
    if (!getCharacter(db, body.characterId)) throw notFound('角色卡');
    addShotCharacter(db, shotId, body.characterId);
    reply.code(201);
    return getShot(db, shotId);
  });

  app.delete('/api/shots/:id/characters/:characterId', async (req) => {
    const { id, characterId } = req.params as { id: string; characterId: string };
    removeShotCharacter(db, id, characterId);
    return { ok: true };
  });
}
