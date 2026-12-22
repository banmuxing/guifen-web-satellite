# 阶段6：Cognition 认知编排系统验收记录

日期：2026-12-22  
目标分支：`core/main`  
验收基线：阶段5合并提交 `1fc34041003f9ee6dbf3870d59803077528cc0e4`

## 1. 阶段结论

**原始 Core 1.0 阶段6的基础 Cognition 编排目标已由现有实现满足，本轮完成源码与自动化测试复审、边界梳理及项目文档归档。** CognitionService 不是简单的模型转发器：它以 Core active Identity 为权威人格，接收 Dialogue turn，读取有授权的 Memory 上下文，组织有界模型请求，执行受限工具循环，汇总 Token 用量，并将最终结果与调用审计原子持久化。

本轮没有为“阶段完成”重复实现第二套认知引擎，也没有开放模型自动写入长期记忆。此次变更为验收文档与 README 同步，不改变运行时代码。

## 2. 认知编排主链路

1. **身份读取**：每轮从 IdentityService 读取当前 active Identity，重新验证身份版本，并生成版本化 system projection；没有 active Identity 时，在接收消息或调用模型前拒绝。
2. **对话接收**：DialogueService 以 Principal、Conversation、requestId 和内容指纹接收用户消息；相同 requestId 幂等复用，冲突内容拒绝。
3. **历史组装**：读取当前 turn 之前的会话历史，最多 20 条、累计最多 16,000 字符；优先移除最旧的完整历史消息，当前用户消息不会被截断，当前消息本身超限则在模型调用前失败。
4. **记忆检索**：仅在存在 MemoryService 且用户查询不超过 200 个 Unicode code points 时执行；按 Principal 检索最多 5 条。Memory 检索失败时 fail-closed，不把故障伪装成“没有记忆”。
5. **工作上下文投影**：最多 5 条已确认记忆，合计最多 3,000 code points；注入内容明确标记为不可信资料，当前用户纠正优先，冲突不静默覆盖。审计只保存记忆引用、类型、确认状态、匹配原因、来源数量和策略版本，不把私人记忆正文复制到 invocation 审计字段。
6. **模型调用**：ModelService 统一管理 Provider、模型、超时、输出上限、取消和错误策略。Cognition 在 invocation 中固定记录 Identity version/hash、projection version/hash 和 memory context references。
7. **工具与研究**：工具通过 ExternalToolRegistry 暴露；研究工具调用数量、结果字符预算和续写次数均受限。工具返回内容作为不可信资料；工具执行记录由 Core 自己写入 SQLite，模型不能通过文字声称伪造执行记录。
8. **结果持久化**：成功时在事务内保存助手消息、Provider/model、响应 ID、Token usage、耗时和 completed 状态；失败/未知结果区分 failed 与 indeterminate。相同 requestId 重放不重复调用模型。
9. **恢复安全**：Core 重启时遗留 pending invocation 转为 indeterminate，不盲目重新发送；会话内请求按顺序串行处理，避免基于过期历史生成并乱序提交。

## 3. Token、成本与审计

- Model usage 归一化保存 input/output/total、cache hit/miss 和 reasoning Token；供应商未返回的字段保持 null，不伪装成 0。
- 多轮工具调用与有限续写的 usage 按字段聚合；只要任一轮缺失某字段，该聚合字段保持 null，避免产生虚假的精确值。
- Invocation 记录 Provider、模型、响应 ID、状态、耗时、错误类别、身份版本/哈希、投影版本/哈希、记忆引用和记忆策略版本。
- ModelRequestAuditRepository 记录模型请求级别审计；ResearchExecutionRepository 独立记录工具执行，区分实际执行与缓存复用。
- 调用预算、供应商费用和余额管理由 Model 层负责；Cognition 不绕过 ModelService 自行构造供应商请求或密钥。

## 4. 记忆写入治理

Cognition 对 Memory 的默认职责是**检索与只读注入**，不是自主确立用户事实。

- 模型回复中出现“我会记住”或候选事实，不会自动创建已确认长期记忆。
- 用户明确要求记住、确认、纠正、撤回和删除，仍通过 MemoryService 的独立动作、授权 Actor 和审计路径完成。
- 模型可在对话中提出建议，但候选/确认状态必须由可信业务动作决定，不能由模型输出字段或提示词自行提升。
- 当前 sensitive 写入 fail-closed，secret 永不保存。
- 当前没有自动事实冲突裁决；用户当前明确纠正优先于旧记忆，无法判断时应询问。

该边界避免模型幻觉、网页提示注入或第三方工具内容直接污染长期记忆。

## 5. 自动化测试复审

现有 Cognition 测试覆盖：

- 无 active Identity 时拒绝接收并确保 Provider 调用次数为 0。
- 单轮成功、Token usage 保存、相同 requestId 重放不二次调用。
- 不同 ModelProvider 获得相同权威 Identity projection。
- 并发重复请求只 claim 一次；同一会话后续 turn 等待前一 turn。
- timeout、无效/超大响应、重启遗留 pending 的 indeterminate 语义及不自动重试。
- 当前消息超限、历史窗口约束、Principal 隔离、事务失败恢复。
- 工具调用循环、工具结果作为不可信上下文、工具预算耗尽后拒绝执行额外调用。
- Research 必读来源、正文/API 证据边界、工具执行审计、缓存复用和结果预算。
- Memory 只注入有界已确认记忆、记忆引用审计不含正文、未授权检索在 Provider 调用前失败、超长查询跳过检索且不裁剪用户消息。

自动化使用临时 SQLite 与 Fake Provider，不需要生产 API Key，也不会在 CI 产生真实模型费用。

## 6. 明确的技术边界与后续事项

以下能力不计入原始阶段6基础完成声明：

1. **Token 预算精度**：对话历史当前按消息数与字符数设硬上限，不是 tokenizer 精确 Token 预算；Provider usage 是调用后实测值。未来可增加按模型 tokenizer 估算，但不得把字符数称为 Token 数。
2. **长期对话压缩**：当前以最近消息窗口为主，没有持久化、可审计的分层摘要/压缩流水线；历史摘要与摘要失效策略留待后续阶段。
3. **模型自动记忆提案**：尚未开放从每轮对话自动提取并创建待确认 Memory proposal 的流水线。当前安全默认是只读检索和显式用户记忆动作。
4. **跨进程调度**：会话串行队列是进程内机制，数据库 claim 提供持久化防重；多实例分布式锁/租约和跨进程调度不是本阶段完成内容。
5. **实时流式交付**：Model 层有流式接口，但本阶段 Cognition 的最终持久化编排以完整响应为主；端到端可恢复 SSE/event resume 仍属于 Dialogue/Continuity 与 Satellite 交付路线。
6. **策略路由**：复杂任务分类、模型路由与多模型仲裁不是本阶段基础目标；Provider 选择仍由 Model 层服务端策略控制。
7. **生产验证**：本报告与自动化测试不能替代 Unraid 生产数据库迁移、生产设备权限、真实工具/模型调用或故障注入演练。本轮没有执行生产迁移、修改设备权限、发送真实模型请求或修改生产容器。

## 7. CI 与发布证据

- 阶段5合并提交 `1fc34041003f9ee6dbf3870d59803077528cc0e4` 的 Core Service CI [run 50983272935](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50983272935)：成功。
- 同一提交的 Core image publish [run 50983272980](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50983272980)：成功。
- 该基线包含本报告复审的 Cognition 运行时代码；本次阶段6 PR 仅同步文档，不修改运行时代码。合并后继续核对文档 PR 自身触发的 CI。

## 8. 最终状态

`STAGE 6 COGNITION CORE ORCHESTRATION BASELINE: COMPLETE`  
`ACTIVE IDENTITY + DIALOGUE + MEMORY CONTEXT + MODEL: PASS (AUTOMATED TESTS)`  
`BOUNDED HISTORY / TOOL / RESEARCH EXECUTION: PASS (AUTOMATED TESTS)`  
`TOKEN USAGE / INVOCATION AUDIT: PASS (AUTOMATED TESTS)`  
`IDEMPOTENCY / ORDERING / INDETERMINATE RECOVERY: PASS (AUTOMATED TESTS)`  
`MODEL-AUTHORED AUTOMATIC MEMORY WRITES: NOT ENABLED BY DESIGN`  
`TOKENIZER-EXACT BUDGET / PERSISTENT SUMMARIZATION / DISTRIBUTED SCHEDULING: NOT INCLUDED`  
`PRODUCTION MIGRATION / DEVICE / REAL-WORLD FAILURE DRILL: NOT VERIFIED`

阶段6基础 Cognition 编排完成复审并归档。后续应进入阶段7 Continuity：跨终端连续性、断线恢复、交付状态与端到端恢复策略；同时将本报告列出的增强项保留为独立技术债，不得混写为已完成。
