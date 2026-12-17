import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getProject } from '../db/repositories/projects.ts';
import { appendScriptVersion, createScript, deleteScript, getScript, listScriptVersions, listScripts, updateScript } from '../db/repositories/scripts.ts';
import { breakdownScript } from '../services/script-service.ts';
import { markDirtyForProjectGeneratableNodes } from '../services/graph.ts';
import { badRequest, notFound } from '../errors.ts';
import { parseBody, parseIdParam } from './util.ts';

const createSchema = z.object({ title: z.string().trim().min(1).max(200), episodeId: z.string().nullable().optional(), content: z.string().max(200000).optional() });
const patchSchema = z.object({ title: z.string().trim().min(1).max(200).optional(), episodeId: z.string().nullable().optional() });
const versionSchema = z.object({ content: z.string().max(200000), note: z.string().max(500).optional() });
const breakdownSchema = z.object({ version: z.number().int().positive().optional(), providerId: z.string().max(80).optional(), modelId: z.string().max(120).optional(), autoImport: z.boolean().optional() });

export function registerScriptRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get('/api/projects/:projectId/scripts', async (req) => {
    const projectId = (req.params as any).projectId as string;
    if (!getProject(db, projectId)) throw notFound('项目');
    return { items: listScripts(db, projectId) };
  });

  app.post('/api/projects/:projectId/scripts', async (req, reply) => {
    const projectId = (req.params as any).projectId as string;
    if (!getProject(db, projectId)) throw notFound('项目');
    const body = parseBody(createSchema, req.body);
    const script = createScript(db, projectId, body);
    reply.code(201);
    return script;
  });

  app.get('/api/scripts/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const script = getScript(db, id);
    if (!script) throw notFound('剧本');
    return { ...script, versions: listScriptVersions(db, id) };
  });

  app.patch('/api/scripts/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getScript(db, id);
    if (!existing) throw notFound('剧本');
    const body = parseBody(patchSchema, req.body);
    return updateScript(db, id, body) ?? existing;
  });

  app.delete('/api/scripts/:id', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getScript(db, id);
    if (!existing) throw notFound('剧本');
    deleteScript(db, id);
    markDirtyForProjectGeneratableNodes(db, existing.projectId, `剧本「${existing.title}」已删除，请检查受影响镜头/节点`);
    reply.code(204);
    return null;
  });

  app.post('/api/scripts/:id/versions', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getScript(db, id);
    if (!existing) throw notFound('剧本');
    const body = parseBody(versionSchema, req.body);
    const ver = appendScriptVersion(db, id, body);
    if (!ver) throw notFound('剧本');
    markDirtyForProjectGeneratableNodes(db, existing.projectId, `剧本「${existing.title}」已更新，请检查受影响镜头/节点`);
    reply.code(201);
    return ver;
  });

  app.post('/api/scripts/:id/breakdown', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const script = getScript(db, id);
    if (!script) throw notFound('剧本');
    const project = getProject(db, script.projectId);
    if (!project) throw notFound('项目');
    const body = parseBody(breakdownSchema, req.body ?? {});
    return breakdownScript(db, project, { scriptId: id, ...body });
  });
}
