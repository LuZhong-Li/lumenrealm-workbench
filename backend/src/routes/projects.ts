import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { deleteNode, getAsset, getNode, insertNode, updateNode } from '../db/repositories/canvas.ts';
import { camelRow } from '../db/helpers.ts';
import { createEpisode, createProject, deleteEpisode, deleteProject, getEpisode, getProject, listEpisodes, listProjects, touchProject, updateEpisode, updateProject } from '../db/repositories/projects.ts';
import { listCompositions, updateComposition } from '../db/repositories/outputs.ts';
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
import { downstreamIds, markDirty, markDirtyForProjectGeneratableNodes } from '../services/graph.ts';
import type { CanvasNodeKind, Composition } from '../db/models.ts';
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
    const body = parseBody(projectPatchSchema.extend({ settings: z.record(z.string(), z.unknown()).optional() }), req.body);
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
    const updated = updateProject(db, id, patch as any);
    // 风格/设置变更：标记受影响镜头及画布生成节点为“待更新”，不自动重跑
    if (body.settings !== undefined) {
      markDirtyForProjectGeneratableNodes(db, id, '项目风格设置已更新，请检查受影响镜头/节点');
    }
    return updated;
  });

  app.delete('/api/projects/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    // 先清理发布包目录再删项目（发布记录随项目级联删除）
    ctx.publish.removeProjectPackages(id);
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

  const shotProjectId = (shotId: string): string | undefined => {
    const row = db.prepare('SELECT e.project_id AS p FROM shots s JOIN episodes e ON e.id = s.episode_id WHERE s.id = ?').get(shotId) as { p: string } | undefined;
    return row?.p;
  };

  /** 镜头（或分集）被删除前：标脏绑定其上的生成类节点，并从时间线里移除引用这些镜头的片段 */
  const detachShots = (shotIds: string[], reason: string): void => {
    if (shotIds.length === 0) return;
    for (const shotId of shotIds) {
      const nodes = db.prepare('SELECT id, kind FROM canvas_nodes WHERE shot_id = ?').all(shotId) as Array<{ id: string; kind: CanvasNodeKind }>;
      for (const n of nodes) {
        const gen = n.kind === 'image' || n.kind === 'video' || n.kind === 'tts';
        markDirty(db, n.id, reason, { includeSelf: gen });
      }
    }
    const idSet = new Set(shotIds);
    const comps = db.prepare('SELECT * FROM compositions').all().map((row) => camelRow<Composition>(row)!);
    for (const comp of comps) {
      const clips = comp.data?.clips ?? [];
      const kept = clips.filter((c) => !c.shotId || !idSet.has(c.shotId));
      if (kept.length !== clips.length) {
        updateComposition(db, comp.id, { data: { clips: kept } });
      }
    }
  };

  app.delete('/api/episodes/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const ep = getEpisode(db, id);
    if (!ep) throw notFound('集');
    const shotIds = listShotsByEpisode(db, id).map((s) => s.id);
    detachShots(shotIds, `所属分集「${ep.title}」已删除，请确认镜头绑定与输入`);
    deleteEpisode(db, id);
    return { ok: true };
  });

  // ---------- 角色卡 ----------
  const validateVoiceProvider = (voiceProvider: string | null | undefined): void => {
    if (voiceProvider === undefined || voiceProvider === null) return;
    const provider = ctx.registry.get(voiceProvider);
    if (!provider) throw badRequest(`voiceProvider 不是已注册的 Provider：${voiceProvider}`);
    if (!provider.info.kinds.includes('tts')) throw badRequest(`Provider「${provider.info.displayName}」不支持配音（tts）`);
  };

  app.post('/api/projects/:id/characters', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(characterSchema, req.body);
    validateVoiceProvider(body.voiceProvider);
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
    validateVoiceProvider(body.voiceProvider);
    const updated = updateCharacter(db, id, body) as NonNullable<ReturnType<typeof updateCharacter>>;
    const contentChanged =
      (body.name !== undefined && body.name !== existing.name) ||
      (body.description !== undefined && body.description !== existing.description) ||
      (body.appearancePrompt !== undefined && body.appearancePrompt !== existing.appearancePrompt) ||
      (body.role !== undefined && body.role !== existing.role);
    const voiceChanged =
      (body.voiceProvider !== undefined && body.voiceProvider !== existing.voiceProvider) ||
      (body.voiceId !== undefined && body.voiceId !== existing.voiceId);
    if (contentChanged || voiceChanged) {
      const reason = voiceChanged && !contentChanged
        ? `角色卡「${updated.name}」的默认音色已修改，请重新生成下游`
        : `角色卡「${updated.name}」已修改，请重新生成下游`;
      const nodes = db.prepare("SELECT id FROM canvas_nodes WHERE ref_id = ? AND kind = 'character'").all(id) as Array<{ id: string }>;
      for (const n of nodes) {
        if (contentChanged && body.name !== undefined) updateNode(db, n.id, { title: body.name });
        // 角色节点本身不可生成：只标脏它的下游（生成类节点）
        markDirty(db, n.id, reason, { includeSelf: false });
      }
    }
    return updated;
  });

  app.delete('/api/characters/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const character = getCharacter(db, id);
    if (!character) throw notFound('角色卡');
    // 删除角色卡时移除引用它的画布节点（节点只是引用，不保存副本）；节点被删后其下游输入已变，需要标脏
    const nodes = db.prepare("SELECT id FROM canvas_nodes WHERE kind = 'character' AND ref_id = ?").all(id) as Array<{ id: string }>;
    for (const n of nodes) {
      const downstream = downstreamIds(db, n.id);
      deleteNode(db, n.id);
      const reason = `角色卡「${character.name}」已删除，请确认输入或重新生成`;
      const now = new Date().toISOString();
      for (const nid of downstream) {
        const target = getNode(db, nid);
        if (target && (target.kind === 'image' || target.kind === 'video' || target.kind === 'tts')) {
          updateNode(db, nid, { dirty: true, dirtyReason: reason, dirtyAt: now });
        }
      }
    }
    deleteCharacter(db, id);
    return { ok: true };
  });

  app.post('/api/characters/:id/assets', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    if (!getCharacter(db, id)) throw notFound('角色卡');
    const body = parseBody(z.object({ assetId: z.string().min(1), role: z.enum(['reference', 'portrait', 'turnaround']).optional() }), req.body);
    if (!getAsset(db, body.assetId)) throw badRequest('素材不存在（assetId）');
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
    const projectId = shotProjectId(id);

    // ---- 先校验全部引用，再写入，避免校验失败留下半更新 ----
    if (characterIds) {
      for (const cid of characterIds) {
        const chr = getCharacter(db, cid);
        if (!chr) throw badRequest(`出场角色不存在：${cid}`);
        if (projectId && chr.projectId !== projectId) throw badRequest(`出场角色不属于该项目：${cid}`);
      }
    }
    if (takes) {
      for (const [role, takeId] of Object.entries(takes)) {
        if (!['image', 'video', 'audio', 'subtitle'].includes(role)) throw badRequest(`未知的产物角色：${role}`);
        if (takeId) {
          const take = db.prepare('SELECT id, kind, project_id FROM takes WHERE id = ?').get(takeId) as { id: string; kind: string; project_id: string } | undefined;
          if (!take) throw badRequest('所选 Take 不存在');
          if (take.kind !== role) throw badRequest(`Take 类型不匹配：${role} 需要 ${role}，实际是 ${take.kind}`);
          if (projectId && take.project_id !== projectId) throw badRequest('所选 Take 不属于该项目');
        }
      }
    }

    const updated = updateShot(db, id, fields) as NonNullable<ReturnType<typeof updateShot>>;

    if (characterIds) {
      const current = new Set(existing.characterIds ?? []);
      const next = new Set(characterIds);
      for (const cid of next) if (!current.has(cid)) addShotCharacter(db, id, cid);
      for (const cid of current) if (!next.has(cid)) removeShotCharacter(db, id, cid);
    }
    if (takes) {
      for (const [role, takeId] of Object.entries(takes)) {
        setShotTake(db, id, role as 'image' | 'video' | 'audio' | 'subtitle', takeId);
      }
    }

    const contentChanged = SHOT_DIRTY_FIELDS.some((f) => fields[f] !== undefined && fields[f] !== (existing as any)[f]);
    if (contentChanged) {
      const nodes = db.prepare('SELECT id, kind FROM canvas_nodes WHERE shot_id = ?').all(id) as Array<{ id: string; kind: CanvasNodeKind }>;
      for (const n of nodes) {
        const gen = n.kind === 'image' || n.kind === 'video' || n.kind === 'tts';
        markDirty(db, n.id, `镜头「${updated.title}」信息已更新`, { includeSelf: gen });
      }
    }
    return getShot(db, id);
  });

  app.delete('/api/shots/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const shot = getShot(db, id);
    if (!shot) throw notFound('镜头');
    detachShots([id], `镜头「${shot.title}」已删除，请确认绑定与输入`);
    deleteShot(db, id);
    return { ok: true };
  });

  app.post('/api/shots/:id/characters', async (req, reply) => {
    const shotId = parseIdParam((req.params as any).id);
    if (!getShot(db, shotId)) throw notFound('镜头');
    const body = parseBody(z.object({ characterId: z.string().min(1) }), req.body);
    const chr = getCharacter(db, body.characterId);
    if (!chr) throw badRequest('角色卡不存在');
    if (shotProjectId(shotId) !== chr.projectId) throw badRequest('角色卡不属于该项目');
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
