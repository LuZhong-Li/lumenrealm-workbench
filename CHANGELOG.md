# 更新日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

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

[0.1.0]: https://github.com/LuZhong-Li/lumenrealm-workbench/releases/tag/v0.1.0
