# 项目状态交接｜2026-12-15

本文件是跨分支快速交接页；详细实现进度分别由 Core 与 Satellite README 维护。main 的 HEAD 会因本文件更新而变化，因此不在此重复固定其自身 SHA。

## 分支基准

| 分支 | 已知 HEAD | 职责 |
|---|---|---|
| `main` | 当前默认分支；以 GitHub 分支引用为准 | 项目宪章与治理 |
| `core/main` | `40e5b9317ed159ffb0ddf43450f81b9ee5143a44` | Core 中枢 |
| `satellite/main` | `085653daaae416537570d013cf57becc9f0a2f18` | Satellite 终端 |

旧分支尚未清理；PR #9 仍引用 `feature/v0.8.2-tts-interruption-race` 与 `ci-base/request-correlation-2026-12-13`，不得删除这些引用分支。

## Core 当前状态

- M8.1 Memory HTTP API 与设备 Memory Scopes 已完成并部署。
- 生产容器 `guifen-core` 当前记录为 running/healthy。
- 已部署镜像：`ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`。
- Identity v1 仍为 review，未激活。
- Memory deletion ledger 验证通过：sequence=1，checkpointSequence=1，pendingReleaseIntents=0。
- 当前验收时尚无配对设备、Memory 条目和 sources。
- 下一步：Identity 审查；受控设备配对与最小 Scope；Memory API 端到端验收。

## Satellite 当前状态

- 阶段 8.5 已由用户完成设备验收，长语音 ASR 上传失败已解决。
- 阶段 9.1 播报期间有效插话判定已完成代码、自动化和当前设备验收。
- 阶段 9.2 语音轮次/FIFO/requestId 工作由 PR #9 承载，仍需设备校准与验收。
- 当前主语音链路仍为 ConversationController → NestorAdapter → Nestor。
- CoreChatPanel 是独立 Core 文本测试面板，不代表主语音链路已经迁移。
- Nestor 0.7.0 为 legacy-uncorrelated，不支持严格 requestId 关联。

## CI 验证

- Satellite 当前主线验证：GitHub Actions run `49572748687`，架构边界检查、单元测试、TypeScript 与生产构建全部成功。
- Core 当前主线验证：GitHub Actions run `49572921872`，依赖安装、安全审计、测试、Docker 构建和容器持久化 Smoke Test 全部成功。
- 迁移期间，旧版 main Docker 工作流曾在文档提交时误触发；后续构建失败于旧应用 Dockerfile 的 `npm install` 步骤，未完成镜像推送。工作流现已限制到 `satellite/main` 的应用文件变更，治理文档提交不再触发应用镜像构建。

## 本轮治理动作

- 三份 README 原始长文已分别归档到各自分支的 `docs/archive/`。
- `main` 改为项目宪章入口；Core 与 Satellite README 改为各自开发线入口。
- GitHub Actions 应分别监听 `core/main` 与 `satellite/main`；治理分支文档提交不构建应用镜像。
- 默认分支仍为 `main`；本轮不执行默认分支切换、旧分支删除、PR 合并或 Release 创建。

## 每次交接必须更新

- 当前阶段与目标
- 最近完成的提交及 SHA
- 代码状态、CI 状态、镜像 Tag/Digest、生产部署状态
- 用户真实设备验收的设备/浏览器/测试范围
- 未解决问题与风险
- 下一步和回滚/兼容方案
