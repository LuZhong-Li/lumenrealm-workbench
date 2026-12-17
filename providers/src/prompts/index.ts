/**
 * 二期提示词模板集合。
 *
 * 与 Provider 体系对齐：
 * - 这些模板只产出文本提示词，不直接调用 Provider；
 * - 由后端 generation-service（或未来的 chat-completion 服务）渲染后交给 chat 模型；
 * - 前端可通过 `/api/prompt-templates` 列出 / 编辑模板（若后端把模板持久化到 DB），
 *   这里的常量作为内置兜底（builtin=true），后端可在此基础上扩展用户自定义模板。
 */

export {
  SCRIPT_BREAKDOWN_TEMPLATE_ID,
  SCRIPT_BREAKDOWN_SYSTEM_PROMPT,
  SCRIPT_BREAKDOWN_USER_TEMPLATE,
  SCRIPT_BREAKDOWN_FEWSHOT,
  buildScriptBreakdownPrompt,
  renderTemplate,
  type ScriptBreakdownVars,
} from './script-breakdown.ts';

export {
  STORYBOARD_TEMPLATE_ID,
  STORYBOARD_SYSTEM_PROMPT,
  STORYBOARD_USER_TEMPLATE,
  buildStoryboardPrompt,
  type StoryboardVars,
} from './storyboard.ts';

export {
  REVIEW_TEMPLATE_ID,
  REVIEW_SYSTEM_PROMPT,
  REVIEW_USER_TEMPLATE,
  buildReviewPrompt,
  type ReviewVars,
  type ReviewLevel,
  type ReviewIssue,
} from './review.ts';

import { SCRIPT_BREAKDOWN_TEMPLATE_ID, SCRIPT_BREAKDOWN_SYSTEM_PROMPT, SCRIPT_BREAKDOWN_USER_TEMPLATE } from './script-breakdown.ts';
import { STORYBOARD_TEMPLATE_ID, STORYBOARD_SYSTEM_PROMPT, STORYBOARD_USER_TEMPLATE } from './storyboard.ts';
import { REVIEW_TEMPLATE_ID, REVIEW_SYSTEM_PROMPT, REVIEW_USER_TEMPLATE } from './review.ts';

export interface BuiltinPromptTemplate {
  id: string;
  kind: 'script_breakdown' | 'storyboard' | 'review';
  name: string;
  body: string;
  variables: Array<{ name: string; label: string; required: boolean; example?: string }>;
  builtin: true;
}

/** 内置模板清单，后端可在启动时合并到 DB，也可直接喂给 chat 模型 */
export const BUILTIN_PROMPT_TEMPLATES: BuiltinPromptTemplate[] = [
  {
    id: SCRIPT_BREAKDOWN_TEMPLATE_ID,
    kind: 'script_breakdown',
    name: '剧本拆镜头 v1',
    body: `SYSTEM:\n${SCRIPT_BREAKDOWN_SYSTEM_PROMPT}\n\nUSER:\n${SCRIPT_BREAKDOWN_USER_TEMPLATE}`,
    variables: [
      { name: 'aspectRatio', label: '项目画幅', required: true, example: '16:9' },
      { name: 'script', label: '剧本正文', required: true },
      { name: 'characterList', label: '出场角色清单', required: false },
      { name: 'targetDurationSec', label: '目标总时长（秒）', required: false },
      { name: 'targetShotCount', label: '目标镜头数', required: false },
      { name: 'styleHint', label: '整体风格', required: false },
    ],
    builtin: true,
  },
  {
    id: STORYBOARD_TEMPLATE_ID,
    kind: 'storyboard',
    name: '分镜生成 v1',
    body: `SYSTEM:\n${STORYBOARD_SYSTEM_PROMPT}\n\nUSER:\n${STORYBOARD_USER_TEMPLATE}`,
    variables: [
      { name: 'aspectRatio', label: '项目画幅', required: true },
      { name: 'shotTitle', label: '镜头标题', required: true },
      { name: 'scriptText', label: '镜头剧本原文', required: true },
      { name: 'characterList', label: '出场角色清单', required: false },
      { name: 'previousShotPrompt', label: '上一镜头画面提示词', required: false },
      { name: 'nextShotPrompt', label: '下一镜头画面提示词', required: false },
      { name: 'styleHint', label: '整体风格', required: false },
      { name: 'durationMs', label: '目标时长（毫秒）', required: false },
    ],
    builtin: true,
  },
  {
    id: REVIEW_TEMPLATE_ID,
    kind: 'review',
    name: '审核 v1',
    body: `SYSTEM:\n${REVIEW_SYSTEM_PROMPT}\n\nUSER:\n${REVIEW_USER_TEMPLATE}`,
    variables: [
      { name: 'reviewType', label: '审核类型', required: true, example: 'content | quality | consistency' },
      { name: 'aspectRatio', label: '项目画幅', required: true },
      { name: 'subject', label: '待审核内容', required: true },
      { name: 'targetPlatform', label: '目标平台', required: false },
      { name: 'styleHint', label: '整体风格', required: false },
      { name: 'contextPrompts', label: '前后镜头提示词', required: false },
    ],
    builtin: true,
  },
];
