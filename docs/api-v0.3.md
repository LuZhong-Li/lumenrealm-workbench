# v0.3 后端接口（对齐前端 `feat/v0.3-frontend@34d1f2b`）

全部 `/api` 前缀，JSON 请求/响应，ID 为带前缀字符串，时间为 ISO-8601 UTC 字符串。错误统一 `{ error: { code, message, details? } }`。

## 1. 剧本 Script

| 方法 | 路径 | 请求体 | 响应 |
|---|---|---|---|
| GET | `/api/projects/:projectId/scripts` | — | `{ items: Script[] }` |
| POST | `/api/projects/:projectId/scripts` | `{ title, episodeId?, content? }` | `Script`（自动建 v1；实现返回含 `versions:[v1]` 的超集） |
| GET | `/api/scripts/:id` | — | `Script & { versions: ScriptVersion[] }`（version DESC） |
| PATCH | `/api/scripts/:id` | `{ title?, episodeId? }` | `Script` |
| DELETE | `/api/scripts/:id` | — | `204`（版本级联删除） |
| POST | `/api/scripts/:id/versions` | `{ content, note? }` | `ScriptVersion`（version +1，更新 `currentVersion`） |
| POST | `/api/scripts/:id/breakdown` | `{ version?, providerId?, modelId?, autoImport? }` | `ScriptBreakdownResult` |

`Script`：`{ id(scr_*), projectId, episodeId|null, title, currentVersion, createdAt, updatedAt }`
`ScriptVersion`：`{ id(scv_*), scriptId, version, content, note, createdAt }`
`ScriptBreakdownResult`：`{ scriptId, version, shots:[{ index,title,scriptText,prompt,dialogue,subtitleText,durationMs,characters,notes }], generationId|null, providerId, modelId }`

行为：`autoImport=true` 时在绑定分集（无则创建）批量导入 shots，并标记该分集已绑定镜头对应的可生成画布节点 dirty；新增版本也会标记项目可生成节点 dirty。拆解调用写入 `generations`（`kind:'image'`，`params.type='script_breakdown'`，记录 provider/model/prompt/cost）。

## 2. 数据复盘 Analytics

| 方法 | 路径 | 请求体 / Query | 响应 |
|---|---|---|---|
| GET | `/api/analytics?projectId=&platform=&accountAlias=&fromDate=&toDate=&limit=` | query | `{ items: AnalyticsRecord[] }` |
| POST | `/api/analytics` | `AnalyticsRecord` 字段（无 id/时间戳） | `AnalyticsRecord` |
| PATCH | `/api/analytics/:id` | 部分字段 | `AnalyticsRecord` |
| DELETE | `/api/analytics/:id` | — | `204` |
| GET | `/api/analytics/aggregate?projectId=&fromDate=&toDate=` | query | `{ items: AnalyticsAggregate[] }` |

`AnalyticsRecord`：`id(ana_*), projectId, episodeId|null, publishRecordId|null, platform(douyin/kuaishou/bilibili/xhs/youtube/other), accountAlias, statDate(YYYY-MM-DD), plays,likes,comments,shares,favorites,newFans,note, createdAt, updatedAt`。
`AnalyticsAggregate`：按 `(projectId,platform,accountAlias)` 分组，含 `total* / recordCount / engagementRate / likeRate / shareRate`（plays=0 时比率为 0）。

## 3. 提示词模板 PromptTemplate

| 方法 | 路径 | 请求体 | 响应 |
|---|---|---|---|
| GET | `/api/prompt-templates?kind=` | — | `{ items: PromptTemplate[] }` |
| POST | `/api/prompt-templates` | `{ kind, name, body, variables }` | `PromptTemplate`（`builtin=false`） |
| PATCH | `/api/prompt-templates/:id` | 部分字段 | `PromptTemplate`；`builtin=true` 返回 403 |
| DELETE | `/api/prompt-templates/:id` | — | `204`；`builtin=true` 返回 403 |

`PromptTemplate`：`{ id(pt_*), kind(script_breakdown|storyboard|review|custom), name, body, variables[], builtin, createdAt, updatedAt }`。服务启动时从 `providers/src/prompts/index.ts` 的 `BUILTIN_PROMPT_TEMPLATES`（`script-breakdown-default`/`storyboard-default`/`review-default`）按 id upsert 同步。

## 4. MCP（本地）

- `corepack pnpm mcp`：stdio JSON-RPC（`initialize`/`tools/list`/`tools/call`），面向本地 agent。
- `corepack pnpm mcp:http -- 4310`：仅回环 `127.0.0.1` HTTP（`GET /tools`、`POST /` JSON-RPC）；非回环拒绝。
- 工具含 projects/episodes/shots/scripts/analytics/prompt_templates/canvas/graph mark_dirty；破坏性工具需 `confirm:true`。

## 5. 与前端契约差异（当前实现）

- `POST /api/projects/:projectId/scripts` 返回 `Script & { versions: [v1] }`（前端示例为 `Script`；字段超集，兼容）。
- `POST /api/scripts/:id/breakdown` 为本地规则拆解（无 chat provider 时可用）；仍按前端形状返回 `shots/generationId/providerId/modelId`，并写入 generation 记录。
- 新增表：`scripts`、`script_versions`、`analytics_records`、`prompt_templates`（迁移 `003_v03_scripts_metrics.sql`）。
