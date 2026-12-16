import { loadConfig } from './config.ts';
import { buildApp } from './app.ts';

async function main(): Promise<void> {
  const config = loadConfig();
  const { app, ctx } = await buildApp(config);
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    console.error(`后端启动失败：${(err as Error).message}`);
    process.exit(1);
  }
  console.log(`\nLumenrealm 工作台已启动`);
  console.log(`  API:    http://${config.host}:${config.port}/api/health`);
  console.log(`  界面:   http://${config.host}:${config.port}/`);
  console.log(`  数据目录: ${config.dataDir}`);

  const shutdown = () => {
    app.close().finally(() => {
      try {
        ctx.db.close();
      } catch {
        /* ignore */
      }
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
