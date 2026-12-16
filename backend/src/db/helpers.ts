/** 把 SQLite 行（snake_case，含 *_json）转成 camelCase 的模型对象 */

function toCamel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

export function camelRow<T = Record<string, unknown>>(row: unknown): T | undefined {
  if (row === undefined || row === null) return undefined;
  const src = row as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (key.endsWith('_json')) {
      const name = toCamel(key.slice(0, -5));
      try {
        out[name] = value === null || value === undefined ? null : JSON.parse(String(value));
      } catch {
        out[name] = value;
      }
    } else {
      out[toCamel(key)] = value;
    }
  }
  return out as T;
}

export function camelRows<T = Record<string, unknown>>(rows: unknown[]): T[] {
  return rows.map((r) => camelRow<T>(r) as T);
}

export function toJson(value: unknown, fallback: unknown = {}): string {
  if (value === undefined || value === null) return JSON.stringify(fallback);
  return JSON.stringify(value);
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** 把 in (?, ?, ?) 需要的占位符拼出来 */
export function placeholders(count: number): string {
  return new Array(count).fill('?').join(', ');
}

export type SqlValue = string | number | bigint | null | Uint8Array;

/** 把 JS 值转成 node:sqlite 可绑定的值 */
export function toSqlValue(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' || value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

/** 按列名更新一行（表名/列名/idColumn 由调用方内部提供，不接受用户输入） */
export function updateColumns(
  db: import('node:sqlite').DatabaseSync,
  table: string,
  id: string,
  columns: Record<string, unknown>,
  idColumn = 'id',
): number {
  const keys = Object.keys(columns);
  if (keys.length === 0) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE ${idColumn} = ?`;
  const result = db.prepare(sql).run(...keys.map((k) => toSqlValue(columns[k])), id);
  return Number(result.changes);
}
