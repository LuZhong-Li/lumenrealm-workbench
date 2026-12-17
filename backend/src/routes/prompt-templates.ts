import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { createPromptTemplate, deletePromptTemplate, getPromptTemplate, listPromptTemplates, updatePromptTemplate } from '../db/repositories/prompt-templates.ts';
import { badRequest, notFound } from '../errors.ts';
import { parseBody, parseIdParam } from './util.ts';

const kind = z.enum(['script_breakdown','storyboard','review','custom']);
const variable = z.object({ name: z.string().min(1), label: z.string().min(1), required: z.boolean(), example: z.string().optional() });
const createSchema = z.object({ kind, name: z.string().trim().min(1).max(200), body: z.string().max(200000), variables: z.array(variable).default([]) });
const patchSchema = z.object({ kind: kind.optional(), name: z.string().trim().min(1).max(200).optional(), body: z.string().max(200000).optional(), variables: z.array(variable).optional() });

export function registerPromptTemplateRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;
  app.get('/api/prompt-templates', async (req) => {
    const q = req.query as any;
    return { items: listPromptTemplates(db, q.kind) };
  });
  app.post('/api/prompt-templates', async (req, reply) => {
    const body = parseBody(createSchema, req.body);
    const rec = createPromptTemplate(db, body);
    reply.code(201);
    return rec;
  });
  app.patch('/api/prompt-templates/:id', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getPromptTemplate(db, id);
    if (!existing) throw notFound('提示词模板');
    if (existing.builtin) { reply.code(403); throw badRequest('内置模板不可修改'); }
    const body = parseBody(patchSchema, req.body);
    return updatePromptTemplate(db, id, body) ?? existing;
  });
  app.delete('/api/prompt-templates/:id', async (req, reply) => {
    const id = parseIdParam((req.params as any).id);
    const existing = getPromptTemplate(db, id);
    if (!existing) throw notFound('提示词模板');
    if (existing.builtin) { reply.code(403); throw badRequest('内置模板不可删除'); }
    deletePromptTemplate(db, id);
    reply.code(204);
    return null;
  });
}
