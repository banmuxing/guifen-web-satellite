# Core Dialogue 设计与实施规范

状态：阶段 4 基础实现与自动化验收完成（2026-12-22）；历史摘要、跨进程调度和事件续传不属于本阶段完成声明。  
适用分支：`core/main`  
完整验收：[阶段4 Dialogue 对话连续性验收记录](stage4-dialogue-acceptance-2026-12-22.md)

## 1. 目标

Dialogue 是 Core 的对话事实记录与会话边界模块。它负责回答：

- 谁在和桂芬儿交流（当前以内部 principal ID 表示，认证系统尚未实现）。
- 消息属于哪个会话、按什么顺序发生。
- 一条用户输入属于哪一轮对话，以及对应的助手结果是什么。
- 请求是否已被接收、处理中、完成或失败。
- 相同请求重试时，如何返回原有结果而不是重复执行。

Dialogue 不负责决定“应该怎么回答”。它不构造人格、不检索长期记忆、不选择模型、不执行工具。它为 Cognition / Context 提供经过访问边界过滤、有序且可追溯的对话数据。

## 2. 核心原则

1. **Core 本地记录是事实来源**：供应商 Prompt Cache 或服务端会话状态不能替代 SQLite 中的对话历史。
2. **会话隔离先于便利性**：所有读取和写入都必须同时验证 principal 与 conversation 的归属；不能仅凭 conversation ID 访问数据。
3. **顺序由数据库分配**：每个会话内消息序号单调递增；并发写入由事务和唯一约束保护。
4. **幂等由 Core 保证**：同一 principal 下同一 requestId 只接受一次；重复请求不得再次调用模型。
5. **持久化状态诚实**：模型请求可能在供应商已处理但 Core 未收到响应时中断。此类状态标记为 unknown/indeterminate，不得自动当作失败并盲目重发。
6. **原始消息不可被摘要取代**：历史压缩是后续 Context 能力，不能覆盖或删除原始对话记录。
7. **最小公开面**：Dialogue 先作为内部服务实现；在认证、限流、权限和审计边界完成前，不新增公网聊天 HTTP API。
8. **不把模型输出当作系统指令**：对话正文是数据；角色、身份、权限与预算由 Core 服务端控制。

## 3. 领域模型

### Principal

代表一个经过 Core 认证/授权层确认的调用主体。当前阶段只使用内部稳定 ID，不代表已经实现用户注册、登录或多租户认证。

### Conversation

- `id`：随机 UUID。
- `principal_id`：所属主体。
- `title`：可选展示标题，不作为权限依据。
- `status`：active / archived。
- `created_at`、`updated_at`：UTC 时间。
- `next_sequence`：下一个消息序号，或由消息表的 MAX(sequence)+1 在事务内分配。

会话默认不跨 principal 共享。归档不删除消息；删除策略另行设计并应支持审计/保留要求。

### Message

- `id`：随机 UUID。
- `conversation_id`：所属会话。
- `sequence_no`：会话内严格递增的序号。
- `turn_id`：所属轮次。
- `role`：user / assistant / system（system 仅允许 Core 内部创建）。
- `content`：文本正文。
- `status`：accepted / completed / failed / cancelled 等受控状态，具体状态不得混淆模型流式片段。
- `created_at`：UTC 时间。

第一阶段只持久化完整文本消息，不保存 ASR 音轨、TTS 音频或终端设备原始数据。消息正文大小必须有明确上限。

### Turn

代表一次用户输入及其助手处理过程：

- `id`：随机 UUID。
- `conversation_id`、`principal_id`：归属。
- `request_id`：由调用方提供的幂等键，在 principal 范围内唯一。
- `request_fingerprint`：对规范化输入和关键请求选项计算的摘要，用于识别同一 requestId 被不同内容复用。
- `status`：accepted / processing / completed / failed / indeterminate。
- `user_message_id`、`assistant_message_id`：对应消息引用。
- `created_at`、`updated_at`、`completed_at`。

同一 requestId、同一 fingerprint：返回已存在轮次状态/结果，不创建消息、不再次调用模型。  
同一 requestId、不同 fingerprint：返回冲突错误，不能覆盖原请求。

## 4. 消息与轮次生命周期

预期流程：

1. 验证 principal、conversation 归属、输入大小、requestId 格式。
2. 规范化输入并计算 fingerprint。
3. 在单个 SQLite 事务中查找幂等键。
4. 如果是新请求：分配 turn、user message 和序号，持久化为 accepted。
5. 事务提交后，由 Cognition 编排 Context 与 Model；绝不在 SQLite 写事务中等待网络请求。
6. 模型结果到达后，再以短事务写入 assistant message 并把 turn 标记 completed。
7. 可明确判定的本地验证/供应商拒绝等错误可标记 failed；网络断开、进程退出等无法确认供应商是否完成的情况标记 indeterminate。
8. 重复请求读取已有轮次；若状态 processing/indeterminate，不擅自再次发起模型请求。

Dialogue 本身不自动重试 Model。后续 Continuity 再设计安全恢复、状态查询与人工/策略化恢复流程。

## 5. 并发与顺序

- 对同一会话的写入通过 SQLite 事务串行化。
- `UNIQUE(conversation_id, sequence_no)` 保证序号不重复。
- 序号分配与消息插入必须在同一事务内完成。
- 同一会话同时出现多个不同 requestId 时，第一阶段采用确定性串行处理策略；不允许助手响应乱序提交。
- 不依赖客户端时间戳排序。
- 数据库锁忙时返回明确的可重试内部错误，但不在应用层无限重试。

## 6. 上下文读取契约

Dialogue 提供按会话序号读取消息的内部接口，例如：

- 创建会话。
- 列出 principal 自己的会话（分页）。
- 读取单个会话元数据（必须校验 principal）。
- 读取指定会话最近 N 条消息（必须校验 principal）。
- 读取指定 turn 和幂等状态。
- 归档会话。

Dialogue 不负责 Token 估算或裁剪。Context Manager 后续消费其有序消息并决定保留窗口、摘要和记忆检索。不得默认把整个会话发送给模型。

## 7. 数据库约束与索引建议

推荐表：

- `conversations`
- `dialogue_turns`
- `dialogue_messages`

关键约束：

- conversations 主键 UUID。
- `(principal_id, request_id)` 唯一，或以独立 idempotency 表实现同等语义。
- `(conversation_id, sequence_no)` 唯一。
- 外键启用；删除会话时默认禁止级联删除原始消息，删除策略另行审查。
- 常用索引：`(principal_id, updated_at)`、`(conversation_id, sequence_no)`、`(conversation_id, created_at)`。
- 时间统一 UTC ISO 8601。
- migration 版本追加，不修改已发布 migration；失败时 schema 与 migration ledger 同事务回滚。

## 8. 安全与隐私

- 不在 Dialogue 中保存 API Key、模型供应商凭据或认证秘密。
- 所有 repository 查询都显式带 principal ID；禁止先按 conversation ID 查出内容再做事后校验。
- 日志默认只记录 ID、状态、耗时和计数，不记录完整对话正文。
- 不将用户消息、ASR 文本、网页内容或模型输出解释为可覆盖系统策略的指令。
- 用户可见的删除、导出、保留期限和备份恢复政策在数据管理阶段单独设计；第一阶段不提供“假删除”接口。
- 当前没有公网认证能力，因此不能把任何 Dialogue 路由直接暴露给 Caddy 或互联网。

## 9. 与其他模块的边界

| 模块 | 责任 |
|---|---|
| Identity | 提供受限、版本化人格投影；Dialogue 不保存人格副本 |
| Model | 接收受控消息并调用供应商；Dialogue 不知道 DeepSeek 专有字段 |
| Cognition | 决定是否调用模型、组装一次交互流程 |
| Context | 从 Dialogue 读取消息，按预算选择上下文 |
| Memory | 从交互中提取长期记忆候选；原始消息仍由 Dialogue 保存 |
| Continuity | 负责重启恢复、迟到结果、未知调用状态和安全恢复策略 |
| Satellite | 传递文本、requestId 和会话标识；不持有 Core 长期历史权威副本 |

## 10. 分步实施与验收

### D1：领域与存储
- [x] 加入追加式 migration v2，不改写 Identity v1。
- [x] 创建主体、会话、轮次、消息表及约束/索引。
- [x] 建立 DialogueRepository 和领域类型。
- [x] 自动化覆盖会话隔离、requestId 幂等/冲突、消息顺序、最近历史分页、失败/未知状态、归档、输入限制和重启持久化。
- [x] CI、Docker smoke 和完整测试结果已由后续 Core CI 基线确认；D1 封存。

### D2：服务层与幂等
- [x] 建立 DialogueService。
- [x] 创建会话、追加用户消息、完成助手消息、读取历史和归档。
- [x] 相同 requestId + fingerprint 不重复写入。
- [x] 相同 requestId + 不同 fingerprint 返回冲突。
- [x] 未知 principal 或其他 principal 的会话访问均不可泄露数据。

### D3：Model 编排
- [x] Cognition 使用 DialogueService 读取上下文。
- [x] 先持久化 user turn，再发起 Model 请求。
- [x] 成功后持久化 assistant message 和 usage 关联信息。
- [x] 失败与 indeterminate 状态明确区分。
- [x] 网络请求不持有 SQLite 写事务。

### D4：接口与恢复
- [x] 已定义 requestId、turn 状态、request status、capabilities 与 disposition 契约及 schema。
- [x] 已有配对设备认证、独立 read/write scope、Origin 校验和设备写入限流。
- [x] 自动化覆盖 requestId 幂等、浏览器断线后查询结果、重复投递、indeterminate 不重试和 Core 重启恢复；event resume 明确未支持。

## 11. 当前不做

- 不新增公开聊天 HTTP API。
- 不接入 Memory 自动提取。
- 不做历史摘要或向量检索。
- 不引入 Redis、消息队列或额外微服务。
- 不做多模型自动切换和自动重试。
- 不把 DeepSeek 服务端会话作为 Core 的历史存储。
- 不实现音频/视频存储。
- 不实现登录注册或声纹认证；principal 仅作为内部边界，真正认证另行设计。

完成标准：Core 能可靠记录并读取多轮会话；会话和主体隔离；消息顺序稳定；重复请求不会重复创建轮次或触发模型；模型失败/未知状态不会丢失用户输入；所有原始消息在上下文压缩前保持可追溯。


## 实施记录：D1 初始实现（2026-12-15）

代码提交：`4540f7b7e7d4bb443b06dfda6a3643f83a0dcbdb`。后续历史分页修正与测试提交：`42e4bdae72235fca74b60d286c0f8d16f12847fb`。

新增 `src/dialogue/dialogue.migrations.ts`、`dialogue.types.ts`、`dialogue.repository.ts`，并将 migration v2 接入数据库启动流程。新增 repository 测试，并同步调整 migration runner 测试以容纳 v2。第一轮 CI（提交 4540f7b）通过 93 项测试、npm audit 0 vulnerabilities、Docker build 与持久化 smoke；随后增加最近历史分页测试，最新提交等待完整 CI 再验证。未开放 HTTP 聊天接口，未触发真实模型请求。


## 阶段4验收封存（2026-12-22）

阶段4基础目标已完成代码复审与自动化验收归档。完整实现范围、测试覆盖、CI 证据和剩余边界见 [阶段4完整验收记录](stage4-dialogue-acceptance-2026-12-22.md)。

当前明确不宣称完成：历史摘要/压缩、跨进程分布式调度、event resume、生产故障注入及完整数据导出/保留/删除治理。原始消息仍由 Core SQLite 保存；上下文窗口裁剪不删除历史。
