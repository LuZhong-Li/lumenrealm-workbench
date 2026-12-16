import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getAsset } from '../db/repositories/canvas.ts';
import { createComposition, createPublishRecord, deleteComposition, getComposition, getExport, insertExport, listCompositions, listExports, listPublishRecords, updateComposition } from '../db/repositories/outputs.ts';
import { getEpisode, getProject } from '../db/repositories/projects.ts';
import { badRequest, notFound } from '../errors.ts';
import { buildCompositionDataFromEpisode } from '../services/compose.ts';
import { parseBody, parseIdParam, parseOptionalInt } from './util.ts';

const clipSchema = z.object({
  id: z.string().min(1),
  shotId: z.string().nullable().optional(),
  title: z.string().max(200).optional(),
  videoTakeId: z.string().nullable().optional(),
  imageTakeId: z.string().nullable().optional(),
  audioTakeId: z.string().nullable().optional(),
  subtitleTakeId: z.string().nullable().optional(),
  subtitle: z.string().max(1000).optional(),
  durationMs: z.number().int().min(100).max(600_000).optional(),
  transition: z.enum(['cut', 'fade']).optional(),
});

const compositionCreateSchema = z.object({
  name: z.string().max(120).optional(),
  episodeId: z.string().nullable().optional(),
  fromEpisode: z.boolean().optional(),
  data: z.object({ clips: z.array(clipSchema) }).optional(),
});

const compositionPatchSchema = z.object({
  name: z.string().max(120).optional(),
  data: z.object({ clips: z.array(clipSchema) }).optional(),
});

const exportCreateSchema = z.object({
  compositionId: z.string().min(1).optional(),
  target: z.enum(['mp4', 'jianying_draft']),
  burnSubtitles: z.boolean().optional(),
});

const publishCreateSchema = z.object({
  episodeId: z.string().nullable().optional(),
  platform: z.string().min(1).max(60),
  accountAlias: z.string().max(120).optional(),
  title: z.string().max(300).optional(),
  description: z.string().max(5000).optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
  videoAssetId: z.string().nullable().optional(),
  exportId: z.string().nullable().optional(),
});

const TAKE_ROLE_KIND: Record<string, string> = {
  videoTakeId: 'video',
  imageTakeId: 'image',
  audioTakeId: 'audio',
  subtitleTakeId: 'subtitle',
};

export function registerOutputRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  /** 校验时间线片段：id 不重复、引用的镜头/显式 Take 存在、类型匹配且属于同一项目 */
  const validateClips = (clips: Array<Record<string, any>>, projectId: string): void => {
    const seen = new Set<string>();
    clips.forEach((clip, index) => {
      const label = `片段 ${index + 1}`;
      if (seen.has(clip.id)) throw badRequest(`${label} 的 id 重复：${clip.id}`);
      seen.add(clip.id);
      if (clip.shotId) {
        const row = db.prepare('SELECT e.project_id AS p FROM shots s JOIN episodes e ON e.id = s.episode_id WHERE s.id = ?').get(clip.shotId) as { p: string } | undefined;
        if (!row) throw badRequest(`${label} 引用的镜头不存在：${clip.shotId}`);
        if (row.p !== projectId) throw badRequest(`${label} 引用的镜头不属于该项目`);
      }
      for (const [field, kind] of Object.entries(TAKE_ROLE_KIND)) {
        const takeId = clip[field];
        if (!takeId) continue;
        const take = db.prepare('SELECT id, kind, project_id FROM takes WHERE id = ?').get(takeId) as { id: string; kind: string; project_id: string } | undefined;
        if (!take) throw badRequest(`${label} 指定的 ${field} 不存在：${takeId}`);
        if (take.project_id !== projectId) throw badRequest(`${label} 指定的 ${field} 不属于该项目`);
        if (take.kind !== kind) throw badRequest(`${label} 指定的 ${field} 类型不匹配：需要 ${kind}，实际是 ${take.kind}`);
      }
    });
  };

  // ---------- 时间线 ----------
  app.get('/api/projects/:id/compositions', async (req) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    return { items: listCompositions(db, projectId) };
  });

  app.post('/api/projects/:id/compositions', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(compositionCreateSchema, req.body);
    let data = body.data;
    let episodeId = body.episodeId ?? null;
    if (episodeId) {
      const ep = getEpisode(db, episodeId);
      if (!ep) throw badRequest('指定的集不存在');
      if (ep.projectId !== projectId) throw badRequest('指定的集不属于该项目');
    }
    if (!data && episodeId) {
      data = buildCompositionDataFromEpisode(db, episodeId);
    }
    if (!data && body.fromEpisode !== false) {
      // 未指定分集时：若项目有分集，取第一集的分镜组装时间线
      const first = db.prepare('SELECT id FROM episodes WHERE project_id = ? ORDER BY order_index, created_at LIMIT 1').get(projectId) as { id: string } | undefined;
      if (first) {
        episodeId = first.id;
        data = buildCompositionDataFromEpisode(db, first.id);
      }
    }
    if (data) validateClips(data.clips, projectId);
    const comp = createComposition(db, projectId, { name: body.name, episodeId, data: data ?? { clips: [] } });
    reply.code(201);
    return comp;
  });

  app.get('/api/compositions/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const comp = getComposition(db, id);
    if (!comp) throw notFound('时间线');
    return comp;
  });

  app.patch('/api/compositions/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const comp = getComposition(db, id);
    if (!comp) throw notFound('时间线');
    const body = parseBody(compositionPatchSchema, req.body);
    if (body.data) validateClips(body.data.clips, comp.projectId);
    return updateComposition(db, id, body as any);
  });

  app.delete('/api/compositions/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteComposition(db, id)) throw notFound('时间线');
    return { ok: true };
  });

  // ---------- 导出任务 ----------
  app.post('/api/projects/:id/exports', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(exportCreateSchema, req.body);
    let compositionId = body.compositionId ?? null;
    if (compositionId) {
      const comp = getComposition(db, compositionId);
      if (!comp || comp.projectId !== projectId) throw badRequest('时间线不存在或不属于该项目');
    } else {
      const first = listCompositions(db, projectId)[0];
      if (!first) throw badRequest('项目里还没有时间线，请先创建时间线');
      compositionId = first.id;
    }
    const job = insertExport(db, {
      projectId,
      compositionId,
      target: body.target,
      params: { burnSubtitles: body.burnSubtitles ?? true },
    });
    ctx.queue.enqueueExport(job.id);
    reply.code(201);
    return job;
  });

  app.get('/api/exports', async (req) => {
    const q = req.query as { projectId?: string; limit?: string };
    return { items: listExports(db, { projectId: q.projectId, limit: parseOptionalInt(q.limit, 'limit', { min: 1, max: 200 }) }) };
  });

  app.get('/api/exports/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const job = getExport(db, id);
    if (!job) throw notFound('导出任务');
    return job;
  });

  app.post('/api/exports/:id/cancel', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!getExport(db, id)) throw notFound('导出任务');
    if (!ctx.queue.cancelExport(id)) throw badRequest('该导出任务不在排队或执行中，无法取消');
    return { ok: true, exportJob: getExport(db, id) };
  });

  // ---------- 发布记录（一期仅数据结构与基础接口，发布流程在二期） ----------
  app.get('/api/projects/:id/publish-records', async (req) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    return { items: listPublishRecords(db, projectId) };
  });

  app.post('/api/projects/:id/publish-records', async (req, reply) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(publishCreateSchema, req.body);
    if (body.episodeId) {
      const ep = getEpisode(db, body.episodeId);
      if (!ep || ep.projectId !== projectId) throw badRequest('指定的集不存在或不属于该项目');
    }
    if (body.exportId) {
      const job = getExport(db, body.exportId);
      if (!job || job.projectId !== projectId) throw badRequest('导出任务不存在或不属于该项目');
    }
    if (body.videoAssetId && !getAsset(db, body.videoAssetId)) throw badRequest('videoAssetId 对应的素材不存在');
    const record = createPublishRecord(db, { projectId, ...body });
    reply.code(201);
    return record;
  });
}
