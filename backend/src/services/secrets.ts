import fs from 'node:fs';
import path from 'node:path';

/**
 * Provider 密钥存储：环境变量优先（LUMEN_<ID>_API_KEY），否则读 data/secrets.json。
 * secrets.json 位于 data 目录（已被 .gitignore 忽略），不进入数据库和导出包。
 */
export class SecretStore {
  private cache: Record<string, string> | null = null;

  constructor(
    private readonly filePath: string,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  static envVarName(providerId: string): string {
    return `LUMEN_${providerId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;
  }

  private readFile(): Record<string, string> {
    if (this.cache) return this.cache;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string' && v) out[k] = v;
      this.cache = out;
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  source(providerId: string): 'env' | 'file' | null {
    const envValue = this.env[SecretStore.envVarName(providerId)];
    if (envValue) return 'env';
    if (this.readFile()[providerId]) return 'file';
    return null;
  }

  get(providerId: string): string | undefined {
    const envValue = this.env[SecretStore.envVarName(providerId)];
    if (envValue) return envValue;
    return this.readFile()[providerId];
  }

  has(providerId: string): boolean {
    return this.get(providerId) !== undefined;
  }

  /** 传入 null 或空字符串表示清除（由文件保存的密钥才会被清除；环境变量始终优先） */
  set(providerId: string, key: string | null): void {
    const data = { ...this.readFile() };
    if (key === null || key.trim() === '') delete data[providerId];
    else data[providerId] = key.trim();
    this.cache = data;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  }
}
