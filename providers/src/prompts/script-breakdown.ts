/**
 * 二期提示词模板：剧本 → 镜头拆分。
 *
 * 变量使用 {{variable}} 占位，由调用方在发送前替换为实际值。
 * 与 Provider 体系一致：本文件只产出文本提示词，不调用任何 Provider；
 * 调用方（后端 generation-service）负责把渲染后的提示词交给任意 chat 模型 Provider。
 *
 * 设计要点：
 * - 强约束输出为 JSON 数组，便于前端解析并落库 shots；
 * - 明确字段 schema，避免模型自由发挥；
 * - 提供 few-shot 示例，保证结构稳定；
 * - 强调"不生成任何画面/视频"，避免与生图/生视频节点混淆。
 */

export interface ScriptBreakdownVars {
  /** 项目画幅，如 16:9 */
  aspectRatio: string;
  /** 目标总时长（秒），可选 */
  targetDurationSec?: number;
  /** 目标镜头数（可选，给模型一个规模约束） */
  targetShotCount?: number;
  /** 剧本正文 */
  script: string;
  /** 出场角色清单（每行："名字 - 外观描述"），用于让模型在 characters 字段引用 */
  characterList?: string;
  /** 项目风格提示（会合并进每个镜头的 prompt） */
  styleHint?: string;
  /** 语言（默认中文） */
  language?: 'zh' | 'en';
}

export const SCRIPT_BREAKDOWN_TEMPLATE_ID = 'script_breakdown_v1';

export const SCRIPT_BREAKDOWN_SYSTEM_PROMPT = `你是一位资深的影视分镜师。你的任务是把一段剧本拆成可拍摄的镜头清单，供后续 AI 生图 / 生视频使用。

【输出契约 - 必须严格遵守】
- 只输出一个 JSON 数组，不要任何解释、markdown 代码块、前言或后记。
- 数组元素是镜头对象，字段如下（全部为必填，除非标注"可选"）：
  - index: number             镜头序号，从 1 开始连续递增
  - title: string             镜头短标题（<=12 字），用于 UI 列表显示
  - scriptText: string        该镜头对应的剧本原文片段（保持原样，不要改写）
  - prompt: string            画面提示词，用于 AI 生图/生视频。要描述：场景、主体、动作、镜头语言（如"特写/中景/远景"）、光线、氛围。
  - dialogue: string          该镜头中的台词或旁白；没有则为空字符串 ""
  - subtitleText: string      字幕文本，通常与 dialogue 一致；可选
  - durationMs: number        建议时长（毫秒），根据台词长度与动作节奏估算，一般 2000-8000
  - characters: string[]      出场角色名（从给定角色清单中选取）；没有则为 []
  - notes: string             运镜 / 备注（可选），如"推镜""固定机位""手持"
- 不要输出 schema 之外的字段。
- 不要生成任何图片、视频、音频内容，只输出文本 JSON。

【拆分原则】
- 一个镜头 = 一次连续的画面表达。换机位、换场景、换时间、换主体动作时通常要拆新镜头。
- 保留剧本原意，不要新增剧情。
- prompt 字段要具体可执行，避免抽象词（如"美""好看"），改成可视觉化的描述。
- 若给定了角色清单，请在 characters 中引用角色名，并在 prompt 中复用其外观关键词以保持一致性。`;

export const SCRIPT_BREAKDOWN_USER_TEMPLATE = `请把下面的剧本拆成镜头清单。

【项目参数】
- 画幅：{{aspectRatio}}
{{#if targetDurationSec}}- 目标总时长：{{targetDurationSec}} 秒
{{/if}}{{#if targetShotCount}}- 目标镜头数：{{targetShotCount}} 个
{{/if}}{{#if styleHint}}- 整体风格：{{styleHint}}
{{/if}}
【出场角色】
{{characterList}}

【剧本正文】
{{script}}

【输出要求】
- 严格输出 JSON 数组，元素 schema 见系统提示。
- 镜头按剧情顺序排列，index 从 1 开始连续。
- 镜头数由内容决定，但若给定了目标镜头数请尽量贴近。`;

/** few-shot 示例，随 system prompt 一起传给模型，稳定输出结构 */
export const SCRIPT_BREAKDOWN_FEWSHOT = {
  role: 'assistant' as const,
  content: JSON.stringify(
    [
      {
        index: 1,
        title: '雨夜街道全景',
        scriptText: '夜晚的城市街道，雨水打在霓虹灯招牌上。',
        prompt: '夜晚城市街道全景，霓虹灯招牌在雨中发出彩色反光，湿润的柏油路面倒映着灯光，远景，电影感，35mm 胶片质感',
        dialogue: '',
        subtitleText: '',
        durationMs: 4000,
        characters: [],
        notes: '固定机位',
      },
      {
        index: 2,
        title: '少女抬头',
        scriptText: '小红抬头望向招牌，握紧手中的伞。',
        prompt: '短发少女小红穿着红色围巾和牛仔外套，中景，抬头望向画面上方，雨滴顺着伞沿滑落，柔光，情绪内敛',
        dialogue: '',
        subtitleText: '',
        durationMs: 3000,
        characters: ['小红'],
        notes: '缓慢推镜',
      },
    ],
    null,
    2,
  ),
};

/** 简单模板渲染：把 {{var}} 替换为值，支持 {{#if var}}...{{/if}} 块 */
export function renderTemplate(template: string, vars: Record<string, unknown>): string {
  let out = template;
  // 处理 {{#if var}}...{{/if}}
  out = out.replace(/\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, name, body) => {
    const v = vars[name];
    const truthy = v !== undefined && v !== null && v !== '' && v !== 0 && v !== false;
    return truthy ? String(body) : '';
  });
  // 处理 {{var}}
  out = out.replace(/\{\{(\w+)\}\}/g, (_m, name) => {
    const v = vars[name];
    return v === undefined || v === null ? '' : String(v);
  });
  return out;
}

/** 把变量对象渲染为最终发给 chat 模型的 user message */
export function buildScriptBreakdownPrompt(vars: ScriptBreakdownVars): { system: string; user: string; fewshot?: typeof SCRIPT_BREAKDOWN_FEWSHOT } {
  const user = renderTemplate(SCRIPT_BREAKDOWN_USER_TEMPLATE, {
    aspectRatio: vars.aspectRatio,
    targetDurationSec: vars.targetDurationSec,
    targetShotCount: vars.targetShotCount,
    styleHint: vars.styleHint,
    characterList: vars.characterList?.trim() || '（未提供角色清单）',
    script: vars.script,
  });
  return {
    system: SCRIPT_BREAKDOWN_SYSTEM_PROMPT,
    user,
    fewshot: SCRIPT_BREAKDOWN_FEWSHOT,
  };
}
