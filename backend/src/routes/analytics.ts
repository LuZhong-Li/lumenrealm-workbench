import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getProject } from '../db/repositories/projects.ts';
import { aggregateAnalytics, createAnalytics, deleteAnalytics, getAnalytics, listAnalytics, updateAnalytics } from '../db/repositories/analytics.ts';
import { badRequest, notFound } from '../errors.ts';
import { parseBody, parseIdParam } from './util.ts';

const platform = z.enum(['douyin','kuaishou','bilibili','xhs','youtube','other']);
const base = {
  projectId: z.string().min(1),
  episodeId: z.string().nullable().optional(),
  publishRecordId: z.string().nullable().optional(),
  platform,
  accountAlias: z.string().max(120).optional().default(''),
  statDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  plays: z.number().int().nonnegative().optional().default(0),
  likes: z.number().int().nonnegative().optional().default(0),
  comments: z.number().int().nonnegative().optional().default(0),
  shares: z.number().int().nonnegative().optional().default(0),
  favorites: z.number().int().nonnegative().optional().default(0),
  newFans: z.number().int().nonnegative().optional().default(0),
  note: z.string().max(2000).optional().default(''),
};
const createSchema = z.object(base);
const patchSchema = z.object({
  episodeId: z.string().nullable().optional(),
  publishRecordId: z.string().nullable().optional(),
  platform: platform.optional(),
  accountAlias: z.string().max(120).optional(),
  statDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  plays: z.number().int().nonnegative().optional(),
  likes: z.number().int().nonnegative().optional(),
  comments: z.number().int().nonnegative().optional(),
  shares: z.number().int().nonnegative().optional(),
  favorites: z.number().int().nonnegative().optional(),
  newFans: z.number().int().nonnegative().optional(),
  note: z.string().max(2000).optional(),
});

export function registerAnalyticsRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get('/api/analytics', async (req) => {
    const q = req.query as any;
    return { items: listAnalytics(db, { projectId: q.projectId, platform: q.platform, accountAlias: q.accountAlias, fromDate: q.fromDate, toDate: q.toDate, limit: q.limit ? Number(q.limit) : undefined }) };
  });

  app.post('/api/analytics', async (req, reply) => {
    const body = parseBody(createSchema, req.body);
    if (!getProject(db, body.projectId)) throw badRequest('项目不存在');
    const rec = createAnalytics(db, { ...body, episodeId: body.episodeId ?? null, publishRecordId: body.publishRecordId ?? null, accountAlias: body.accountAlias ?? '', note: body.note ?? '' });
    reply.code(201);
    return rec;
  });

  app.patch('/api/analytics/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getAnalytics(db, id);
    if (!existing) throw notFound('复盘记录');
    const body = parseBody(patchSchema, req.body);
    return updateAnalytics(db, id, body) ?? existing;
  });

  app.delete('/api/analytics/:id', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    if (!deleteAnalytics(db, id)) throw notFound('复盘记录');
    reply.code(204);
    return null;
  });

  app.get('/api/analytics/aggregate', async (req) => {
    const q = req.query as any;
    return { items: aggregateAnalytics(db, { projectId: q.projectId, fromDate: q.fromDate, toDate: q.toDate }) };
  });
}
