import type { z } from 'zod';
import { AppError } from '../errors.ts';

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
    throw new AppError(400, 'VALIDATION_ERROR', `请求参数不合法：${path}${issue?.message ?? ''}`, result.error.issues);
  }
  return result.data;
}

export function parseIdParam(value: unknown, name = 'id'): string {
  if (typeof value !== 'string' || !value.trim()) throw new AppError(400, 'VALIDATION_ERROR', `缺少路径参数 ${name}`);
  return value;
}

/** 解析可选的整数查询参数（limit/offset 等）：非整数或越界返回 400，而不是把 NaN 传给 SQLite */
export function parseOptionalInt(value: unknown, name: string, opts: { min?: number; max?: number } = {}): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${name} 需为整数`);
  }
  if (opts.min !== undefined && n < opts.min) throw new AppError(400, 'VALIDATION_ERROR', `${name} 不能小于 ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw new AppError(400, 'VALIDATION_ERROR', `${name} 不能大于 ${opts.max}`);
  return n;
}
