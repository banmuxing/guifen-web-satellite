# 项目状态交接｜2026-12-15

本文件是跨分支快速交接页；详细实现进度分别由 Core 与 Satellite README 维护。main 的 HEAD 会因本文件更新而变化，因此不在此重复固定其自身 SHA。

## 分支基准

| 分支 | 已知 HEAD | 职责 |
|---|---|---|
| `main` | 当前默认分支；以 GitHub 分支引用为准 | 项目宪章与治理 |
| `core/main` | `8a4efe4f93ff38e714f0f4776b16f03fd6532ff2` | Core 中枢 |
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
- 迁移最早期的归档提交曾触发一次旧 main 工作流成功发布：标签 `latest` / `sha-5881f99`，digest `sha256:b9acccc6bf788fe4ca076d5b5f2296b0ce2719a1a18748f241d297d3c7a20cd2`。该镜像来自旧 main 应用代码快照，不是 `satellite/main` 当前代码；现将 `latest` 视为历史遗留标签。新的 `satellite-edge` 规则已配置，但本轮没有从 Satellite 主线重新构建镜像。

## 本轮治理动作

- 三份 README 原始长文已分别归档到各自分支的 `docs/archive/`。
- `main` 改为项目宪章入口；Core 与 Satellite README 改为各自开发线入口。
- 已建立 ADR-0001 至 ADR-0005，记录 Core/Satellite 分离、模型适配、SQLite 权威存储、Token/上下文预算和设备最小权限决策。
- GitHub Actions 应分别监听 `core/main` 与 `satellite/main`；治理分支文档提交不构建应用镜像。
- 默认分支仍为 `main`；本轮不执行默认分支切换、旧分支删除、PR 合并或 Release 创建。

## 每次交接必须更新

- 当前阶段与目标
- 最近完成的提交及 SHA
- 代码状态、CI 状态、镜像 Tag/Digest、生产部署状态
- 用户真实设备验收的设备/浏览器/测试范围
- 未解决问题与风险
- 下一步和回滚/兼容方案


## 旧分支保留审查

本轮不删除旧分支。已确认以下分支必须继续保留：

- `ci-base/request-correlation-2026-12-13`：PR #9 当前 base。
- `feature/v0.8.2-tts-interruption-race`：PR #9 当前 head；其 head 与建立 `satellite/main` 时的代码基准一致。
- `feature/v0.5.5-assistant-activity-timeout`：相对 Satellite 主线仍有 3 个独有提交，必须单独审查，不能按“旧分支”直接删除。
- `backup/v0.5.7-c-stable-2026-12-12`：明确的历史稳定备份，暂时保留。
- `feature/core-1.0`：与建立 `core/main` 时的提交一致；待所有工作流、PR、Release 引用完成迁移后，再决定是否删除。
- 其他早期 v0.5 实验分支虽然大多已被新 Satellite 线覆盖，但仍需逐一核对 Tag/Release 与工作流引用后再清理。

PR #1–#7 已关闭；PR #9 保持 Draft/open。分支改名/删除和默认分支切换不属于本轮文档治理动作。
