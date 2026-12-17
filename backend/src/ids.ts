import { randomBytes } from 'node:crypto';

export type IdPrefix =
  | 'prj'
  | 'ep'
  | 'chr'
  | 'shot'
  | 'asset'
  | 'node'
  | 'edge'
  | 'gen'
  | 'take'
  | 'cmp'
  | 'exp'
  | 'pub'
  | 'scr'
  | 'scv'
  | 'ana'
  | 'pt';

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
