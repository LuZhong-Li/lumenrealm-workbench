import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import type { AppConfig } from './config.ts';
import { createContext, type AppContext, type CreateContextOptions } from './context.ts';
import { AppError } from './errors.ts';
import { ProviderError } from '../../providers/src/errors.ts';
import { registerAssetRoutes } from './routes/assets.ts';
import { registerCanvasRoutes } from './routes/canvas.ts';
import { registerDemoRoutes } from './routes/demo.ts';
import { registerOutputRoutes } from './routes/outputs.ts';
import { registerProjectRoutes } from './routes/projects.ts';
import { registerPublishRoutes } from './routes/publish.ts';
import { registerSettingsRoutes } from './routes/settings.ts';
import { registerScriptRoutes } from './routes/scripts.ts';
import { registerAnalyticsRoutes } from './routes/analytics.ts';
import { registerPromptTemplateRoutes } from './routes/prompt-templates.ts';
import { syncBuiltinPromptTemplates } from './db/repositories/prompt-templates.ts';

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
}

export async function buildApp(config: AppConfig, options: CreateContextOptions & { serveStatic?: boolean } = {}): Promise<BuiltApp> {
  const ctx = createContext(config, options);
  const app = Fastify({ logger: false, bodyLimit: 128 * 1024 * 1024 });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: '请求参数不合法', details: err.issues } });
    }
    if (err instanceof ProviderError) {
      const status = err.code === 'INVALID_REQUEST' || err.code === 'UNSUPPORTED' ? 400 : 502;
      return reply.code(status).send({ error: { code: err.code, message: err.message } });
    }
    const rawMessage = (err as Error).message ?? '';
    if (/FOREIGN KEY constraint failed/i.test(rawMessage)) {
      return reply.code(400).send({ error: { code: 'INVALID_REFERENCE', message: '引用的对象不存在或已被删除' } });
    }
    if (/UNIQUE constraint failed/i.test(rawMessage)) {
      return reply.code(409).send({ error: { code: 'CONFLICT', message: '已存在相同的记录' } });
    }
    if (/CHECK constraint failed/i.test(rawMessage)) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: '字段取值不合法' } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: 'BAD_REQUEST', message: (err as Error).message } });
    }
    console.error('[server] 未处理异常', err);
    // 不把底层错误信息（SQLite 语句、文件路径等）回显给客户端
    return reply.code(500).send({ error: { code: 'INTERNAL', message: '服务器内部错误，请查看服务端日志' } });
  });

  registerProjectRoutes(app, ctx);
  registerCanvasRoutes(app, ctx);
  registerAssetRoutes(app, ctx);
  registerOutputRoutes(app, ctx);
  registerPublishRoutes(app, ctx);
  registerScriptRoutes(app, ctx);
  registerAnalyticsRoutes(app, ctx);
  registerPromptTemplateRoutes(app, ctx);
  registerDemoRoutes(app, ctx);
  registerSettingsRoutes(app, ctx);

  const serveStatic = options.serveStatic ?? true;
  if (serveStatic && fs.existsSync(path.join(config.canvasDistDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.canvasDistDir, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
      }
      return reply.type('text/html; charset=utf-8').send(fs.createReadStream(path.join(config.canvasDistDir, 'index.html')));
    });
  } else {
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
      }
      return reply.code(503).type('text/plain; charset=utf-8').send('前端尚未构建：请先运行 pnpm build（开发模式请访问 Vite 地址 http://127.0.0.1:5173）');
    });
  }

  return { app, ctx };
}
