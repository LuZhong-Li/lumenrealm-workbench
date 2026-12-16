# Lumenrealm 工作台（一期）

[![CI](https://github.com/LuZhong-Li/lumenrealm-workbench/actions/workflows/ci.yml/badge.svg)](https://github.com/LuZhong-Li/lumenrealm-workbench/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.13-5FA04E.svg)](https://nodejs.org/)

> 本机运行、纯 API 驱动、以无限画布为主界面的开源 AI 视频生成工作台。默认单人本地使用，接口按可产品化预留（Provider / Adapter 分层、SQLite 持久化、HTTP API）。

当前版本（v0.2）：**画布 + 项目树（集/镜头）+ 角色卡 + 生图 / 图·文生视频 / 配音 + 素材库 + 任务队列与费用记录 + 时间线合成导出 MP4 / 剪映草稿 + 一键示例项目 + 发布包生成与人工确认（半自动发布）**。

---

## 环境要求

| 依赖 | 版本 | 说明 |
|------|------|------|
| Node.js | ≥ 22.13 | 使用内置 `node:sqlite`，无需编译原生模块；已在 Node 22.23 / 24.22 验证 |
| pnpm | ≥ 10 | 依赖管理（推荐使用 pnpm 执行脚本） |
| ffmpeg / ffprobe | 任意较新版本 | 合成与导出使用；需在 PATH 中，或在「设置」页 / `.env` 指定路径 |

## 快速开始

```powershell
pnpm install
pnpm build        # 构建前端到 canvas/dist
pnpm start        # 启动后端并托管前端：http://127.0.0.1:8787
```

也可以直接双击桌面快捷方式「Lumenrealm 工作台」：它调用 `scripts/start-workbench.cmd`（服务未运行时最小化启动后端并等就绪后打开浏览器；已在运行时直接打开；关闭最小化的服务窗口即停止；前端产物缺失时会先自动构建）。图标由 `node scripts/make-icon.mjs` 生成到 `scripts/lumenrealm.ico`。

## 三分钟上手（初产品体验路径）

1. 打开 http://127.0.0.1:8787 → 点「✨ 一键示例项目」：自动创建「示例 · 霓虹夜行」（角色卡 + 2 个镜头 + 画布 8 节点 4 连线 + 时间线），用内置 Mock 离线顺序生成并导出一版 MP4，完成后直接落在「时间线」。
2. 「时间线」查看成片：每个导出任务可「⤓ 下载成片」；点「发布此成片 →」跳到「发布」页并预选该导出。
3. 「发布」页：选择平台（通用 / 抖音 / 小红书 / 视频号 / B 站，均为本地经验预设）、填标题 / 文案 / 标签 / 账号备注，选择封面（或生成发布包时尝试从成片抽帧）；查看发布前检查（错误阻止、提醒提示）。
4. 点「生成发布包」→ 在 `data/publish/<记录id>/` 生成 video / cover / publish.json / 文案.txt / 发布检查清单.txt；在页面里逐个下载 / 查看或一键复制文案。
5. 人工上传到平台后，回到这里点「✓ 我已在平台发布，确认完成」（可填作品链接）；也可标记待确认 / 失败 / 取消 / 重开 / 删除草稿。发布流程**不登录任何平台、不自动上传**。

开发模式（后端热重载 + Vite 前端代理 `/api`）：

```powershell
pnpm dev          # 后端 http://127.0.0.1:8787 ，前端 http://localhost:5173
```

> 如果 `pnpm` 不在 PATH 中，可改用 `npx pnpm`，或直接运行 `node_modules/.bin` 下的对应命令。

打开页面后无需任何 API Key：内置 **Mock Provider（离线）** 可以完整跑通「角色卡 → 分镜 → 生图 → 生视频 → 配音字幕 → 成片导出」。接入真实模型时，到「设置」页填写对应 Provider 的 API Key 并在节点或默认模型里切换即可。

## 项目结构

```
├─ canvas/             前端（React 19 + Vite + @xyflow/react）：项目列表 / 工作台（画布 / 时间线 / 发布）/ 素材库 / 任务队列 / 设置
├─ backend/            后端（Fastify + node:sqlite）：REST API、SQLite 迁移与仓储、任务队列、素材存储、合成与导出服务
├─ providers/          Provider 实现（统一 GenerationProvider 接口）：mock / seedream / seedance / elevenlabs
├─ adapters/           渲染与输出适配：ffmpeg 合成、剪映草稿、发布包适配（平台预设 / 元数据检查 / 打包）
├─ tests/              单元测试 + 端到端验收（node:test + tsx）
├─ scripts/            开发启动、Windows 启动快捷方式脚本与图标生成
├─ docs/                架构设计（architecture.md）、开源选型核实（opensource-choices.md）、剪映草稿字段说明（jianying-draft-format.md）
└─ data/               运行期数据（已 gitignore）：SQLite、素材、导出、密钥
```

更详细的设计说明见 [`docs/architecture.md`](./docs/architecture.md)。

## 一期验收路径（界面操作）

1. 首页「＋ 新建项目」→ 进入工作台（默认 16:9 · 1920×1080 · 24fps）。
2. 左侧「分集与镜头」添加一集 →「＋镜头」→ 在右侧检查器填写画面提示词、台词、字幕、时长并保存。
3. 左侧「角色卡」→「＋ 角色」：填写姓名、外观提示词、默认音色（如 `mock-female`）。画布上出现引用该角色卡的节点。
4. 在镜头检查器点「＋生图」「＋生视频」「＋配音」，或在画布左上角添加「提示词」节点；从节点右侧圆点拖到下游节点左侧圆点连线（也可在右侧检查器的「上游输入」确认连接）。
5. 在节点或检查器点「▶ 保存并运行」：任务进入底部任务栏 → 完成后节点显示当前产物与版本；每次生成都写入 `generations`（提示词、模型、参数、seed、费用）。
6. 修改生成节点的提示词/参数：该节点及下游变为「待更新」（橙色）；修改提示词/角色卡、增删连线、切换产物版本、删除上游等只标脏下游生成节点。**都不会自动重跑**，需要手动点「重新生成」。
7. 生成产物会自动成为绑定镜头的选用 Take（已选用的尊重你的选择；可在镜头检查器的「镜头选用的产物」中改选）。
8. 顶部切到「时间线」→「从分镜生成时间线」→ 检查片段（画面、配音、字幕、时长、顺序）→「🎬 导出 MP4 成片」或「✂ 导出剪映草稿」。完成后可在时间线页预览成片并看到导出路径。
9. 右上角或左侧导航可进入「素材库」「任务队列」「设置」页面。

## 配置

复制 `.env.example` 为 `.env`，或在「设置」页修改（后者写入数据库 `app_settings` / `provider_configs`）。

| 环境变量 | 说明 | 默认 |
|----------|------|------|
| `LUMEN_DATA_DIR` | 数据目录 | `<仓库>/data` |
| `LUMEN_PORT` / `LUMEN_HOST` | 后端监听 | `8787` / `127.0.0.1` |
| `LUMEN_FFMPEG_PATH` | ffmpeg 路径 | `ffmpeg`（PATH） |
| `LUMEN_FFPROBE_PATH` | ffprobe 路径 | 随 ffmpeg 目录推断 |
| `LUMEN_<ID>_API_KEY` | 各 Provider 密钥，如 `LUMEN_SEEDREAM_API_KEY`、`LUMEN_SEEDANCE_API_KEY`、`LUMEN_ELEVENLABS_API_KEY` | — |

密钥优先级：环境变量 > 设置页保存到 `data/secrets.json`（已在 `.gitignore` 中）。

### 内置 Provider

| id | 类型 | 说明 |
|----|------|------|
| `mock` | image / video / tts | 离线演示：PNG 渐变图（可复现）、1.5s 测试 MP4、正弦波 WAV。零费用 |
| `seedream` | image | 火山方舟 Seedream（`POST /images/generations`），支持参考图 |
| `seedance` | video | 火山方舟 Seedance（异步任务 + 轮询 + 下载），支持首帧/参考图 |
| `elevenlabs` | tts | ElevenLabs（`POST /v1/text-to-speech/{voice_id}`）；`wav` 格式会为裸 PCM 补上标准 WAV 头 |

> 模型 ID 与价格常量会随厂商版本变化：可在「设置」页用 JSON 覆盖模型列表，费用为估算值并写入生成记录的 `cost_note`（以官方账单为准）。新增厂商（Flux、Kling、Veo、豆包、MiniMax 等）只需实现 `GenerationProvider` 并在 `providers/src/index.ts` 注册。

## 数据目录

```
data/
├─ lumenrealm.db             SQLite（WAL），所有业务数据
├─ assets/ab/cd/<sha256>.<ext>  素材文件（按内容哈希寻址，自动去重，上传/生成/导出共用）
├─ exports/<export_id>/...   导出成片与剪映草稿（素材库同时保留一份成片）
├─ secrets.json              Provider API Key（明文存储于本机，已被 .gitignore 忽略，勿提交）
└─ tmp/
```

> `data/` 已被 `.gitignore` 忽略，首次启动会自动建库建表；删除 `data/` 目录即可彻底重置。

## 测试与检查

```powershell
pnpm typecheck     # tsc --noEmit（后端 + providers + adapters + 前端）
pnpm test          # 全部 39 项：schema / graph / providers / compose / adapters / review-fixes / publish / demo / workflow(端到端验收)
pnpm test:unit     # 单元测试（不依赖 ffmpeg）
pnpm test:e2e      # 端到端：一键示例项目 + Mock 走完验收流程 + 真实 ffmpeg 导出 MP4 与剪映草稿
```

- `tests/schema.test.ts`：迁移、外键级联、CHECK/UNIQUE 约束、连线约束
- `tests/graph.test.ts`：下游计算、标脏传播、不自动重跑、上游输入解析（文本/角色外观/参考图/首帧）
- `tests/providers.test.ts`：Mock 产物有效性；Seedream / Seedance / ElevenLabs 以假 fetch 验证请求结构、错误映射、费用与 seed；响应体阶段的超时/取消、wav 头、图片格式嗅探
- `tests/compose.test.ts`：时间线解析（视频优先/图片回落、显式 Take、字幕回落、失效/错类型显式 Take 警告、缺失跳过、空时间线报错）
- `tests/adapters.test.ts`：字幕 SRT 清理、剪映草稿生成与取消、草稿字段对齐（顶层模板 / materials 全量分组 / 素材 / 轨道 / 片段引用 / draft_meta_info）
- `tests/review-fixes.test.ts`：独立审查回归（Provider 配置二次保存/默认启用/默认模型归属、素材删除保护与上传/文件响应安全、各路径标脏传播、参数边界、引用归属与 404/400 语义）
- `tests/publish.test.ts`：发布流程（编辑校验 → 生成发布包含缺封面警告/补选封面 → 状态机 draft / package_ready / awaiting_confirm / published / failed / canceled / reopen → 关联导出解析与项目删除清理发布包）
- `tests/demo.test.ts`：一键示例项目（Mock 自动生成 6 步 + 导出 1 步全成功、画布节点/连线、时间线与成片；autoRun=false 仅建结构）
- `tests/workflow.test.ts`：一期验收主流程（角色卡 → 分镜 → 生图 → 生视频 → 配音 → 合成 → MP4/剪映草稿导出 → 失败重试 → 取消/中断恢复）

## 一期范围与已知限制

- 真实厂商 API 按官方请求结构实现并仅以契约测试（假 fetch）验证，未做真实联网调用验证。
- 剪映草稿字段结构参照 pyJianYingDraft 公开草稿模板对齐（见 [`docs/jianying-draft-format.md`](./docs/jianying-draft-format.md)），但未在真实剪映客户端内验证；不含特效/滤镜/动画/转场/关键帧/字体文件；不同剪映版本可能需微调，识别失败时可直接使用 MP4 成片。
- Mock 生视频是 320×180 的 1.5s 测试片，仅用于离线演示；导出时会放大到项目分辨率。
- 片段转场字段 `transition` 已保留，一期仅实现硬切（`cut`）。
- 视频片段自带音轨不参与合成（音轨只来自配音 Take；无配音则铺静音）。
- 发布为**半自动**：本地生成发布包（视频 / 封面 / publish.json / 文案 / 检查清单）并在应用内人工确认已发布；**不登录平台、不保存账号凭据、不自动上传**。平台字数/标签数量等为本地可调整的经验预设，非平台官方实时规则。真实平台自动上传与发布适配留待后续。
- MCP 服务在二期开放；当前所有对象已通过 HTTP API 暴露，表结构与接口按产品化预留（无计费/多租户/权限）。
- 素材仍被产物版本、角色卡、导出或发布记录引用时不能删除（返回 409 `ASSET_IN_USE`），需先解除引用；未引用的素材删除时会一并移除磁盘文件。
- 取消生成任务只会停止本地等待与后续流程：对 Seedance 这类异步任务，上游可能仍在执行并计费，需到厂商控制台确认。
- 上传文件按扩展名识别类型并拒绝 HTML/JS 等可执行类型；非图片/音视频/字幕类型（如 SVG）以附件方式下载并带沙箱 CSP。
- 后端只监听回环地址；若通过 `LUMEN_HOST` 改成局域网地址，API 没有鉴权，启动时会给出警告，请自行评估风险。

## 参与贡献

欢迎提交 Issue 和 Pull Request！开始前请阅读 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。请注意**不要提交任何 API Key、`data/` 目录内容或本机私有路径**；安全问题请走 [私密报告通道](SECURITY.md)。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。你可以自由使用、修改、分发，包括商业用途，但请保留版权声明与许可声明。

## 致谢

- 开源选型与许可证核实记录见 [`docs/opensource-choices.md`](./docs/opensource-choices.md)：
  - 画布采用 MIT 许可的 [React Flow / xyflow](https://github.com/xyflow/xyflow)（`@xyflow/react`）；
  - 合成导出基于外部 FFmpeg，未引入 Remotion / tldraw / Diffusion Studio Core 等受限许可项目；
  - 剪映草稿字段结构参考 [pyJianYingDraft](https://github.com/GuanYixuan/pyJianYingDraft)（Apache-2.0）的公开模板，未复制其代码；
  - 发布适配思路参考 [social-auto-upload](https://github.com/dreammis/social-auto-upload)（MIT），未引入代码。
- 感谢所有为本项目提交 Issue、建议与 PR 的贡献者。
- 本项目使用的开源依赖（React、React Flow、Vite、Fastify、Zod、tsx 等）版权归各自作者所有，详见 `package.json` 与 [pnpm-lock.yaml](./pnpm-lock.yaml)，许可证以各包自身声明为准。
