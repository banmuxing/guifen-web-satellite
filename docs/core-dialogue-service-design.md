# Core Dialogue D2：应用服务层设计

状态：D2 最小应用服务实现已提交；CI 100/100、npm audit、Docker build 与持久化 smoke 全部通过。Unraid 真实数据库升级验收待用户执行。  
适用分支：`feature/core-1.0`

## 目标

在 Repository（数据库事实层）和未来 Cognition（认知编排层）之间增加稳定的应用服务边界。上层模块不直接依赖 SQL，也不需要了解 Repository 的具体方法名称。

## DialogueService 契约

- `createConversation(principalId, title?)`
- `listConversations(principalId, limit?, beforeUpdatedAt?)`
- `getConversation(principalId, conversationId)`
- `acceptUserMessage(principalId, conversationId, requestId, content)`
- `markProcessing(principalId, turnId)`
- `completeAssistantMessage(principalId, turnId, content)`
- `markFailed(principalId, turnId, errorCode)`
- `markIndeterminate(principalId, turnId, errorCode)`
- `getTurn(principalId, turnId)`
- `getHistory(principalId, conversationId, limit?, beforeSequence?)`
- `archiveConversation(principalId, conversationId)`

所有会话操作均要求显式 principal ID。Service 提供仅供内部引导使用的 `provisionPrincipal(principalId)`，但不提供默认主体，也不把 principal ID 当作身份认证凭据；该方法不是注册或认证 API，不会暴露为 HTTP 路由。当前调用者认证尚未实现。

## 幂等与失败语义

1. 用户消息必须先经 Repository 事务持久化，再由未来 Cognition 决定是否调用模型。
2. 相同 principal、conversation、requestId 和规范化内容的重复投递返回原 turn 和 user message。
3. 同一 principal 下 requestId 被不同内容或不同 conversation 复用时，返回冲突；不得覆盖旧请求。
4. 对 processing / indeterminate 的重复投递只返回既有状态，不重新进入 processing，不隐式调用模型。
5. 明确失败由调用方标记 failed；无法判断供应商是否已处理的情况标记 indeterminate。
6. 不在 Service 内实现自动重试、自动模型切换或供应商特定逻辑。

## 模块边界

- DialogueService 只管理会话事实、消息顺序、轮次状态和归属校验。
- ModelService 只负责按服务端预算调用已配置模型。
- Cognition（D3）负责组装一次交互流程，但不能在 SQLite 写事务中等待网络。
- Context 后续负责按 Token 预算选择历史；DialogueService 不会自动把全部历史发送给模型。
- API / Authentication 尚未完成前，不暴露任何聊天 HTTP 路由。

## 测试验收

- 主体隔离和越权读取拒绝。
- requestId 重复投递只返回原始记录。
- indeterminate 状态不会被重复投递隐式重试。
- 用户消息与助手消息按序持久化。
- 归档保留历史且拒绝新消息。
- 输入校验在进入 Repository 前拒绝无效主体和超长标题。

## 明确不做

D2 不调用 DeepSeek，不产生模型 Token 费用；不实现 Prompt、人格注入、Memory、HTTP API、登录认证、自动重试或 Satellite 接入。真实模型调用只在 D3 由 Cognition 显式编排，并继续遵守“一次请求最多一次供应商调用”的保守策略。
