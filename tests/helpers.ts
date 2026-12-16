import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, type BuiltApp } from '../backend/src/app.ts';
import { loadConfig, type AppConfig } from '../backend/src/config.ts';

export interface TestEnv extends BuiltApp {
  config: AppConfig;
  cleanup: () => Promise<void>;
}

/** 每个测试套件独立的临时数据目录，避免污染真实 data/ */
export async function createTestEnv(name: string): Promise<TestEnv> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `lumen-test-${name}-`));
  const config = loadConfig({ dataDir, host: '127.0.0.1', port: 0 });
  const built = await buildApp(config, { serveStatic: false });
  return {
    ...built,
    config,
    cleanup: async () => {
      try {
        await built.ctx.queue.whenIdle();
      } catch {
        /* ignore */
      }
      await built.app.close();
      try {
        built.ctx.db.close();
      } catch {
        /* already closed */
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export async function api<T = any>(
  app: BuiltApp['app'],
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: T; headers: Record<string, string | string[] | number | undefined> }> {
  const res = await app.inject({ method, url, payload: payload as any });
  let body: any = null;
  try {
    body = res.body ? res.json() : null;
  } catch {
    body = res.body;
  }
  return { status: res.statusCode, body, headers: res.headers };
}
