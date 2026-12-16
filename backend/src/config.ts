import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录（backend/src/config.ts 往上两级） */
export function resolveRepoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export interface AppConfig {
  repoRoot: string;
  dataDir: string;
  dbPath: string;
  assetsDir: string;
  exportsDir: string;
  /** 发布包输出目录（data/publish/<publish_record_id>/） */
  publishDir: string;
  tmpDir: string;
  secretsPath: string;
  canvasDistDir: string;
  host: string;
  port: number;
  ffmpegPath: string;
  ffprobePath: string;
}

export interface LoadConfigOptions {
  repoRoot?: string;
  dataDir?: string;
  port?: number;
  host?: string;
  env?: Record<string, string | undefined>;
  ffmpegPath?: string;
}

export function loadConfig(options: LoadConfigOptions = {}): AppConfig {
  const repoRoot = options.repoRoot ?? resolveRepoRoot();
  const envFile = path.join(repoRoot, '.env');
  const fileEnv = fs.existsSync(envFile) ? parseDotEnv(fs.readFileSync(envFile, 'utf8')) : {};
  const optionsEnv = options.env ?? process.env;
  const env: Record<string, string | undefined> = { ...fileEnv, ...optionsEnv };
  // 让 .env 中的变量对后续读取 process.env 的模块（如 SecretStore）也可见；已有环境变量优先
  if (!options.env) {
    for (const [k, v] of Object.entries(fileEnv)) if (process.env[k] === undefined) process.env[k] = v;
  }

  const dataDir = path.resolve(options.dataDir ?? env.LUMEN_DATA_DIR ?? path.join(repoRoot, 'data'));
  const port = options.port ?? Number(env.LUMEN_PORT ?? 8787);
  const host = options.host ?? env.LUMEN_HOST ?? '127.0.0.1';
  const ffmpegPath = options.ffmpegPath ?? env.LUMEN_FFMPEG_PATH ?? 'ffmpeg';

  return {
    repoRoot,
    dataDir,
    dbPath: path.join(dataDir, 'lumenrealm.db'),
    assetsDir: path.join(dataDir, 'assets'),
    exportsDir: path.join(dataDir, 'exports'),
    publishDir: path.join(dataDir, 'publish'),
    tmpDir: path.join(dataDir, 'tmp'),
    secretsPath: path.join(dataDir, 'secrets.json'),
    canvasDistDir: path.join(repoRoot, 'canvas', 'dist'),
    host,
    port,
    ffmpegPath,
    ffprobePath: env.LUMEN_FFPROBE_PATH ?? (ffmpegPath === 'ffmpeg' ? 'ffprobe' : ffmpegPath.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1')),
  };
}

export function ensureDataDirs(config: AppConfig): void {
  for (const dir of [config.dataDir, config.assetsDir, config.exportsDir, config.publishDir, config.tmpDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
