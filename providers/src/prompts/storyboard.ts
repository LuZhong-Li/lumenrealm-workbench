/**
 * 二期提示词模板：分镜（Storyboard）。
 *
 * 与 script-breakdown 的区别：
 * - script-breakdown：把整段剧本切成镜头清单（粗拆）。
 * - storyboard：把单个镜头的描述扩写为完整的画面/运镜/表演指导（细写），
 *   输出喂给下游生图 / 生视频节点。
 *
 * 同样只产出文本提示词，不调用 Provider。
 */

export interface StoryboardVars {
  /** 项目画幅，如 16:9 */
  aspectRatio: string;
  /** 镜头标题 */
  shotTitle: string;
  /** 镜头剧本原文 */
  scriptText: string;
  /** 出场角色（每行 "名字 - 外观描述"） */
  characterList?: string;
  /** 上一镜头的画面提示词（用于保证连续性），可选 */
  previousShotPrompt?: string;
  /** 下一镜头的画面提示词（用于保证连续性），可选 */
  nextShotPrompt?: string;
  /** 项目整体风格提示 */
  styleHint?: string;
  /** 目标时长（毫秒），用于让模型控制节奏 */
  durationMs?: number;
}

export const STORYBOARD_TEMPLATE_ID = 'storyboard_v1';

export const STORYBOARD_SYSTEM_PROMPT = `你是一位分镜师 + 摄影指导。你接收单个镜头的剧本片段，输出一份完整的画面指导，供 AI 生图 / 生视频模型直接使用。

【输出契约 - 必须严格遵守】
只输出一个 JSON 对象，不要任何解释或 markdown 包装：
{
  "imagePrompt": string,      // 用于 AI 生图的静态画面提示词，描述首帧/关键帧
  "videoPrompt": string,      // 用于 AI 生视频的动态提示词，描述镜头运动、动作节奏、时间维度变化
  "negativePrompt": string,   // 负向提示词，排除常见瑕疵（如"模糊""畸形""多余肢体"）
  "cameraMove": string,       // 运镜方式（如"推镜""拉镜""固定""手持""跟拍"）
  "composition": string,      // 构图（如"三分法""中心对称""引导线"）
  "lighting": string,         // 光线（如"侧逆光""柔光""硬光""霓虹光"）
  "mood": string,             // 情绪氛围（如"压抑""温暖""紧张"）
  "actionBeats": string[],    // 动作节拍（按时间顺序列出镜头内的关键动作）
  "continuity": string        // 与前后镜头的连续性提示（可选，无前后镜头时为空字符串）
}

【写作要求】
- imagePrompt 和 videoPrompt 必须包含具体可视觉化的元素：主体外观、位置、动作、镜头、光线、氛围。
- 若提供了角色清单，必须在 prompt 中复用其外观关键词。
- 若提供了前后镜头的 prompt，continuity 字段说明本场如何衔接（视线方向、动作承接、色调一致等）。
- negativePrompt 至少包含：模糊、畸形、多余肢体、水印、文字。
- actionBeats 数组元素按时间顺序排列，每条描述一个具体动作。`;

export const STORYBOARD_USER_TEMPLATE = `请为下面的镜头写分镜指导。

【项目参数】
- 画幅：{{aspectRatio}}
{{#if styleHint}}- 整体风格：{{styleHint}}
{{/if}}{{#if durationMs}}- 目标时长：{{durationMs}} 毫秒
{{/if}}
【镜头标题】
{{shotTitle}}

【镜头剧本】
{{scriptText}}

【出场角色】
{{characterList}}

{{#if previousShotPrompt}}【上一镜头画面提示词】
{{previousShotPrompt}}
{{/if}}{{#if nextShotPrompt}}【下一镜头画面提示词】
{{nextShotPrompt}}
{{/if}}

【输出要求】
严格输出 JSON 对象，schema 见系统提示。`;

export function buildStoryboardPrompt(vars: StoryboardVars): { system: string; user: string } {
  const user = renderTemplateLocal(STORYBOARD_USER_TEMPLATE, {
    aspectRatio: vars.aspectRatio,
    styleHint: vars.styleHint,
    durationMs: vars.durationMs,
    shotTitle: vars.shotTitle,
    scriptText: vars.scriptText,
    characterList: vars.characterList?.trim() || '（未提供角色清单）',
    previousShotPrompt: vars.previousShotPrompt,
    nextShotPrompt: vars.nextShotPrompt,
  });
  return { system: STORYBOARD_SYSTEM_PROMPT, user };
}

// 局部模板渲染（与 script-breakdown.ts 同一套规则，避免循环依赖）
function renderTemplateLocal(template: string, vars: Record<string, unknown>): string {
  let out = template;
  out = out.replace(/\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, name, body) => {
    const v = vars[name];
    const truthy = v !== undefined && v !== null && v !== '' && v !== 0 && v !== false;
    return truthy ? String(body) : '';
  });
  out = out.replace(/\{\{(\w+)\}\}/g, (_m, name) => {
    const v = vars[name];
    return v === undefined || v === null ? '' : String(v);
  });
  return out;
}
