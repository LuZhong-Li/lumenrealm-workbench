// 开发模式：同时启动后端（tsx watch）与前端（vite dev server，/api 代理到 8787）
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const viteCli = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

const procs = [];

function start(name, args, env = {}) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0) console.error(`[dev] ${name} 退出（code ${code}）`);
  });
  procs.push(child);
  return child;
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const p of procs) {
    try {
      p.kill();
    } catch {
      /* ignore */
    }
  }
  setTimeout(() => process.exit(0), 200);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('[dev] 后端: http://127.0.0.1:8787  |  前端: http://127.0.0.1:5173');
start('backend', [tsxCli, 'watch', 'backend/src/main.ts']);
start('vite', [viteCli, '--config', 'canvas/vite.config.ts']);
