# 更新日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.1] - 2026-12-17

### Added

- **开源选型与合规文档**：新增 `docs/opensource-choices.md`，记录各层候选项目的许可证核实结果（xyflow MIT 已采用；tldraw / Remotion 自定义许可不引入；Diffusion Studio Core MPL-2.0 不引入；pyJianYingDraft Apache-2.0、social-auto-upload MIT 仅参考未复制代码），并说明参考与复制的边界；新增 `docs/jianying-draft-format.md`，记录剪映草稿字段对齐依据与未覆盖范围。
- **剪映草稿字段对齐**：`draft_content.json` 与 `draft_meta_info.json` 按公开草稿模板补齐字段——顶层模板字段（`config` / `keyframes` / `platform` / `version` 等）、`materials` 全量分组（含 `common_mask`）、视频/图片/音频/文本素材字段、`speed` 素材与片段 `extra_material_refs` 引用、轨道字段（`attribute` / `flag` / `is_default_name`）、片段字段（`clip` / `uniform_scale` / `common_keyframes` 等）、`draft_meta_info.json` 全字段。
- **测试**：新增剪映草稿模板对齐用例，共 35 项。

### Changed

- 剪映草稿不再写自定义字段（`draft_id` / `draft_name` / `extra_info.lumenrealm_generated`），改用模板字段（`id` / `name` / `version` 等）；不再输出空轨道；文本片段 `source_timerange` 为 `null`、素材 `type` 为 `text`。

### Fixed

- **Provider 配置**：修复 `PATCH /api/providers/:id` 对已有配置再次保存报 500（`provider_configs` 主键为 `provider_id`）；只更新 Base URL / 模型列表的新配置不再隐式把 Provider 停用；默认模型校验必须属于该 Provider 的模型列表。
- **素材保护**：仍被产物版本（Take）、角色卡参考图、导出或发布记录引用的素材禁止删除（409 `ASSET_IN_USE`），避免留下悬空引用；未引用素材删除时真正移除磁盘文件。
- **标脏传播**：补齐连线增删、删除节点 / 角色卡、修改节点绑定镜头、角色卡默认音色变化与改名（外观为空时）、删除镜头 / 分集等路径的下游标脏；删除镜头 / 分集时同步清理时间线中的对应片段；`prompt` / `character` 节点不再永久显示「待更新」；API 的节点 `dirty` 统一为布尔值。
- **任务队列**：Provider 忽略取消信号时不再记为成功；产物入库、Take 追加、状态与节点更新放在同一事务，避免失败留下半成品；`whenIdle` 覆盖期间新排入的任务。
- **Provider**：请求超时与取消覆盖响应体读取阶段；ElevenLabs `wav` 输出补标准 WAV 头且不再把请求 seed 当作实际 seed；Seedream 按文件头识别 PNG/JPEG/WebP 并拒绝不支持参考图的模型；Seedance 轮询严格受超时上限约束。
- **合成导出**：ffmpeg 日志与 stderr 写入导出的 `log` / `error_message`；中间目录在成功、失败、取消后都会清理；剪映草稿导出支持取消且改为异步拷贝；SRT 字幕清理空行与花括号；显式指定的时间线 Take 失效或类型不符时给出警告并忽略，不回落到镜头选择。
- **接口校验与安全**：生成参数（宽高、张数、时长、分辨率、seed、语速等）做边界校验；时间线片段、镜头角色、节点引用、发布记录校验存在性、类型与项目归属；非法 `limit` / `offset` 返回 400；不存在的任务取消返回 404；上传拒绝 HTML/JS 并把类型识别改为扩展名优先；素材文件响应加 `nosniff`，非内联安全类型按附件下载并带沙箱 CSP；多段 Range 回退为完整 200；500 响应不再回显底层错误信息；监听非回环地址时启动告警。
- **前端**：检查器未显式选择 Provider 时跟随全局默认模型，不再保存成 `mock`；时间线连续编辑按顺序串行提交，避免互相覆盖；轮询只接受最新响应；拖拽节点在服务端确认前不被旧快照弹回；镜头选用但节点已删除的 Take 也能正确预览；「保存并运行」在节点已有进行中任务时禁用；「新建时间线」创建空白时间线并切换过去。
- **测试**：新增适配器测试与独立审查回归测试（叠加剪映草稿对齐用例后共 35 项）。

## [0.1.0] - 2026-12-16

首个开源版本（一期）。

### Added

- **画布工作台**：无限画布（React Flow）与 5 类节点（角色卡引用 / 提示词 / 生图 / 生视频 / 配音），支持连线、拖拽保存、MiniMap、节点定位。
- **项目树与分镜**：项目 / 集 / 镜头 / 角色卡，镜头检查器可填画面提示词、台词、字幕、时长并绑定出场角色。
- **Provider 抽象**：`GenerationProvider` 统一接口；内置 `mock`（离线演示）、`seedream`（火山方舟生图）、`seedance`（火山方舟图/文生视频）、`elevenlabs`（TTS），支持按节点/默认模型切换、模型列表 JSON 覆盖、费用与 seed 记录。
- **版本与依赖传播**：Take 只追加不覆盖；改上游、改参数或切换版本会把下游标脏为「待更新」并**不自动重跑**，由用户手动重新生成。
- **素材库**：按 sha256 内容哈希寻址存储、去重；标签、搜索、上传、下载、删除。
- **任务队列与费用**：单进程串行队列，支持取消、失败重试、中断恢复；任务页展示累计/今日费用与生成记录详情（提示词、参数、输入快照、错误）。
- **时间线合成与导出**：从分镜生成时间线、调整片段；FFmpeg 渲染导出 MP4（含中文烧录字幕、配音补齐/裁剪），并可导出剪映草稿（`draft_content.json` + 素材）。
- **测试与文档**：23 项测试（schema / graph / providers / compose / workflow 端到端）；`docs/architecture.md` 架构设计文档与 `README.md` 使用说明。

### Engineering

- TypeScript 全量 `strict` + `tsc --noEmit` 类型检查；GitHub Actions CI（typecheck / test / build）。
- Issue 模板、PR 模板、贡献指南（`CONTRIBUTING.md`）、安全策略（`SECURITY.md`）、`.editorconfig`。
- 以 [MIT License](./LICENSE) 开源；清理本机私有路径与个人配置说明。

[0.1.1]: https://github.com/LuZhong-Li/lumenrealm-workbench/releases/tag/v0.1.1
[0.1.0]: https://github.com/LuZhong-Li/lumenrealm-workbench/releases/tag/v0.1.0
