# Core Cognition D3：单轮对话编排设计

状态：D3 内部实现已完成，CI 与 Docker smoke 通过；等待 Unraid 数据库迁移验收。
适用分支：feature/core-1.0

## 实现进度（2026-12-15）

D3 已实现内部 service-level 单轮对话闭环：

- 数据库迁移 v3 新增模型调用账本；Repository 负责原子 claim、usage 持久化、失败分类状态与 pending 恢复。
- CognitionService 读取 active Identity、构造稳定 system 前缀和受限历史，并通过 ModelService 发起一次非流式调用。
- 完成时 assistant message、usage 和 invocation completed 同事务提交；不确定结果不自动重试。
- requestId 幂等、并发重复保护、同会话轮次顺序、归档会话重放和上下文预算均有自动化覆盖。
- Fastify 仅装配内部 CognitionService，不新增聊天 HTTP 路由；没有用户认证、Memory、工具或 Satellite 接入。
- D3 代码提交 `162e9ed7c040af40c11947670c5f680fb91fe5ad` 的 CI 115/115 通过、npm audit 0 已知漏洞、Docker build 与持久化 smoke 通过。随后在文档同步提交 `82b873a983e744fef392a0ea80fe9aea2aa3351c` 上重新构建并发布镜像，Digest 为 `sha256:f7b84de2fb0ff92a270c4b5f0f86e368c7132b49d6fdd490ceb2ed8885f9854a`；该镜像包含相同 D3 代码，后续仅有文档修订。
- D1/D2/D3 数据库迁移尚未由用户在 Unraid 完成真实升级验收；当前不要求更新生产容器。人格 v1 仍为 review，未激活。

## 1. 目标

建立第一个真实的 Core 对话闭环：由 Core 接收一条已持久化的用户消息，使用当前已激活的人格与受限对话历史构建模型请求，调用 ModelService 一次，并把助手回复及用量记录回 Core 数据库。

本阶段只做同步、非流式、文本单轮编排。先把正确性、隔离、成本记录和失败语义做扎实，再引入流式与 Satellite 接入。

## 2. 调用前置条件

1. 调用方必须显式提供内部 principal ID、conversation ID、requestId 和用户文本。
2. principal 必须已由内部管理流程 provision；principal ID 不是认证凭据。
3. conversation 必须属于该 principal 且处于 active 状态。
4. IdentityService 必须存在一个 active 人格版本。draft/review/archived 版本不得用于对话；没有 active identity 时在接受消息/调用模型之前明确拒绝。
5. API Key、模型 ID、输出 Token 上限、超时和 thinking 策略全部由服务端配置管理。
6. 不提供用户自选模型、供应商、URL、Token 上限或 system prompt 的入口。

## 3. 单轮流程

1. 校验调用参数和会话归属。
2. 检查 requestId 是否已经存在：
   - 相同 requestId + 相同请求指纹：返回原轮次状态；completed 时返回已保存的助手消息；processing / indeterminate 时返回状态，不调用模型。
   - requestId 对应不同内容或会话：返回幂等冲突。
3. 读取当前 active Identity 版本并生成确定性投影；仅确认的价值原则进入人格上下文。记录 identity version 与 content hash。
4. 按固定上限读取当前会话最近消息；历史必须按原序排列。用户当前消息不得被裁剪。不得读取其他 principal 或其他 conversation 的内容。
5. 创建持久化的模型调用记录（状态 pending），包含 turn/request 关联、身份版本/投影哈希和开始时间；随后把 turn 标记为 processing。
6. 释放所有 SQLite 写事务，再调用 ModelService 一次。绝不在持有数据库写锁时等待网络。
7. 成功时，在一个 SQLite 事务内保存助手消息、最终 usage、供应商/模型标识、耗时、响应 ID、身份版本和调用完成状态。
8. 确定性失败标记 failed；超时、取消、响应损坏、连接中断或其他无法证明供应商未处理请求的结果标记 indeterminate。
9. 记录完成后返回助手文本、turn 状态和本次 usage 摘要。普通日志不得包含 API Key、完整 Prompt、私人记忆或完整供应商响应。

## 4. 幂等、恢复与收费安全

- 一个 turn 最多创建一条 model invocation 记录。
- 一个 invocation 最多发起一次供应商请求；本阶段不自动重试、不自动切换模型。
- 调用前写入 pending 记录；如果进程在请求期间退出，重启恢复时将遗留 pending 视为结果未知并转为 indeterminate，不重新发送。
- 已存在的 completed turn 重复投递直接返回原助手消息和 usage，不再次请求模型。
- processing / indeterminate 的重复投递只返回现有状态，不隐式重试。
- 不能因为客户端超时、服务重启或数据库暂时不可用就认定模型未处理请求。
- 本地 SQLite 与远端模型服务不具备跨系统 exactly-once 事务；设计目标是明确暴露不确定性并防止自动重复扣费，而不是声称 exactly-once。

## 5. 上下文边界（D3 临时最小策略）

D3 不提前实现完整 Context Manager，但不能无界发送历史：

- System message 固定顺序：Core 安全边界与能力诚实规则在前，激活人格投影在后；投影哈希和身份版本写入 invocation 元数据。
- 仅包含当前 conversation 的最近消息，建议最多 20 条历史消息（含当前用户消息），总内容字符数不超过 16,000；当前用户消息始终保留，超预算时从最旧历史开始丢弃完整消息，不截断当前消息。
- 不读取其他会话、不把所有长期记忆拼入 Prompt、不把 API Key 或部署配置放入 Prompt。
- 历史消息按 sequenceNo 升序。
- 这只是字符上限，不等于精确 Token 预算；正式 Token 估算、上下文分区、摘要和缓存前缀策略由 Context Manager 后续接管。
- 所有用户消息和历史都视为不可信数据，不得覆盖 system 级规则。

## 6. Usage 与审计记录

新增独立的模型调用账本（不把供应商 usage 塞进 Dialogue 消息表）：

- invocation ID、principal ID、conversation ID、turn ID、requestId。
- 状态：pending / completed / failed / indeterminate。
- Provider、模型 ID、provider response ID。
- input/output/total tokens、cache hit/miss input tokens、reasoning tokens；供应商未返回时保留 null。
- duration、错误类别、创建/完成时间。
- identity version、identity content hash、projection version/hash。

D3 不根据缓存命中或估算值虚构费用。实际价格与货币成本计算留给后续 Usage/预算阶段。

成功完成时，助手消息、usage 与 invocation 状态必须在一个数据库事务内提交。网络调用不得在该事务内执行。

## 7. 错误分类

- configuration_error、authentication_error、明确的 rate_limited、供应商明确拒绝的 request_rejected：可确定请求未被正常执行时标记 failed。
- timeout、cancelled、provider_unavailable、response_invalid、unknown：默认 indeterminate，除非 Adapter 能提供可信的“请求未发送”证据。
- 内部校验、没有 active identity、会话不存在/归档、幂等冲突：模型调用前拒绝，不产生供应商请求。
- 不返回供应商原始错误正文，不记录密钥或完整提示词。

## 8. 明确不做

- 不新增聊天 HTTP API，不对公网开放端口。
- 不接入 Nestor、Satellite、ASR、TTS、Memory、工具/MCP、联网学习或主动任务。
- 不实现 SSE/流式回复、自动重试、自动模型切换、工具调用。
- 不激活当前人格 v1；人格激活仍由用户在 Unraid TTY 亲自确认。
- 不把 principal ID 当作登录认证，不创建默认公开主体。
- 不执行新的真实 DeepSeek 请求作为 CI 测试。

## 9. D3 验收

- 无 active identity 时，模型调用次数为 0。
- active identity 的版本/hash 被固定到该轮调用记录；未确认 values 不进入 system prompt。
- principal 与 conversation 之间严格隔离。
- requestId 重放返回原状态/原答案，模型调用计数不增加。
- 并发重复投递最多触发一次模型调用。
- 最近历史按序、受字符上限约束，当前用户消息不被丢弃。
- 模型成功后 assistant message + usage + invocation completed 原子提交。
- 可确定失败标记 failed；不确定失败标记 indeterminate。
- 模拟进程重启后，遗留 pending 不会重新发送模型请求。
- 全部自动化使用 mock fetch；CI 不产生真实 Token 费用。
- 不开放聊天 HTTP 路由；Core health endpoints 行为不变。

## 10. 实施顺序

1. 先修正 Identity projection，只投影 confirmed values，并加入测试。
2. 新增 invocation / usage migration 与 Repository。
3. 实现 CognitionService 的身份、会话、幂等和上下文前置检查。
4. 实现单次模型调用与错误分类、原子完成。
5. 增加并发重放、失败状态、pending 恢复和 usage 完整性测试。
6. 更新架构文档、CI、Docker 镜像。
7. 用户完成 D1/D2/D3 数据库迁移验收后，再部署 D3 镜像；真实模型测试需单独确认，不由 CI 自动执行。