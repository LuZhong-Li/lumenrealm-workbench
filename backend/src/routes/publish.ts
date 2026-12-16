import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PUBLISH_PLATFORMS, PUBLISH_PLATFORM_IDS } from '../../../adapters/src/index.ts';
import type { AppContext } from '../context.ts';
import { getAsset } from '../db/repositories/canvas.ts';
import { createPublishRecord, getExport } from '../db/repositories/outputs.ts';
import { getEpisode, getProject } from '../db/repositories/projects.ts';
import { badRequest, notFound } from '../errors.ts';
import { parseBody, parseIdParam } from './util.ts';

const publishCreateSchema = z.object({
  episodeId: z.string().nullable().optional(),
  platform: z.enum(PUBLISH_PLATFORM_IDS),
  accountAlias: z.string().max(120).optional(),
  title: z.string().max(300).optional(),
  description: z.string().max(5000).optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
  videoAssetId: z.string().nullable().optional(),
  exportId: z.string().nullable().optional(),
  coverAssetId: z.string().nullable().optional(),
  scheduledAt: z.string().trim().max(40).nullable().optional(),
});

const publishPatchSchema = z.object({
  episodeId: z.string().nullable().optional(),
  platform: z.enum(PUBLISH_PLATFORM_IDS).optional(),
  accountAlias: z.string().max(120).optional(),
  title: z.string().max(300).optional(),
  description: z.string().max(5000).optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
  videoAssetId: z.string().nullable().optional(),
  exportId: z.string().nullable().optional(),
  coverAssetId: z.string().nullable().optional(),
  scheduledAt: z.string().trim().max(40).nullable().optional(),
});

const packageSchema = z.object({
  coverAssetId: z.string().nullable().optional(),
});

const confirmSchema = z.object({
  externalUrl: z.string().max(1200).nullable().optional(),
});

const failSchema = z.object({
  errorMessage: z.string().max(600).nullable().optional(),
});

function validateScheduledAt(value: string | null | undefined): void {
  if (value && Number.isNaN(Date.parse(value))) throw badRequest('定时发布时间格式无法识别');
}

export function registerPublishRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, publish } = ctx;

  /** 平台预设（本地经验值，非平台官方实时规则） */
  app.get('/api/publish-platforms', async () => ({ platforms: PUBLISH_PLATFORMS }));

  // ---------- 发布记录 ----------
  app.get('/api/projects/:id/publish-records', async (req) => {
    const projectId = parseIdParam((req.params as any).id);
    if (!getProject(db, projectId)) throw notFound('项目');
    return { items: publish.list(projectId) };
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
    if (body.videoAssetId) {
      const asset = getAsset(db, body.videoAssetId);
      if (!asset) throw badRequest('videoAssetId 对应的素材不存在');
      if (asset.kind !== 'video') throw badRequest('videoAssetId 对应的素材不是视频');
    }
    if (body.coverAssetId) {
      const cover = getAsset(db, body.coverAssetId);
      if (!cover) throw badRequest('封面素材不存在');
      if (cover.kind !== 'image') throw badRequest('封面素材必须是图片');
    }
    validateScheduledAt(body.scheduledAt);
    const record = createPublishRecord(db, { projectId, ...body });
    reply.code(201);
    return record;
  });

  app.get('/api/publish-records/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    return publish.detail(id);
  });

  app.patch('/api/publish-records/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    publish.requireRecord(id);
    const body = parseBody(publishPatchSchema, req.body);
    validateScheduledAt(body.scheduledAt);
    return publish.update(id, body);
  });

  app.delete('/api/publish-records/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    publish.remove(id);
    return { ok: true };
  });

  // ---------- 状态流转（人工确认；不登录/不上传任何平台） ----------
  app.post('/api/publish-records/:id/package', async (req) => {
    const id = parseIdParam((req.params as any).id);
    publish.requireRecord(id);
    const body = parseBody(packageSchema, req.body);
    return publish.buildPackage(id, { coverAssetId: body.coverAssetId });
  });

  app.post('/api/publish-records/:id/await-confirm', async (req) => {
    const id = parseIdParam((req.params as any).id);
    return publish.awaitConfirm(id);
  });

  app.post('/api/publish-records/:id/confirm', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const body = parseBody(confirmSchema, req.body);
    return publish.confirm(id, { externalUrl: body.externalUrl });
  });

  app.post('/api/publish-records/:id/fail', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const body = parseBody(failSchema, req.body);
    return publish.fail(id, { errorMessage: body.errorMessage });
  });

  app.post('/api/publish-records/:id/cancel', async (req) => {
    const id = parseIdParam((req.params as any).id);
    return publish.cancel(id);
  });

  app.post('/api/publish-records/:id/reopen', async (req) => {
    const id = parseIdParam((req.params as any).id);
    return publish.reopen(id);
  });

  // ---------- 发布包单文件下载（限定在 data/publish/<recordId>/ 内） ----------
  app.get('/api/publish-records/:id/files/:name', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const rawName = (req.params as any).name;
    if (typeof rawName !== 'string') throw badRequest('文件名不合法');
    let name: string;
    try {
      name = decodeURIComponent(rawName);
    } catch {
      throw badRequest('文件名不合法');
    }
    const file = publish.filePath(id, name);
    const stat = fs.statSync(file.abs);
    const inline = /^(video|image)\//.test(file.mimeType);
    reply.header('Content-Type', file.mimeType);
    reply.header('Content-Length', stat.size);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'no-store');
    if (inline) {
      reply.header('Content-Disposition', 'inline');
    } else {
      const asciiFallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      reply.header('Content-Disposition', `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    return reply.send(fs.createReadStream(file.abs));
  });
}

/** 供其它模块（如项目删除）复用：发布包目录固定在 data/publish 下 */
export function removePublishDirsForProject(ctx: AppContext, projectId: string): void {
  ctx.publish.removeProjectPackages(projectId);
}
