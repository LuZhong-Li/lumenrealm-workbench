import { ProviderError } from './errors.ts';
import type { GenerationKind, GenerationProvider, ModelInfo, ProviderInfo } from './types.ts';

export class ProviderRegistry {
  private providers = new Map<string, GenerationProvider>();

  register(provider: GenerationProvider): this {
    if (this.providers.has(provider.info.id)) {
      throw new Error(`Provider already registered: ${provider.info.id}`);
    }
    this.providers.set(provider.info.id, provider);
    return this;
  }

  get(id: string): GenerationProvider | undefined {
    return this.providers.get(id);
  }

  /** 取 provider 并校验它支持某种生成类型 */
  resolve(id: string, kind: GenerationKind): GenerationProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new ProviderError('UNSUPPORTED', `未知的 Provider：${id}`);
    }
    if (!provider.info.kinds.includes(kind)) {
      throw new ProviderError('UNSUPPORTED', `Provider「${provider.info.displayName}」不支持 ${kind} 生成`);
    }
    return provider;
  }

  list(): GenerationProvider[] {
    return [...this.providers.values()];
  }

  listPublic(): Array<ProviderInfo & { models: ModelInfo[] }> {
    return this.list().map((p) => ({ ...p.info, models: p.listModels() }));
  }
}
