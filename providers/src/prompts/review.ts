/**
 * 二期提示词模板：审核（Review）。
 *
 * 用途：
 * - 内容审核：检查剧本/镜头文本是否包含敏感内容、版权风险、平台违规点；
 * - 质量审核：检查镜头提示词是否可执行、是否有连续性问题、是否符合项目风格。
 *
 * 输出结构化结果供 UI 标注（error / warning / info 三级）。
 */

export type ReviewLevel = 'error' | 'warning' | 'info';

export interface ReviewIssue {
  level: ReviewLevel;
  field?: string;
  message: string;
  suggestion?: string;
}

export interface ReviewVars {
  /** 审核类型：content 内容合规 / quality 质量 / consistency 连续性 */
  reviewType: 'content' | 'quality' | 'consistency';
  /** 项目画幅 */
  aspectRatio: string;
  /** 待审核的剧本或镜头文本（多段用 --- 分隔） */
  subject: string;
  /** 目标平台（如 douyin/bilibili），用于内容合规审核 */
  targetPlatform?: string;
  /** 项目风格提示 */
  styleHint?: string;
  /** 前后镜头提示词（用于连续性审核），可选 */
  contextPrompts?: string;
}

export const REVIEW_TEMPLATE_ID = 'review_v1';

export const REVIEW_SYSTEM_PROMPT = `你是一位内容审核 + 质量审查专家。根据用户指定的审核类型，对输入的剧本/镜头文本进行审查。

【输出契约 - 必须严格遵守】
只输出一个 JSON 对象：
{
  "passed": boolean,            // 是否整体通过（没有 error 级问题即为 true）
  "summary": string,            // 一句话总结审核结果
  "issues": [                   // 问题列表
    {
      "level": "error" | "warning" | "info",
      "field": string,          // 出问题的字段名（如 "prompt" / "dialogue" / "scriptText"）
      "message": string,        // 问题描述（<=60 字）
      "suggestion": string      // 修改建议（<=80 字）
    }
  ],
  "score": number               // 0-100 质量分（仅 quality 类型时给出；其他类型给 -1）
}

【审核要点 - 按 reviewType 区分】
- content（内容合规）：检查敏感话题、暴力/性暗示、版权风险、平台规则（如抖音/小红书各自限制）。
  error 级：明确违规；warning 级：可能限流；info 级：优化建议。
- quality（质量）：检查 prompt 是否具体可执行、有无抽象词、字段是否完整、时长是否合理。
  error 级：无法生成（如 prompt 为空）；warning 级：质量受损；info 级：可改进。
- consistency（连续性）：检查与前后镜头的连贯性（角色外观、视线、动作、色调）。
  error 级：明显冲突（如角色突然换衣服）；warning 级：可能跳戏；info 级：可加强。

不要输出 schema 之外的字段。`;

export const REVIEW_USER_TEMPLATE = `请对以下内容进行 {{reviewType}} 审核。

【项目参数】
- 画幅：{{aspectRatio}}
{{#if targetPlatform}}- 目标平台：{{targetPlatform}}
{{/if}}{{#if styleHint}}- 整体风格：{{styleHint}}
{{/if}}
{{#if contextPrompts}}【前后镜头提示词（供连续性参考）】
{{contextPrompts}}
{{/if}}
【待审核内容】
{{subject}}

【输出要求】
严格输出 JSON 对象，schema 见系统提示。`;

export function buildReviewPrompt(vars: ReviewVars): { system: string; user: string } {
  const user = renderTemplateLocal(REVIEW_USER_TEMPLATE, {
    reviewType: vars.reviewType,
    aspectRatio: vars.aspectRatio,
    targetPlatform: vars.targetPlatform,
    styleHint: vars.styleHint,
    contextPrompts: vars.contextPrompts,
    subject: vars.subject,
  });
  return { system: REVIEW_SYSTEM_PROMPT, user };
}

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
