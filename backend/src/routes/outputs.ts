import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { createComposition, createPublishRecord, deleteComposition, getComposition, getExport, insertExport, listCompositions, listExports, listPublishRecords, updateComposition } from '../db/repositories/outputs.ts';
import { getEpisode, getProject } from '../db/repositories/projects.ts';
import { badRequest, notFound } from '../errors.ts';
import { buildCompositionDataFromEpisode } from '../services/compose.ts';
import { parseBody, parseIdParam } from './util.ts';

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

export function registerOutputRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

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
    if (!data && episodeId) {
      if (!getEpisode(db, episodeId)) throw badRequest('指定的集不存在');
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
    if (!getComposition(db, id)) throw notFound('时间线');
    const body = parseBody(compositionPatchSchema, req.body);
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
    return { items: listExports(db, { projectId: q.projectId, limit: q.limit ? Number(q.limit) : undefined }) };
  });

  app.get('/api/exports/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const job = getExport(db, id);
    if (!job) throw notFound('导出任务');
    return job;
  });

  app.post('/api/exports/:id/cancel', async (req) => {
    const id = parseIdParam((req.params as any).id);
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
    const record = createPublishRecord(db, { projectId, ...body });
    reply.code(201);
    return record;
  });
}
