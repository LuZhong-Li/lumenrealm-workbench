# v0.3 前端依赖接口清单

本文件列出前端二期（v0.3）依赖的 HTTP 接口，供后端在 `feat/v0.3-backend` 分支对齐实现。
风格与一期一致：全部 `/api` 前缀，JSON 请求/响应，主键为带前缀字符串 ID，时间为 ISO-8601 UTC 字符串。

> 后端已在 `feat/v0.3-backend@b7ea5a9` 落地一份 `docs/api-v0.3.md`，以后端为准；本清单由前端适配层 `canvas/src/api.ts` 的 `v03Api` 反向推出。
>
> **联调状态（2026-12-17）**：前端 `34d1f2b` 与后端 `b7ea5a9` 已在本地合并树中通过 19/20 项 HTTP 冒烟断言（剧本 CRUD / 拆镜头 + autoImport / 指标 CRUD + 过滤 + 聚合 / 提示词模板 / 错误码）。
>
> 已知后端缺陷（不在前端修复）：`backend/src/app.ts` import 了 `syncBuiltinPromptTemplates` 但未在 `buildApp` 中调用，导致首次启动时 `GET /api/prompt-templates` 返回空数组（仅自定义模板可见）。建议后端在 `buildApp` 中、所有路由注册之前调用 `syncBuiltinPromptTemplates(ctx.db)`。前端 `AnalyticsPage`/`ScriptView` 内置模板兜底来自 `providers/src/prompts/index.ts` 的 `BUILTIN_PROMPT_TEMPLATES`，不受此缺陷影响。

---

## 1. 剧本（Script）

### 数据模型

```
scripts           1─n script_versions
projects          1─n scripts
episodes          1─n scripts（scripts.episode_id 可空，绑定分集后导入镜头到该分集）
```

| 表 | 关键字段 |
|----|----------|
| `scripts` | `id (scr_*), project_id, episode_id NULL, title, current_version, created_at, updated_at` |
| `script_versions` | `id (scv_*), script_id, version, content, note, created_at`；`(script_id, version)` UNIQUE |

### 接口

| 方法 | 路径 | 请求体 | 响应 |
|------|------|--------|------|
| GET | `/api/projects/:projectId/scripts` | — | `{ items: Script[] }` |
| POST | `/api/projects/:projectId/scripts` | `{ title, episodeId?, content? }` | `Script`（自动建 v1） |
| GET | `/api/scripts/:id` | — | `Script & { versions: ScriptVersion[] }`（版本按 version DESC） |
| PATCH | `/api/scripts/:id` | `{ title?, episodeId? }` | `Script` |
| DELETE | `/api/scripts/:id` | — | `204`；版本一并删除 |
| POST | `/api/scripts/:id/versions` | `{ content, note? }` | `ScriptVersion`（version 自动 +1，`current_version` 同步） |
| POST | `/api/scripts/:id/breakdown` | `{ version?, providerId?, modelId?, autoImport? }` | `ScriptBreakdownResult` |

`ScriptBreakdownResult` 形状：
```jsonc
{
  "scriptId": "scr_...",
  "version": 3,
  "shots": [
    {
      "index": 1,
      "title": "雨夜街道全景",
      "scriptText": "…",
      "prompt": "…",
      "dialogue": "",
      "subtitleText": "",
      "durationMs": 4000,
      "characters": ["小红"],
      "notes": "固定机位"
    }
  ],
  "generationId": "gen_... | null",
  "providerId": "…",
  "modelId": "…"
}
```

后端实现要点：
- 走 chat-completion Provider（与现有 image/video/tts Provider 同体系；如暂无 chat 类型 Provider，可在二期引入 `kind: 'text'` 或复用 mock 提供同步假数据）。
- `autoImport=false` 时只返回结构化结果；`autoImport=true` 时后端在 `scripts.episode_id` 指向的分集下批量插入 `shots` 行（事务内）。
- 推荐把每次拆镜头调用写入 `generations` 表（kind 可为新枚举值 `text`，或新增 `kind='script_breakdown'`），保留 prompt / 参数 / 费用。

---

## 2. 数据复盘（Analytics）

### 数据模型

| 表 | 关键字段 |
|----|----------|
| `analytics_records` | `id (ana_*), project_id, episode_id NULL, publish_record_id NULL, platform, account_alias, stat_date (YYYY-MM-DD), plays, likes, comments, shares, favorites, new_fans, note, created_at, updated_at` |

索引：`(project_id, stat_date)`、`(platform, account_alias)`、`stat_date`。

### 接口

| 方法 | 路径 | 请求体 / Query | 响应 |
|------|------|----------------|------|
| GET | `/api/analytics?projectId=&platform=&accountAlias=&fromDate=&toDate=&limit=` | query | `{ items: AnalyticsRecord[] }` |
| POST | `/api/analytics` | `Omit<AnalyticsRecord,'id','createdAt','updatedAt'>` | `AnalyticsRecord` |
| PATCH | `/api/analytics/:id` | 部分字段 | `AnalyticsRecord` |
| DELETE | `/api/analytics/:id` | — | `204` |
| GET | `/api/analytics/aggregate?projectId=&fromDate=&toDate=` | query | `{ items: AnalyticsAggregate[] }` |

`AnalyticsAggregate` 形状：
```jsonc
{
  "projectId": "prj_...",
  "projectName": "…",
  "platform": "douyin | 'all'",
  "accountAlias": "… | 'all'",
  "fromDate": "YYYY-MM-DD",
  "toDate": "YYYY-MM-DD",
  "totalPlays": 0, "totalLikes": 0, "totalComments": 0,
  "totalShares": 0, "totalFavorites": 0, "totalNewFans": 0,
  "recordCount": 12,
  "engagementRate": 0.0,   // (likes+comments+shares+favorites)/plays
  "likeRate": 0.0,
  "shareRate": 0.0
}
```

聚合规则：按 `(project_id, platform, account_alias)` 分组，每组一行；`platform='all'` 或 `accountAlias='all'` 表示在该维度上做汇总（可选实现）。

---

## 3. 提示词模板（PromptTemplate）

### 数据模型

| 表 | 关键字段 |
|----|----------|
| `prompt_templates` | `id (pt_*), kind (script_breakdown/storyboard/review/custom), name, body, variables_json, builtin (0/1), created_at, updated_at` |

### 接口

| 方法 | 路径 | 请求体 | 响应 |
|------|------|--------|------|
| GET | `/api/prompt-templates?kind=` | — | `{ items: PromptTemplate[] }` |
| POST | `/api/prompt-templates` | `{ kind, name, body, variables }` | `PromptTemplate`（`builtin=false`） |
| PATCH | `/api/prompt-templates/:id` | 部分字段 | `PromptTemplate`；`builtin=true` 行拒绝 PATCH（403） |
| DELETE | `/api/prompt-templates/:id` | — | `204`；`builtin=true` 行拒绝（403） |

内置模板：后端启动时把 `providers/src/prompts/index.ts` 的 `BUILTIN_PROMPT_TEMPLATES` 同步到表中（按 id upsert），保证前端始终能列出三个内置模板。内置模板 id 为 `script_breakdown_v1` / `storyboard_v1` / `review_v1`。

---

## 4. 与一期接口的关系

- 不修改一期任何路径；二期新增以上三组共 12 个端点。
- `POST /api/scripts/:id/breakdown` 与一期 `POST /api/canvas/nodes/:id/run` 是平行的：都触发一次生成调用，都写入 `generations` 表，只是一个的 target 是节点、另一个的 target 是剧本。
- `AnalyticsRecord.project_id` 外键 → `projects.id`；`episode_id`、`publish_record_id` 可空，删除时 SET NULL。

---

## 5. 前端依赖汇总（按使用场景）

| 场景 | 用到的接口 |
|------|------------|
| 项目工作台「剧本」tab | `listScripts / createScript / getScript / patchScript / deleteScript / appendScriptVersion / breakdownScript` |
| 拆镜头结果导入 | `POST /api/episodes/:id/shots`（一期已有） |
| 数据复盘看板 `/analytics` | `listAnalytics / createAnalytics / patchAnalytics / deleteAnalytics / aggregateAnalytics` + 一期 `GET /api/projects` |
| 提示词模板管理（设置页或独立入口） | `listPromptTemplates / createPromptTemplate / patchPromptTemplate / deletePromptTemplate` |

如某接口后端尚未实现，前端对应页面会展示错误横幅并保留入口，待后端补齐后即可使用。
