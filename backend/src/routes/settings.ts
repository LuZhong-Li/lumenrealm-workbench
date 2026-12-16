import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getProviderConfig, getSetting, listProviderConfigs, setSetting, upsertProviderConfig } from '../db/repositories/outputs.ts';
import { readProviderDefaults } from '../services/generation-service.ts';
import { badRequest, notFound } from '../errors.ts';
import type { GenerationKind, GenerationProvider, ModelInfo } from '../../../providers/src/types.ts';
import { SecretStore } from '../services/secrets.ts';
import { parseBody, parseIdParam } from './util.ts';

const providerModelsSchema = z
  .record(
    z.string(),
    z.array(z.object({ id: z.string().min(1).max(200), label: z.string().max(200).optional(), kind: z.enum(['image', 'video', 'tts']).optional() })),
  )
  .refine((obj) => Object.keys(obj).every((k) => k === 'image' || k === 'video' || k === 'tts'), { message: 'models 的键只能是 image / video / tts' });

const providerPatchSchema = z.object({
  enabled: z.boolean().optional(),
  baseUrl: z.string().max(500).nullable().optional(),
  models: providerModelsSchema.optional(),
});

const apiKeySchema = z.object({
  apiKey: z.string().max(500).nullable(),
});

const defaultsSchema = z.object({
  image: z.object({ providerId: z.string().min(1), modelId: z.string().min(1).optional() }).nullable().optional(),
  video: z.object({ providerId: z.string().min(1), modelId: z.string().min(1).optional() }).nullable().optional(),
  tts: z.object({ providerId: z.string().min(1), modelId: z.string().min(1).optional() }).nullable().optional(),
});

const settingsPatchSchema = z.object({
  defaults: defaultsSchema.optional(),
  ffmpegPath: z.string().max(500).optional(),
});

function effectiveModels(provider: GenerationProvider, custom: Record<string, unknown>): ModelInfo[] {
  const base = provider.listModels();
  const kinds: GenerationKind[] = ['image', 'video', 'tts'];
  const out: ModelInfo[] = [];
  const handled = new Set<GenerationKind>();
  for (const kind of kinds) {
    const override = custom?.[kind];
    if (Array.isArray(override) && override.length > 0) {
      handled.add(kind);
      for (const m of override as Array<{ id: string; label?: string }>) out.push({ id: m.id, label: m.label || m.id, kind });
    }
  }
  for (const m of base) if (!handled.has(m.kind)) out.push(m);
  return out;
}

export function registerSettingsRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, registry, secrets } = ctx;

  const publicProvider = (provider: GenerationProvider) => {
    const config = getProviderConfig(db, provider.info.id);
    return {
      id: provider.info.id,
      displayName: provider.info.displayName,
      kinds: provider.info.kinds,
      requiresApiKey: provider.info.requiresApiKey,
      docsUrl: provider.info.docsUrl ?? null,
      enabled: config ? Boolean(config.enabled) : true,
      baseUrl: config?.baseUrl ?? null,
      models: effectiveModels(provider, config?.models ?? {}),
      hasApiKey: secrets.has(provider.info.id),
      keySource: secrets.source(provider.info.id),
      envVar: SecretStore.envVarName(provider.info.id),
    };
  };

  app.get('/api/providers', async () => {
    return {
      providers: registry.list().map(publicProvider),
      defaults: readProviderDefaults(db),
    };
  });

  app.patch('/api/providers/:id', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const provider = registry.get(id);
    if (!provider) throw notFound('Provider');
    const body = parseBody(providerPatchSchema, req.body);
    const models = body.models
      ? Object.fromEntries(Object.entries(body.models).map(([kind, list]) => [kind, (list ?? []).map((m) => ({ id: m.id, label: m.label || m.id }))]))
      : undefined;
    upsertProviderConfig(db, id, {
      enabled: body.enabled,
      baseUrl: body.baseUrl === undefined ? undefined : body.baseUrl?.trim() || null,
      models,
    });
    return publicProvider(provider);
  });

  app.put('/api/providers/:id/api-key', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const provider = registry.get(id);
    if (!provider) throw notFound('Provider');
    const body = parseBody(apiKeySchema, req.body);
    secrets.set(id, body.apiKey && body.apiKey.trim() ? body.apiKey.trim() : null);
    return { hasApiKey: secrets.has(id), keySource: secrets.source(id) };
  });

  app.get('/api/providers/:id/voices', async (req) => {
    const id = parseIdParam((req.params as any).id);
    const provider = registry.get(id);
    if (!provider) throw notFound('Provider');
    if (!provider.listVoices) return { voices: [] };
    const config = getProviderConfig(db, id);
    const voices = await provider.listVoices({ apiKey: secrets.get(id), baseUrl: config?.baseUrl ?? undefined });
    return { voices };
  });

  app.get('/api/settings', async () => {
    const storedFfmpeg = getSetting<string>(db, 'ffmpegPath', '');
    return {
      defaults: readProviderDefaults(db),
      ffmpegPath: storedFfmpeg,
      resolvedFfmpegPath: storedFfmpeg || ctx.config.ffmpegPath,
      dataDir: ctx.config.dataDir,
      exportsDir: ctx.config.exportsDir,
      providerConfigs: listProviderConfigs(db).map((c) => ({ providerId: c.providerId, enabled: Boolean(c.enabled), baseUrl: c.baseUrl })),
    };
  });

  app.patch('/api/settings', async (req) => {
    const body = parseBody(settingsPatchSchema, req.body);
    if (body.defaults) {
      const current = readProviderDefaults(db);
      for (const kind of ['image', 'video', 'tts'] as const) {
        const next = body.defaults[kind];
        if (next === undefined) continue;
        if (next === null) {
          current[kind] = undefined;
        } else {
          const provider = registry.resolve(next.providerId, kind);
          const available = effectiveModels(provider, getProviderConfig(db, next.providerId)?.models ?? {}).filter((m) => m.kind === kind);
          if (next.modelId && !available.some((m) => m.id === next.modelId)) {
            throw badRequest(`模型 ${next.modelId} 不属于 Provider「${provider.info.displayName}」的 ${kind} 模型列表`);
          }
          const modelId = next.modelId || available[0]?.id;
          if (!modelId) throw badRequest(`Provider「${provider.info.displayName}」没有可用于 ${kind} 的模型`);
          current[kind] = { providerId: next.providerId, modelId };
        }
      }
      setSetting(db, 'providerDefaults', current);
    }
    if (body.ffmpegPath !== undefined) {
      setSetting(db, 'ffmpegPath', body.ffmpegPath.trim());
    }
    return { ok: true, defaults: readProviderDefaults(db), ffmpegPath: getSetting<string>(db, 'ffmpegPath', '') };
  });

  app.get('/api/health', async () => ({ ok: true, name: 'lumenrealm-workbench', time: new Date().toISOString() }));
}
