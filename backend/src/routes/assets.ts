import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getAsset, listAssets } from '../db/repositories/canvas.ts';
import { setAssetTags } from '../db/repositories/canvas.ts';
import { badRequest, notFound } from '../errors.ts';
import { isInlineSafeMime, resolveUploadMime } from '../services/asset-store.ts';
import { parseBody, parseIdParam, parseOptionalInt } from './util.ts';

const uploadSchema = z.object({
  filename: z.string().trim().min(1).max(300),
  mimeType: z.string().max(120).optional(),
  dataBase64: z.string().min(1),
  tags: z.array(z.string().max(40)).max(30).optional(),
});

const tagsSchema = z.object({
  tags: z.array(z.string().max(40)).max(50),
});

export function registerAssetRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, assets: assetStore } = ctx;

  app.get('/api/assets', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    return listAssets(db, {
      kind: q.kind,
      q: q.q,
      tag: q.tag,
      source: q.source,
      limit: parseOptionalInt(q.limit, 'limit', { min: 1, max: 500 }),
      offset: parseOptionalInt(q.offset, 'offset', { min: 0 }),
    });
  });

  app.post('/api/assets/upload', async (req, reply) => {
    const body = parseBody(uploadSchema, req.body);
    const base64 = body.dataBase64.includes(',') && body.dataBase64.startsWith('data:') ? body.dataBase64.slice(body.dataBase64.indexOf(',') + 1) : body.dataBase64;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    } catch {
      throw badRequest('dataBase64 不是合法的 base64 内容');
    }
    if (bytes.byteLength === 0) throw badRequest('上传文件为空');
    // 不直接信任客户端声明的 mimeType：优先按扩展名推断，拒绝 HTML/JS 等可执行类型
    const mimeType = resolveUploadMime(body.filename, body.mimeType);
    const { asset, deduped } = assetStore.putBytes(bytes, {
      mimeType,
      originalName: body.filename,
      source: 'upload',
      tags: body.tags,
    });
    reply.code(deduped ? 200 : 201);
    return { asset, deduped };
  });

  app.get('/api/assets/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const asset = getAsset(db, id);
    if (!asset) throw notFound('素材');
    return asset;
  });

  // 文件流（支持 Range，供 <video>/<audio> 拖动进度条）
  app.get('/api/assets/:id/file', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const asset = getAsset(db, id);
    if (!asset) throw notFound('素材');
    const abs = assetStore.absolutePath(asset);
    if (!fs.existsSync(abs)) throw notFound('素材文件');
    const stat = fs.statSync(abs);
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.type(asset.mimeType);
    if (!isInlineSafeMime(asset.mimeType)) {
      // 非图片/音视频/字幕类型（如 SVG、未知二进制）一律按附件下载并加沙箱 CSP，避免同源脚本执行
      reply.header('Content-Disposition', `attachment; filename="${asset.id}.${asset.ext}"`);
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    } else {
      reply.header('Content-Disposition', 'inline');
    }

    // 多段 Range 按规范忽略 Range，返回完整内容
    const range = req.headers.range && !req.headers.range.includes(',') ? req.headers.range : undefined;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        reply.code(416).header('Content-Range', `bytes */${stat.size}`);
        return reply.send();
      }
      let start = match[1] === '' ? Math.max(0, stat.size - Number(match[2] || 0)) : Number(match[1]);
      let end = match[1] !== '' && match[2] !== '' ? Number(match[2]) : stat.size - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
        reply.code(416).header('Content-Range', `bytes */${stat.size}`);
        return reply.send();
      }
      start = Math.max(0, start);
      end = Math.min(end, stat.size - 1);
      reply.code(206);
      reply.header('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      reply.header('Content-Length', end - start + 1);
      return reply.send(fs.createReadStream(abs, { start, end }));
    }
    reply.header('Content-Length', stat.size);
    return reply.send(fs.createReadStream(abs));
  });

  app.patch('/api/assets/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!getAsset(db, id)) throw notFound('素材');
    const body = parseBody(tagsSchema, req.body);
    setAssetTags(db, id, body.tags);
    return getAsset(db, id);
  });

  app.delete('/api/assets/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    if (!assetStore.remove(id)) throw notFound('素材');
    return { ok: true };
  });
}
