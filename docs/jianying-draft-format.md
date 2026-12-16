# 剪映草稿格式说明（JianYing Draft）

`adapters/src/jianying/draft.ts` 导出的剪映草稿由 `draft_content.json`（草稿内容）、`draft_meta_info.json`（草稿元信息）与 `materials/`（拷贝的素材文件）组成。

## 字段对齐依据

- 参考项目：[GuanYixuan/pyJianYingDraft](https://github.com/GuanYixuan/pyJianYingDraft)（Apache-2.0）
- 核实日期：2026-12-17
- 参考的公开文件（只读取字段名称与层级，未复制其代码）：
  - `pyJianYingDraft/assets/draft_content_template.json`
  - `pyJianYingDraft/assets/draft_meta_info.json`
  - `pyJianYingDraft/local_materials.py`（VideoMaterial / AudioMaterial 导出字段）
  - `pyJianYingDraft/text_segment.py`（文本素材 `export_material` 字段）
  - `pyJianYingDraft/segment.py`（片段公共字段、`clip`、`speed`）
  - `pyJianYingDraft/script_material.py` / `track.py`（materials 全量分组、轨道字段）

## 已覆盖的映射

| 剪映概念 | 本项目来源 | 输出位置 |
|----------|-----------|----------|
| 草稿 | `RenderPlan.projectName / width / height / fps` | `draft_content.json`（`canvas_config` / `fps` / `name` / `id` / `version` 等模板字段）、`draft_meta_info.json`（`draft_id` / `draft_name` / `draft_fold_path` / `tm_duration` 等） |
| 时间线片段（视频/图片） | `RenderPlan.clips[].videoPath / imagePath` | `materials.videos[]`（`type: video` 或 `photo`）、`tracks[type=video].segments[]` |
| 配音 | `RenderPlan.clips[].audioPath` | `materials.audios[]`（`type: extract_music`）、`tracks[type=audio].segments[]` |
| 字幕 | `RenderPlan.clips[].subtitleText` | `materials.texts[]`（`content` 为含 `styles` 的 JSON 字符串）、`tracks[type=text].segments[]` |
| 变速（恒速 1.0） | 全部媒体片段 | `materials.speeds[]`，片段 `extra_material_refs` 引用对应 `speed.id` |
| 素材文件 | `RenderPlan.clips[]` 引用的素材路径 | 拷贝到 `<草稿目录>/materials/<序号>_<原文件名>` |

### 关键字段取值

- `canvas_config`: `{ width, height, ratio: "original" }`
- `duration` / `target_timerange` / `source_timerange`（微秒）：由片段 `durationMs * 1000` 顺序累加
- `render_index`：等于所属轨道在 `tracks` 中的下标（video → audio → text；文本轨最后，保证字幕覆盖在画面之上）
- 只输出含片段的轨道；空轨道不输出（没有片段的类型不会生成对应轨道）
- 媒体片段：`clip`（alpha / flip / rotation / scale / transform）、`uniform_scale: {on:true,value:1.0}`、`speed: 1.0`、`volume: 1.0`、`is_tone_modify: false`
- 文本片段：`source_timerange: null`，`material.type: "text"`，`alignment: 1`（居中），`check_flag: 7`，`content.styles[0]` 含 `range: [0, 文本长度]`、`size: 8.0`、白色实心填充
- `draft_meta_info.json` 的 `draft_materials` 输出 `type: 0/1/2/3/6/7/8` 的空分组

### 模板常量（来自参考模板快照）

| 字段 | 值 |
|------|----|
| `version` | `360000` |
| `new_version` | `"110.0.0"` |
| `platform` / `last_modified_platform` | `{ app_id: 3704, app_source: "lv", app_version: "5.9.0", os: "windows" }` |
| `source` | `"default"` |

这些常量与剪映版本相关，若目标客户端版本变化导致无法导入，可调整常量或改用 MP4 成片；本项目未在真实剪映客户端内做导入验证。

## 未覆盖 / 不做承诺

- 特效、滤镜、动画、转场、蒙版、关键帧、文字气泡/花字、字体文件、音频淡入淡出、音量包络
- 复杂多轨编排（一个片段的精确裁切 `source_timerange.start` 非 0、变速非 1.0、缩放/位移非默认）
- 草稿封面（`draft_cover` 留空）、剪映草稿草稿箱注册/自动打开
- 不同剪映版本（Windows / macOS / 手机版）字段差异

## 验收与测试

- `tests/adapters.test.ts` 覆盖：草稿可取消、正常生成、模板字段对齐（顶层 / materials 全量分组 / 素材字段 / 轨道 / 片段 / `speed` 引用 / `draft_meta_info.json`）
- `tests/workflow.test.ts`：Mock Provider 主流程导出 `jianying_draft` 并校验 `draft_content.json` 关键字段
- 手工验收：导出后在剪映「本地草稿」目录查看（或直接用导出的 MP4 成片）
