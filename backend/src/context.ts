import { ensureDataDirs, type AppConfig } from './config.ts';
import { migrate, openDatabase, type Db } from './db/connection.ts';
import { AssetStore } from './services/asset-store.ts';
import { ExportService } from './services/export-service.ts';
import { GenerationService } from './services/generation-service.ts';
import { PublishService } from './services/publish-service.ts';
import { TaskQueue } from './services/queue.ts';
import { SecretStore } from './services/secrets.ts';
import { createDefaultRegistry, type ProviderRegistry } from '../../providers/src/index.ts';

export interface AppContext {
  config: AppConfig;
  db: Db;
  secrets: SecretStore;
  registry: ProviderRegistry;
  assets: AssetStore;
  queue: TaskQueue;
  generations: GenerationService;
  exportService: ExportService;
  publish: PublishService;
}

export interface CreateContextOptions {
  /** 是否在创建后立刻启动队列（恢复中断任务并处理遗留 queued） */
  startQueue?: boolean;
  registry?: ProviderRegistry;
}

export function createContext(config: AppConfig, options: CreateContextOptions = {}): AppContext {
  ensureDataDirs(config);
  const db = openDatabase(config.dbPath);
  migrate(db);

  const registry = options.registry ?? createDefaultRegistry();
  const secrets = new SecretStore(config.secretsPath);
  const assets = new AssetStore(db, config);
  const exportService = new ExportService(db, config, assets);
  const queue = new TaskQueue({
    db,
    config,
    secrets,
    registry,
    assets,
    exportRunner: (exportId, signal) => exportService.runExportJob(exportId, signal),
  });
  const generations = new GenerationService(db, registry, queue);
  const publish = new PublishService(db, config, assets);

  if (options.startQueue !== false) queue.start();

  return { config, db, secrets, registry, assets, queue, generations, exportService, publish };
}

export function closeContext(ctx: AppContext): void {
  ctx.db.close();
}
