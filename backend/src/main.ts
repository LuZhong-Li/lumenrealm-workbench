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
  if (config.host !== '127.0.0.1' && config.host !== 'localhost' && config.host !== '::1') {
    console.warn(`  警告: 当前监听 ${config.host}，API 无鉴权，局域网内其他设备可访问并修改数据（含 Provider 配置与密钥设置）。`);
  }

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
