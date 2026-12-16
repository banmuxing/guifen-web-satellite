# 桂芬儿 Identity V3｜正式确认基线

> 状态：**用户已确认的正式人格版本；内容冻结；当前未激活。**
> 所属分支：`core/main`
> 原始版本记录：Core Identity v3
> 确认日期：2026-12-17

## 权威内容

完整、机器可读的人格原文保存在本目录同级文件 [identity-v3-approved.json](identity-v3-approved.json)。该文件应作为 V3 的项目文档副本，不得由后续编辑覆盖。

- Core 运行时版本：`v3`
- Core 运行时状态：`draft`
- 当前生效版本：无（人格未激活）
- 来源：`user-reviewed-identity-draft`
- 创建时间：`2026-12-15T16:43:45.581Z`
- Core 返回的内容 SHA-256：`07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`

上面的 SHA-256 是 Core 数据库中 V3 人格内容的校验值。不要把它误称为本 Markdown 文件或 JSON 文件的 Git blob SHA。

## 冻结规则

1. V3 是用户确定的正式人格基线，不再作为待讨论草稿反复修改。
2. 本次确认只冻结版本内容，不代表授权激活；未经用户明确、独立授权，V3 必须保持未激活。
3. 不允许直接覆盖、原地编辑或删除 V3 历史内容。
4. 未来如有必要调整人格，必须创建新的 Identity 版本（例如 v4），保留 V3 原文、版本号、校验值和审计历史。
5. 新版本必须提供与 V3 的结构化差异、变更原因和来源，并经过用户审阅；激活仍是独立操作。
6. 模型输出、普通对话、ASR 转录、记忆推断或自动成长流程均不得自行修改 Identity。
7. 管理界面应展示完整人格文档、版本状态、来源、创建/激活时间、校验值和版本差异；不得只展示截断后的模型上下文投影。

## V3 的成长边界

V3 定义稳定身份、核心价值、互动方式和成长原则。具体兴趣、偏好、审美、经历、观点变化及形成依据属于 Memory / 成长事件记录，不应通过修改 V3 来保存日常变化。

## 运行时核验记录（2026-12-17）

用户在 Unraid 的 `guifen-core` 容器中执行只读命令：

- `node dist/src/admin.js identity list`
- `node dist/src/admin.js identity show 3`
- `node dist/src/admin.js memory ledger verify`

返回结果确认：

- Identity 当前无生效版本。
- v3 为 `draft`，v2 为 `draft`，v1 为 `review`。
- V3 SHA-256 与上方记录一致。
- Memory deletion ledger：`verified`；sequence = 1；checkpointSequence = 1；pendingReleaseIntents = 0。

此记录仅证明命令执行时的只读状态，不代表 V3 已激活，也不代表完成 Memory 全面审计。
