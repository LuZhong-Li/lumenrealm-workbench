# 开源选型核实记录（Open Source Choices）

本文记录各层候选开源项目的许可证核实结果、采用/不采用结论以及在本仓库的落地位置。

- 核实日期：**2026-12-17**
- 核实方式：GitHub REST API（仓库元数据 / `license.spdx_id` / 最近 push 时间）+ 直接读取各仓库 `LICENSE` / `LICENSE.md` 原文
- 注意：星标数、活跃时间等只是核实当日快照，会随时间变化；许可证以各项目仓库原文为准。本文不构成法律意见。

## 总览

| 层级 | 候选 / 参考项目 | 许可证（核实结果） | 结论 | 本项目落地 |
|------|------------------|--------------------|------|------------|
| 画布 | [xyflow/xyflow](https://github.com/xyflow/xyflow)（React Flow） | **MIT** | ✅ 已采用 | 前端依赖 `@xyflow/react`：自定义节点、连线语义、`canvas/src/workspace/CanvasEditor.tsx` |
| 画布 | [tldraw/tldraw](https://github.com/tldraw/tldraw) | **tldraw License**（非 OSI：仅开发环境免费，生产环境需商业授权；禁止移除 License Key、禁止以替代协议发布等） | ❌ 不采用 | 不替换 React Flow，不引入其代码/依赖 |
| 合成导出 | FFmpeg / ffprobe（外部命令行程序） | 以用户所选构建为准（FFmpeg 项目本身为 LGPL/GPL 系，具体看编译选项） | ✅ 已采用（外部依赖，不由仓库分发） | `adapters/src/ffmpeg/render.ts`：逐片段渲染 + concat、字幕烧录 |
| 合成导出 | [remotion-dev/remotion](https://github.com/remotion-dev/remotion) | **Remotion License**（非 OSI：个人 / ≤3 名员工公司 / 非营利等免费，超过需付费公司授权；禁止再分发衍生许可） | ❌ 不引入依赖 | 保持 FFmpeg 管线；不复制其代码 |
| 合成导出 | [diffusionstudio/core](https://github.com/diffusionstudio/core) | **MPL-2.0**（文件级弱 copyleft） | ❌ 本期不采用（仅记录备选） | 不引入；后续若引入需逐文件保留 MPL 声明并评估其浏览器合成路线 |
| 外部精修出口 | [GuanYixuan/pyJianYingDraft](https://github.com/GuanYixuan/pyJianYingDraft) | **Apache-2.0** | 📖 仅参考字段结构，未复制代码 | 自研 `adapters/src/jianying/draft.ts` 按其公开草稿模板对齐字段，见 [jianying-draft-format.md](./jianying-draft-format.md) |
| 数据存储 | SQLite（Node 内置 `node:sqlite`）+ 本地内容哈希素材 | 运行时内置模块，无额外第三方项目 | ✅ 已采用 | `backend/src/db/`、`backend/src/services/asset-store.ts` |
| 任务队列 | 自研单进程串行队列 + 本地服务 + Web UI | 本项目自研 | ✅ 已采用 | `backend/src/services/queue.ts`、`canvas/src/workspace/TaskDock.tsx` |
| 发布适配 | [dreammis/social-auto-upload](https://github.com/dreammis/social-auto-upload) | **MIT** | 📖 仅参考平台适配思路，未引入代码 | 目前仅 `publish_records` 表 + `adapters/src/publish` 接口；平台适配器与人工确认页留待下一批 |
| 模型 Provider | 自研统一 `GenerationProvider` 接口 | 本项目自研 | ✅ 接口已落地，厂商覆盖按需扩展 | `providers/src/types.ts`、`providers/src/registry.ts`；已实现 mock / seedream / seedance / elevenlabs |

## 核实明细（2026-12-17 快照）

| 仓库 | 星标数（快照） | 最近 push | license 字段 | 许可证原文要点 |
|------|----------------|-----------|--------------|----------------|
| `xyflow/xyflow` | ≈ 39.4k | 2026-12-10 | `MIT` | MIT |
| `tldraw/tldraw` | ≈ 51.9k | 2026-12-14 | `NOASSERTION`（Other） | `LICENSE.md`：允许开发环境使用、修改；**不得用于 Production Environment**；生产需商业授权；不得移除 License Key / 版权声明；不得以替代性许可证发布 |
| `remotion-dev/remotion` | ≈ 79.8k | 2026-12-16 | `NOASSERTION`（Other） | `LICENSE.md`：个人、≤3 名员工公司、非营利/公益组织、评估阶段可免费使用（含商用创作视频）；更大规模的营利组织需 Company License；禁止为出售/转授权而复制或修改 Remotion 代码 |
| `diffusionstudio/core` | ≈ 1.3k | 2025-11-18 | `MPL-2.0` | MPL-2.0（文件级 copyleft） |
| `GuanYixuan/pyJianYingDraft` | ≈ 5.3k | 2026-10-14 | `Apache-2.0` | Apache License 2.0 |
| `dreammis/social-auto-upload` | ≈ 17.6k | 2026-11-27 | `MIT` | MIT |

## 合规说明

1. **未包含受限代码**：本仓库不包含 tldraw、Remotion、Diffusion Studio Core 的源码或依赖，也不包含 pyJianYingDraft、social-auto-upload 的源码。仅：
   - 使用 MIT 许可的 `@xyflow/react` 作为 npm 依赖；
   - 参考 pyJianYingDraft 公开的草稿 JSON 模板字段名称与层级，自研实现剪映草稿写入（见下方「参考与复制」）；
   - 参考社会自动上传类工具的平台适配思路，未复制实现。
2. **参考与复制**：参考公开数据格式字段名称不等同于复制 Apache-2.0 代码；若未来需要直接复制 pyJianYingDraft / social-auto-upload 的代码片段，必须保留对应许可证与版权声明（Apache-2.0 还需在 NOTICE 中注明），并重新检查与本项目 MIT 的兼容性。
3. **FFmpeg**：本项目不内嵌或分发 ffmpeg/ffprobe 二进制，仅通过命令行调用用户自行安装的版本；其许可证以用户所用构建为准（参见 FFmpeg 官方文档）。
4. **npm 依赖**：`package.json` 中各依赖的许可证以对应包自身声明为准，均属其各自作者版权。
5. **上游/二开来源**：本仓库内没有上游项目源码、版权声明或许可证痕迹。若后续确认本项目基于某上游项目二次开发，应在 README / NOTICE / LICENSE 中补注出处，并在上游为 GPL/AGPL 等强 copyleft 协议时重新评估当前 MIT 声明是否兼容。

## 已知限制与后续

- **发布适配**：基于 `publish_records` 与 `adapters/src/publish` 做平台元数据校验、发布包生成与人工确认页，不做真实自动登录/上传（平台账号与风控风险）。下一批优先处理。
- **Provider 扩展**（Flux / Kling / Veo / 豆包 / MiniMax 等）：先核实对应服务商官方接口文档版本与字段，再逐个实现；无真实 Key 时只能做本地契约（假 fetch）测试，不能视为真实联网验证。本批暂缓，不凭记忆编造字段。
- **Diffusion Studio Core / Remotion**：如将来需要复杂动态图形合成，可评估为可选外部适配器，但需先解决其许可证约束（尤其 Remotion 的公司授权与 tldraw 的生产环境授权）。
