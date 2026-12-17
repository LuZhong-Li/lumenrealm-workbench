export * from './types.ts';
export * from './errors.ts';
export * from './prompts/index.ts';
export { ProviderRegistry } from './registry.ts';
export { MockProvider, createMockProvider } from './mock/mock.ts';
export { SeedreamProvider } from './seedream/index.ts';
export { SeedanceProvider } from './seedance/index.ts';
export { ElevenLabsProvider } from './elevenlabs/index.ts';

import { ProviderRegistry } from './registry.ts';
import { createMockProvider } from './mock/mock.ts';
import { SeedreamProvider } from './seedream/index.ts';
import { SeedanceProvider } from './seedance/index.ts';
import { ElevenLabsProvider } from './elevenlabs/index.ts';

/** 一期内置 Provider 集合。新增厂商（Flux / Kling / Veo / 豆包 / MiniMax ...）只需实现 GenerationProvider 并在此注册。 */
export function createDefaultRegistry(): ProviderRegistry {
  return new ProviderRegistry()
    .register(createMockProvider())
    .register(new SeedreamProvider())
    .register(new SeedanceProvider())
    .register(new ElevenLabsProvider());
}
