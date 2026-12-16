# 参与贡献（Contributing）

感谢你对 Lumenrealm 工作台感兴趣！无论是修 Bug、加功能、补文档还是完善 Provider，都欢迎。

## 开始之前

- 先搜索已有 [Issues](https://github.com/LuZhong-Li/lumenrealm-workbench/issues) 与 [Pull Requests](https://github.com/LuZhong-Li/lumenrealm-workbench/pulls)，避免重复。
- 较大的改动（新模块、数据结构调整、新 Provider 协议）建议先开 Issue 对齐方案，再动手写代码。
- 参与本项目即表示你同意以 [MIT License](./LICENSE) 授权你的贡献。

## 本地开发

环境要求见 [README](./README.md#环境要求)（Node.js ≥ 22.13、pnpm ≥ 10、ffmpeg/ffprobe）。

```powershell
pnpm install
pnpm dev          # 后端 :8787（热重载）+ Vite 前端 :5173
pnpm typecheck    # tsc --noEmit
pnpm test         # 23 项测试（含 ffmpeg 端到端）
pnpm build        # 构建前端到 canvas/dist
```

- 全程不需要真实 API Key：Mock Provider 可以离线走完主流程。
- 需要真实厂商联调时，在「设置」页填写 Key（写入 `data/secrets.json`，已被 `.gitignore` 忽略）或通过环境变量注入。

## 代码约定

- **语言**：TypeScript（ESM，`strict`），前端 React 19 函数组件 + hooks，后端 Fastify + `node:sqlite`。
- **分层**：后端只依赖 `GenerationProvider` 接口与 `RenderPlan`，不要直接依赖具体厂商；新厂商放 `providers/src/<id>/` 并在 `providers/src/index.ts` 注册；渲染/导出差异放 `adapters/`。
- **不改业务约束**：节点改上游/切版本只标脏下游、不自动重跑；Take 只追加不覆盖；密钥不落库、不提交。
- **格式**：2 空格缩进、LF 行尾（`.cmd`/`.bat` 为 CRLF，见 `.gitattributes`）；提交前请确保 `pnpm typecheck` 与 `pnpm test` 均通过。
- **注释与文档**：以中文为主；对外接口、表结构变化同步更新 `docs/architecture.md` 与 `README.md`。

## 提交信息

采用 Conventional Commits 风格，标题用中文即可：

```
feat: 新增 Flux 生图 Provider
fix: 修复时间线空片段导致的导出失败
docs: 补充 Provider 接入说明
chore: 升级依赖
```

正文说明**为什么**这么改、影响范围与验证方式；涉及界面改动建议附截图。

## 新增一个 Provider

1. 新建 `providers/src/<id>/index.ts`，实现 `GenerationProvider`（参见 `providers/src/types.ts` 与现有 `seedream` / `seedance` / `elevenlabs`）。
2. 在 `providers/src/index.ts` 导出并注册（id、类型、默认模型、Key 环境变量 `LUMEN_<ID>_API_KEY`、文档链接）。
3. 在 `tests/providers.test.ts` 用假 `fetch` 补充契约测试（请求结构、错误映射、费用与 seed）。
4. 更新 `README.md` 的 Provider 表格与本文件的说明。

## 提交 Pull Request

1. Fork 仓库并从 `main` 拉分支：`feat/xxx`、`fix/xxx`、`docs/xxx`。
2. 只改必要范围，一个 PR 解决一件事。
3. 填写 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md) 中的自检清单。
4. 等待 CI（typecheck / test / build）通过后由维护者审阅合并。

## 安全与隐私

- **绝不提交**：真实 API Key、`data/` 目录、带个人信息的路径或截图、服务器地址与账号。
- 发现安全漏洞请勿公开提 Issue，按 [SECURITY.md](./SECURITY.md) 私密报告。
