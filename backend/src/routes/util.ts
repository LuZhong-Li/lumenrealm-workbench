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
