# 一期架构交付物

对应 4 项交付：页面清单、SQLite 表结构、Provider 接口定义、目录结构。
配套源码：`backend/src/db/migrations/001_init.sql`、`providers/src/types.ts`、`canvas/src/`、`adapters/src/`。

关键约束（贯穿下面所有设计）：

- **节点即任务**：画布节点保存输入、模型、参数、seed、当前产物；产物版本（Take）只追加不覆盖。
- **改上游标脏下游，不自动重跑**（API 收费，防意外覆盖）：`canvas_nodes.dirty / dirty_reason / dirty_at`。
- **画布与项目树并存**：角色卡、镜头是唯一数据源，画布节点只引用（`ref_id` / `shot_id`），不复制。
- **镜头可复现**：`generations` 一行 = 一次 API 调用，保存最终提示词、完整参数、上游输入快照、请求 seed 与实际 seed、费用。
- **Provider / Adapter 分层**：后端只依赖 `GenerationProvider` 接口与渲染计划 `RenderPlan`；厂商差异在 `providers/`，渲染/草稿/发布差异在 `adapters/`。

---

## 1. 一期最小页面清单

前端为单页应用（React 19 + Vite + `@xyflow/react` v12），内置极简 History 路由。

| 路由 | 页面 | 对应要求 | 核心内容 |
|------|------|----------|----------|
| `/` | 项目列表 `ProjectsPage` | 项目管理 | 项目卡片（画幅/尺寸/帧率/集数/镜头数/角色数）、新建项目弹窗、归档显示开关 |
| `/projects/:id` | 项目工作台 `ProjectPage` | 画布 + 项目树 + 检查器 + 任务 | 见下方工作区分区 |
| `/assets` | 素材库 `AssetsPage` | 素材库 | 类型筛选 / 关键字搜索、上传（base64 入库）、网格预览、详情面板、标签编辑、下载、删除 |
| `/tasks` | 任务队列 `TasksPage` | 任务队列 | 费用统计卡片（累计/今日/成功次数/进行中）、状态与类型筛选、生成记录表、展开详情（提示词/参数/输入快照/错误）、取消/重试 |
| `/settings` | 设置 `SettingsPage` | 设置 | 三类默认 Provider+模型、Provider 卡片（启用、API Key、Base URL、模型覆盖 JSON、TTS 音色）、ffmpeg 路径、数据目录 |

### 工作台 `/projects/:id` 分区

```
┌─────────────────────────── ws-header：返回 · 项目名 · 画幅 · [画布|时间线] · 进行中 · 素材库/任务/设置 ───────────────────────────┐
│ ws-left (236px)      │ ws-center (flex)                                  │ ws-right (336px)                                  │
│ ProjectTree          │ 画布 tab：CanvasEditor + 底部 TaskDock              │ Inspector                                         │
│  · 角色卡：＋角色     │ 时间线 tab：TimelineView                           │  · 选中节点 → NodeInspector                        │
│  · 分集 → 镜头列表    │  · 工具栏：＋提示词 ＋生图 ＋生视频 ＋配音           │      （按类型编辑参数 / 上游输入 / 产物版本 / 最近生成） │
│    （图/视/音/脏标记） │  · React Flow：自定义节点、连线、MiniMap、Controls   │  · 选中镜头 → ShotInspector                         │
│    ＋镜头 / 定位 / 删 │  · 节点卡片：预览、参数摘要、状态、脏提示、生成按钮   │      （镜头信息、出场角色、绑定节点、选用 Take）     │
│  · 新建分集           │ 时间线：时间线选择/改名/删除、片段列表（画面、配音、   │  · 未选中 → 操作提示                                │
│                      │   字幕、时长、顺序、绑定镜头）、添加片段、导出面板     │                                                   │
└──────────────────────┴────────────────────────────────────────────────────┴───────────────────────────────────────────────────┘
```

- **画布节点（5 种）**：`character`（引用角色卡，输出外观文本 + 参考图 + 默认音色）、`prompt`（文本，合并到下游）、`image`（生图）、`video`（生视频，上游图片节点当前 Take 自动作为首帧）、`tts`（配音，文本留空时取上游 prompt 节点或镜头台词，音色留空时取上游角色卡默认音色）。
- **交互**：连线（禁止自环/成环/跨项目/重复）、拖动保存坐标、Delete 删除、点击选中；`lumen:focus-node` 事件在新建节点或树里点「定位」时把视图中心移到节点。
- **轮询**：工作区有进行中任务时 1.2s 刷新一次，否则 4s；任务页 2s。
- **错误与校验**在检查器内就地展示（Provider 未配置 Key 提示、最近生成失败原因、耗时/费用/seed）。

---

## 2. SQLite 表结构

SQLite 通过 Node 内置 `node:sqlite`（`DatabaseSync`，无原生编译依赖），WAL 模式，外键开启。迁移文件：`backend/src/db/migrations/001_init.sql`，由 `schema_migrations` 记录版本（按编号顺序、事务内应用）。

主键为带前缀的字符串 ID（`prj_ / ep_ / chr_ / shot_ / node_ / edge_ / gen_ / take_ / asset_ / cmp_ / exp_ / pub_`），时间统一为 ISO-8601 UTC 字符串，自由结构存 `*_json` 文本。

### 实体关系（文字版）

```
projects 1─n episodes 1─n shots ─n:1 characters (shot_characters)
projects 1─n characters 1─n assets (character_assets)
projects 1─n canvas_nodes 1─n takes ─?1 assets
canvas_nodes n─n canvas_nodes (canvas_edges, 禁止自环)
generations n─1 canvas_nodes / shots（节点或镜头删除后置空）
takes n─1 generations；shot_takes (shot_id, role) → take_id  当前选用
projects 1─n compositions 1─n exports ─?1 assets（成片）
projects 1─n publish_records（二期）
assets n─n tags (asset_tags)；assets 全局唯一 sha256
```

### 表清单

| 表 | 作用 | 关键字段 |
|----|------|----------|
| `projects` | 项目 | `name, description, aspect_ratio, width, height, fps, settings_json, archived_at` |
| `episodes` | 集 | `project_id, title, order_index, synopsis` |
| `characters` | 角色卡（外观 + 默认音色） | `project_id, name, role, description, appearance_prompt, voice_provider, voice_id, voice_params_json` |
| `character_assets` | 角色参考图 | `(character_id, asset_id, role in reference/portrait/turnaround)` |
| `shots` | 镜头（分镜单元） | `episode_id, title, order_index, script_text, prompt, negative_prompt, dialogue, subtitle_text, duration_ms, notes` |
| `shot_characters` | 镜头出场角色 | `(shot_id, character_id)` |
| `assets` | 素材库元数据（文件在 `data/assets/xx/yy/<sha256>.<ext>`） | `sha256 UNIQUE, kind(image/video/audio/subtitle/other), mime_type, ext, byte_size, width, height, duration_ms, storage_path, original_name, source(upload/generation/export/import)` |
| `asset_tags` | 素材标签 | `(asset_id, tag)` |
| `canvas_nodes` | 画布节点（即任务） | `project_id, kind(character/prompt/image/video/tts), title, position_x, position_y, data_json, ref_id→characters, shot_id→shots, current_take_id, dirty, dirty_reason, dirty_at` |
| `canvas_edges` | 连线 | `project_id, source_node_id, source_handle, target_node_id, target_handle`；`UNIQUE(四元组)`，`CHECK(source<>target)` |
| `generations` | 生成记录（每次 API 调用一行） | `project_id, node_id, shot_id, kind(image/video/tts), provider_id, model_id, prompt, negative_prompt, params_json, inputs_json, seed, seed_used, status(queued/running/succeeded/failed/canceled), progress_json, error_code, error_message, provider_request_id, cost_amount, cost_currency, cost_note, retry_of, queued_at, started_at, finished_at` |
| `takes` | 产物版本（只追加） | `generation_id, project_id, node_id, shot_id, kind(image/video/audio/subtitle), asset_id, text_content(字幕等), label, version(同节点同类型递增), meta_json` |
| `shot_takes` | 镜头当前选用的 Take | `(shot_id, role in image/video/audio/subtitle) → take_id` |
| `compositions` | 时间线 | `project_id, episode_id, name, data_json = {"clips":[{id, shotId?, title?, videoTakeId?, imageTakeId?, audioTakeId?, subtitleTakeId?, subtitle?, durationMs?, transition?}]}` |
| `exports` | 导出任务 | `project_id, composition_id, target(mp4/jianying_draft), status, params_json({burnSubtitles}), output_asset_id, output_path, log, error_message, queued_at/started_at/finished_at` |
| `publish_records` | 发布记录（二期流程使用，一期仅预留结构与基础接口） | `platform, account_alias, title, description, tags_json, video_asset_id, export_id, status(draft/package_ready/awaiting_confirm/published/failed/canceled), package_path, external_url, scheduled_at, published_at` |
| `provider_configs` | Provider 配置（不含密钥） | `provider_id PK, enabled, base_url, models_json(按 kind 覆盖模型列表), extra_json, updated_at` |
| `app_settings` | 应用设置 K/V | `providerDefaults`、`ffmpegPath` 等 |
| `schema_migrations` | 迁移记录 | `version, name, applied_at` |

设计要点：

- **当前产物**：`canvas_nodes.current_take_id` 由应用层维护（不加外键，避免与 `takes` 循环引用）；节点当前 Take、镜头选用 Take 都存在数据库里，导出可随时复现。
- **标脏**：生成类节点（image / video / tts）的 `data` 变化 → 标脏自身及全部下游；`prompt` / `character` 节点不可生成，只标脏下游；切换 `currentTakeId` → 只标脏下游；拖动/改位置不标脏；新增/移除连线 → 标脏目标节点及其下游；删除节点 / 角色卡 → 标脏原下游节点；修改节点 `shotId` 绑定 → 标脏该生成节点及下游；镜头提示词/台词/字幕/时长变化、删除镜头或分集 → 标脏绑定该镜头的生成节点（删除镜头/分集时同时清理时间线里引用它们的片段）；角色卡外观/设定/默认音色变化、角色改名（外观提示词为空时）→ 标脏引用它的角色节点的下游。节点重新生成成功会清除自身脏标记，并 (重新) 标脏下游。任何标脏都不创建生成任务。API 返回的节点 `dirty` 为布尔值。
- **自动选用规则**：生成成功后节点 `current_take_id` 指向新 Take；若节点绑定了镜头且该镜头对应角色（image/video/audio/subtitle）尚未有选用，则自动选用，已有选用则保留用户选择。
- **素材去重与删除保护**：`assets.sha256 UNIQUE` + 文件内容寻址；上传、生成产物、导出成片共用同一素材库。删除项目不会删除素材；素材仍被 `takes`、`character_assets`、`exports.output_asset_id`、`publish_records.video_asset_id` 引用时拒绝删除（409 `ASSET_IN_USE`），无引用时删除记录与磁盘文件。上传按扩展名识别类型并拒绝 HTML/JS 等可执行类型；`/api/assets/:id/file` 带 `X-Content-Type-Options: nosniff`，非内联安全类型（如 SVG）以附件下载并带沙箱 CSP。
- **Provider 配置默认启用**：无配置行与只更新 `baseUrl` / `models` 的新配置行都视为启用（`enabled=1`），只有显式 PATCH `enabled=false` 才停用。默认模型只能选择该 Provider 模型列表内、且支持对应类型的模型。
- **参数与引用校验**：`createForNode` 对宽高（64–8192，需成对）、张数 1–4、时长 2–12s、分辨率/画质/画幅枚举、seed 整数范围、TTS 语速 0.5–2 等做边界校验，越界直接 400 而不是静默丢弃；时间线保存时校验片段引用的镜头与显式 Take 存在、类型匹配且属于同一项目，片段 id 不可重复；节点 `currentTakeId` 必须属于本节点且类型匹配；节点 `refId`/`shotId` 与镜头 `takes` 均校验同项目归属。
- **镜头删除与时间线**：删除镜头/分集时，时间线里引用它的片段会被移除（`compositions.data.clips` 同步清理）；已选用的 Take 仍保留在素材库与 `takes` 表中；被镜头选用但所属节点已删除的 Take 由画布接口的 `looseTakes` 一并返回，保证前端与后端看到同一份产物。
- **队列事实来源**：`generations.status` 与 `exports.status`；单进程串行队列启动时把遗留的 `running` 标为 `failed / INTERRUPTED`，继续处理 `queued`；取消排队任务直接置 `canceled`，取消执行中任务通过 AbortSignal 中止 Provider 调用。重试会复制一份记录（`retry_of` 指向原记录），原记录保留。
- **索引**：`generations(project_id, created_at)`、`generations(node_id, created_at)`、`generations(status, queued_at)`、`takes(node_id, kind, version)`、`canvas_nodes(project_id)`、`canvas_nodes(shot_id)`、`export`/`composition` 按项目、`episodes`/`shots` 按排序等。

---

## 3. Provider 接口定义

源码：`providers/src/types.ts`（类型）、`providers/src/errors.ts`、`providers/src/registry.ts`、`providers/src/http.ts`。后端只通过 `ProviderRegistry.resolve(id, kind)` 取得 `GenerationProvider`，调用 `generate(request, ctx)`。

```ts
type GenerationKind = 'image' | 'video' | 'tts';
type OutputKind = 'image' | 'video' | 'audio' | 'subtitle';

type AssetRef =
  | { type: 'file'; path: string; mimeType: string }      // 后端把素材库文件解析为绝对路径
  | { type: 'url'; url: string }
  | { type: 'base64'; data: string; mimeType: string };

interface ProviderContext {
  apiKey?: string;
  baseUrl?: string;                 // 覆盖默认地址（来自 provider_configs）
  fetch?: typeof fetch;             // 可注入（测试用）
  signal?: AbortSignal;             // 取消
  onProgress?: (p: { phase: string; percent?: number; message?: string }) => void;
  pollIntervalMs?: number;          // 轮询类接口，默认 3000–4000
  pollTimeoutMs?: number;           // 默认 15 分钟
  log?: (message: string) => void;
}

interface BaseRequest { model: string; prompt?: string; negativePrompt?: string; seed?: number; } // seed 缺省/-1 = 随机

interface ImageRequest extends BaseRequest {
  kind: 'image'; prompt: string;
  referenceImages?: AssetRef[]; width?: number; height?: number; aspectRatio?: string;
  count?: number; quality?: 'draft' | 'standard' | 'hd'; style?: string;
}
interface VideoRequest extends BaseRequest {
  kind: 'video'; prompt?: string;
  referenceImage?: AssetRef;        // 图生视频首帧
  referenceImages?: AssetRef[];     // 角色/参考图
  durationSec?: number; aspectRatio?: string; resolution?: string; fps?: number; cameraFixed?: boolean;
}
interface TtsRequest extends BaseRequest {
  kind: 'tts'; text: string; voice: string;
  language?: string; speed?: number; pitch?: number; volume?: number; emotion?: string; format?: 'mp3' | 'wav';
}
type GenerationRequest = ImageRequest | VideoRequest | TtsRequest;

interface GenerationOutput {
  kind: OutputKind; data?: Uint8Array; url?: string; mimeType: string; ext: string;
  width?: number; height?: number; durationMs?: number; text?: string;   // 字幕等文本产物
  seedUsed?: string | number; meta?: Record<string, unknown>;
}
interface CostEstimate { amount: number; currency: string; note?: string; }
interface GenerationResult {
  outputs: GenerationOutput[]; providerRequestId?: string; seedUsed?: string | number;
  cost?: CostEstimate; raw?: unknown;
}

interface GenerationProvider {
  readonly info: { id: string; displayName: string; kinds: GenerationKind[]; requiresApiKey: boolean; docsUrl?: string };
  listModels(kind?: GenerationKind): ModelInfo[];
  generate(request: GenerationRequest, ctx: ProviderContext): Promise<GenerationResult>;
  estimateCost?(request: GenerationRequest): CostEstimate | null;
  listVoices?(ctx: ProviderContext): Promise<VoiceInfo[]>;       // TTS 可选
}
```

错误模型（`ProviderError`：`code / retryable / httpStatus / providerCode / details`）：

| code | 触发 | 后可重试 |
|------|------|----------|
| `INVALID_REQUEST` / `UNSUPPORTED` | 参数不合法 / Provider 或模型不支持 | 否 |
| `AUTH` | 缺 Key、401/403 | 否 |
| `QUOTA` | 429 且为余额/额度类 | 否 |
| `RATE_LIMIT` | 429 | 是 |
| `CONTENT_POLICY` | 审核/敏感内容拒绝 | 否 |
| `TIMEOUT` / `UPSTREAM` | 超时、网络错误、5xx | 是 |
| `CANCELLED` | `ctx.signal` 被中止（队列状态记为 `canceled`，记录 `error_code = CANCELED`） | — |
| `BAD_RESPONSE` | 响应无法解析或缺少产物 | 否 |

队列对结果的处理（`backend/src/services/queue.ts`）：

1. 由 `generations` 行重建请求：`params_json` + `inputs_json` + `prompt/negative_prompt/seed` 自包含，不依赖节点当时的状态；
2. 调用 `provider.generate`，节流写入 `progress_json`；
3. 每个输出写入素材库（`source='generation'`）并追加 `takes`（版本号递增）；
4. 写入 `seed_used`、`provider_request_id`、`cost_*`（Provider 未返回费用时退回 `estimateCost`），状态置 `succeeded`；
5. 更新节点当前 Take、清自身脏、标脏下游；镜头未选用该角色时自动选用；
6. 失败写入 `error_code / error_message`，不产生 Take；`ProviderError('CANCELLED')` 记为 `canceled`（`error_code = CANCELED`）。

实现细节：Provider 返回后会再次检查取消信号（忽略取消信号的 Provider 不会被记为成功）；产物入库、Take 追加、状态与节点/镜头更新在同一 SQLite 事务内完成，失败整体回滚，不留下半成品 Take。`rawFetch` 在超时计时器与取消监听仍生效期间读完整个响应体，避免读取 body 卡住时既不能超时也不能取消。

### 已实现 Provider

| id | kind | 接口要点 | 默认模型（可在设置页覆盖） |
|----|------|----------|----------------------------|
| `mock`（默认） | image/video/tts | 离线、零费用；PNG 渐变图（按 prompt+seed 确定性生成）、1.5s 测试 MP4、正弦波 WAV（约 0.12s/字） | `mock-image-v1` / `mock-video-v1` / `mock-tts-v1` |
| `seedream` | image | `POST {baseUrl}/images/generations`，Bearer 鉴权；`size` 由宽高或宽高比换算；`image` 字段传参考图（data URL/URL）；下载返回 URL；每次 1 张 | `doubao-seedream-4-0-250828`、`doubao-seedream-3-0-t2i-250415` |
| `seedance` | video | `POST /contents/generations/tasks` 创建（文本 + `image_url` 首帧/参考图，`ratio/duration/resolution/seed/camera_fixed`），`GET .../tasks/{id}` 轮询（queued/running/succeeded/failed/expired），成功后下载 `video_url` | `doubao-seedance-1-0-pro-250528`、`doubao-seedance-1-0-lite-t2v-250428`、`doubao-seedance-1-0-lite-i2v-250428` |
| `elevenlabs` | tts | `POST {baseUrl}/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128`，`xi-api-key`；`/v1/voices` 拉取音色 | `eleven_multilingual_v2`、`eleven_flash_v2_5` |

**新增厂商**（Flux / Kling / Veo / 豆包 / MiniMax …）：在 `providers/src/<id>/` 实现 `GenerationProvider`（请求、轮询/下载、错误映射、seed/cost 回报），在 `providers/src/index.ts` 的 `createDefaultRegistry()` 注册即可，后端与前端无需改动（设置页与节点下拉自动出现）。

### 渲染 / 导出 / 发布适配器（`adapters/`）

- `RenderPlan`：`{ projectName, width, height, fps, clips: TimelineClipPlan[], burnSubtitles }`，`TimelineClipPlan` 含 `videoPath? / imagePath? / audioPath? / subtitleText? / durationMs / sourceTakeIds`。
- `renderMp4`：逐片段渲染为统一编码（H.264 veryfast crf21 + AAC 160k 48k 立体声，视频不足冻结末帧、超出裁剪；无配音铺 anullsrc；图片用 `-loop 1`；字幕写 SRT 后用 libass 烧录），再用 concat demuxer 无损拼接。
- `writeJianyingDraft`：生成 `draft_content.json`（`tracks: video/audio/text`，时间单位微秒）+ `draft_meta_info.json` + `materials/` 素材拷贝。
- `PublishAdapter`：发布包接口与通用 `ManualPublishAdapter`（`video` + `cover` + `publish.json` + `文案.txt`），二期在此基础上加平台适配与人工确认页。

---

## 4. 目录结构

```
Lumenrealm工作台/
├─ package.json / tsconfig.json / pnpm-workspace.yaml / .env.example / .gitignore
├─ README.md
├─ docs/
│  └─ architecture.md                 本文档（页面清单 / 表结构 / Provider 接口 / 目录结构）
├─ providers/                         模型厂商接入层（只依赖 Node 标准库，无框架依赖）
│  └─ src/
│     ├─ index.ts                     createDefaultRegistry()：注册内置 Provider
│     ├─ types.ts                     统一请求/结果/Provider 接口
│     ├─ errors.ts                    ProviderError 与错误码
│     ├─ registry.ts                  ProviderRegistry
│     ├─ http.ts                      带超时/取消的 fetch、HTTP 错误映射、AssetRef 转换、下载
│     ├─ mock/                        MockProvider（png.ts 最小 PNG 编码器、mock-video.ts 内嵌测试片）
│     ├─ seedream/                    火山方舟 Seedream 生图
│     ├─ seedance/                    火山方舟 Seedance 视频（异步任务轮询）
│     └─ elevenlabs/                  ElevenLabs TTS
├─ adapters/                          合成 / 导出 / 外部工具适配层
│  └─ src/
│     ├─ index.ts
│     ├─ types.ts                     RenderPlan / TimelineClipPlan / RenderOptions
│     ├─ ffmpeg/render.ts             renderMp4、writeSrt、probeMedia
│     ├─ jianying/draft.ts            writeJianyingDraft（剪映草稿导出）
│     └─ publish/index.ts             PublishAdapter 接口 + ManualPublishAdapter（二期发布基础）
├─ backend/                           HTTP API + 业务服务 + 队列（Fastify 5 + node:sqlite）
│  └─ src/
│     ├─ main.ts                      入口：加载配置、构建应用、监听
│     ├─ app.ts                       Fastify 装配、统一错误处理、静态托管 canvas/dist + SPA 回退
│     ├─ context.ts                   依赖装配（db / secrets / registry / assets / queue / services）
│     ├─ config.ts                    配置加载（.env、环境变量、数据目录）
│     ├─ errors.ts / ids.ts           AppError、带前缀 ID、时间戳
│     ├─ db/
│     │  ├─ connection.ts             打开数据库、PRAGMA、迁移执行器
│     │  ├─ helpers.ts                行→camelCase 模型、JSON 列解析、按列更新
│     │  ├─ models.ts                 行模型类型
│     │  ├─ migrations/001_init.sql   一期表结构
│     │  └─ repositories/             projects.ts（项目/集）、shots.ts（角色/镜头/Take选用）、
│     │                                canvas.ts（素材/节点/连线/生成记录/Take）、outputs.ts（时间线/导出/发布/Provider配置/设置）
│     ├─ services/
│     │  ├─ asset-store.ts            内容哈希素材存取（去重、落盘、删除）
│     │  ├─ secrets.ts                API Key 存储（环境变量优先，data/secrets.json）
│     │  ├─ graph.ts                  下游计算、标脏、上游输入解析与提示词合成
│     │  ├─ generation-service.ts     节点 → 生成记录（Provider/模型解析、参数组装、校验、重试）
│     │  ├─ queue.ts                  TaskQueue：串行执行生成与导出、进度、取消、重启恢复
│     │  ├─ compose.ts                时间线 → RenderPlan（镜头选用/显式 Take/字幕/时长/警告）
│     │  └─ export-service.ts         执行导出任务（MP4 / 剪映草稿）并回写 exports 与素材库
│     └─ routes/
│        ├─ util.ts                   zod 校验辅助
│        ├─ projects.ts               项目、集、角色卡、镜头、镜头 Take 选用
│        ├─ canvas.ts                 画布读取、节点增删改（含标脏规则）、连线（防环）、运行节点、生成记录
│        ├─ assets.ts                 素材列表/上传/详情/文件流（Range）/标签/删除
│        ├─ outputs.ts                时间线、导出任务、发布记录基础接口
│        └─ settings.ts               Provider 列表/配置/密钥/音色、设置、健康检查
├─ canvas/                            前端（Vite + React 19 + @xyflow/react）
│  ├─ index.html / vite.config.ts
│  └─ src/
│     ├─ main.tsx / App.tsx / router.tsx / styles.css / api.ts / components.tsx
│     ├─ pages/                       ProjectsPage、ProjectPage、AssetsPage、TasksPage、SettingsPage
│     └─ workspace/
│        ├─ WorkspaceContext.tsx      工作台状态：轮询、写操作包装、派生索引（节点/镜头/Take）
│        ├─ ProjectTree.tsx           角色卡 + 分集/镜头树
│        ├─ CanvasEditor.tsx          React Flow 画布、WorkNode、防重叠放置、定位
│        ├─ Inspector.tsx             节点检查器（含角色卡编辑）/ 镜头检查器
│        ├─ TimelineView.tsx          时间线编辑、导出与预览
│        ├─ TaskDock.tsx              画布底部任务栏
│        └─ focus.ts                  「定位节点」事件与待处理状态
├─ scripts/dev.mjs                    同时启动后端 watch 与 Vite
├─ tests/                             schema / graph / providers / compose / adapters / review-fixes / workflow(端到端) + helpers
└─ data/（gitignore）                  运行期数据：lumenrealm.db、assets/、exports/、secrets.json、tmp/
```

### 主要 HTTP API 一览（全部 `/api` 前缀，JSON）

- 项目与分镜：`GET/POST /projects`、`GET/PATCH/DELETE /projects/:id`、`POST /projects/:id/episodes`、`PATCH/DELETE /episodes/:id`、`POST /projects/:id/characters`、`PATCH/DELETE /characters/:id`、`POST/DELETE /characters/:id/assets`、`POST /episodes/:id/shots`、`GET/PATCH/DELETE /shots/:id`
- 画布与生成：`GET /projects/:id/canvas`、`POST /projects/:id/canvas/nodes`、`PATCH/DELETE /canvas/nodes/:id`、`POST /projects/:id/canvas/edges`、`DELETE /canvas/edges/:id`、`POST /canvas/nodes/:id/run`、`GET /generations`、`GET /generations/summary/cost`、`GET /generations/:id`、`POST /generations/:id/cancel|retry`
- 素材：`GET /assets`、`POST /assets/upload`、`GET /assets/:id`、`GET /assets/:id/file`（支持 Range）、`PATCH /assets/:id`、`DELETE /assets/:id`
- 时间线与导出：`GET/POST /projects/:id/compositions`、`GET/PATCH/DELETE /compositions/:id`、`POST /projects/:id/exports`、`GET /exports`、`GET /exports/:id`、`POST /exports/:id/cancel`、`GET/POST /projects/:id/publish-records`
- 设置：`GET /providers`、`PATCH /providers/:id`、`PUT /providers/:id/api-key`、`GET /providers/:id/voices`、`GET/PATCH /settings`、`GET /health`

### 二期扩展点（已预留）

- **MCP 服务**：直接复用 `repositories/*` 与 `services/*`，把项目/集/镜头/节点/生成/导出/素材对象暴露为工具；数据模型无需改动。
- **剧本 → 分镜 → 镜头**：`shots.script_text / notes / characters` 与时间线模型已就绪，可直接加拆解任务（写入 `generations` 同一套记录/费用体系）。
- **改动标脏受影响镜头**：现有 `graph.ts` 的 BFS 标脏 + `shots` 绑定关系可扩展到跨镜头传播。
- **发布**：`publish_records` + `adapters/publish` 接口 + `exports` 成片可直接喂给发布包生成与人工确认页。
- **桌面打包**：`pnpm build && pnpm start` 已是单端口本机服务，Electron/Tauri 只需壳内启动 `backend/src/main.ts` 并指向 `http://127.0.0.1:8787`。
