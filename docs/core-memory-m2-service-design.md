# Core Memory M2：应用服务与授权边界

> 状态：M2 第一版实现已完成并通过自动化 CI/GHCR 发布。M2 不代表 Core 已有真实用户认证，也不开放 HTTP Memory API。
> 分支：`feature/core-1.0`
> 前置：M1 SQLite v4 schema/repository 基础与安全加固。
> 本阶段目标：建立可测试的 MemoryService 应用边界，令所有用户意图操作经过可信授权端口，并以事务方式写入版本和审计事件。

## 1. M2 范围

包含：
- MemoryService：提案、显式记住、读取、列表、确认、纠正、撤回、删除。
- MemoryAuthorizationPort：由可信组合根注入，按 principal 与动作返回操作者上下文。
- Repository 原子操作：确认追加版本、纠正追加版本、撤回状态、物理删除与 tombstone。
- 明确状态转换和幂等/冲突错误。
- 单元测试覆盖越权 principal、伪造 actor、无授权、重复确认、无效状态、来源归属、事务回滚。

不包含：
- 用户登录、会话认证、账号系统、HTTP API。
- Memory 自动提取、模型自动确认、模型自动改写。
- 搜索、FTS5、向量检索、自动上下文注入。
- sensitive 记忆开放保存。
- Unraid v4 生产数据库迁移。

## 2. 授权边界

MemoryService 不接受调用方直接传入 actor。它依赖构造时注入的 `MemoryAuthorizationPort`：

```ts
type MemoryAction = "propose" | "remember" | "read" | "confirm" | "correct" | "retract" | "delete";

interface MemoryActor {
  principalId: string;
  actorType: "user" | "system";
  actorId: string | null;
}

interface MemoryAuthorizationPort {
  authorize(principalId: string, action: MemoryAction): MemoryActor | null;
}
```

服务每次调用授权端口，并校验返回 actor 的 principal 与请求 principal 一致；确认、纠正、撤回、删除必须由 user actor 执行。actor 不来自 HTTP body、模型输出、记忆内容或任意调用参数。

该端口本身不是认证系统。只有可信组合根可以注入真正的实现。测试使用 FakeAuthorizationPort；生产应用在真实身份/认证系统完成前不得提供可调用的 MemoryService 用户操作入口。不得用固定 actor、环境变量中的 userId 或客户端传入的 principalId 伪装身份认证。

## 3. 状态转换

| 当前状态 | 操作 | 新状态 | 约束 |
|---|---|---|---|
| proposed | confirm | active | 仅 user actor；当前版本必须 unconfirmed；追加 user_confirmed 版本 |
| — | remember | active | 用户明确要求记住；来源必须标记 user_remember_request；写入 explicit_remember_request 确认版本 |
| active | correct | active | 仅 user actor；追加新版本，来源必须是用户纠正来源 |
| proposed / active | retract | retracted | 仅 user actor；保留版本历史，不再作为有效记忆候选 |
| 任意存在状态 | delete | 物理删除 | 仅 user actor；清除正文/版本/来源，写删除抑制 tombstone |
| superseded / retracted | confirm / correct | 拒绝 | 不允许静默复活 |
| deleted | 任意读取/修改 | 不存在 | 只能通过明确重新记住形成新事件；受 tombstone 抑制规则约束 |

确认不是把原版本原地改成 confirmed，而是追加一个新版本，保留提案版本的历史。纠正同样追加版本，不覆盖旧正文。撤回不等于删除；删除不等于撤回。

## 4. 审计

- 提案、显式记住、确认、纠正、撤回、删除、解除来源抑制均写事件。
- user actor 只能由授权端口返回；Repository 不从业务内容接受 actor。
- 事件 metadata 仅允许有限结构化元数据，不保存正文、摘录、摘要、密钥或可逆内容。
- 物理删除后，删除事件与 tombstone 不保留记忆正文；事件的 memory_id 置空，tombstone 仅保留 principal/source type/source ref/locator/时间等最小抑制信息。
- 记忆删除不会删除 Dialogue 原始消息。供应商侧数据删除不在 Core Memory 删除保证范围内。
- 同一来源被删除抑制后，只有用户再次明确执行 remember，且来源引用与 locator 精确匹配时，才释放对应 tombstone；写入 suppression_released 事件。普通提案、模型推测和其他来源片段不能解除抑制。

## 5. 读取边界

M2 的 get/list 是受授权的管理读取，不等于 Cognition 可直接注入模型的检索接口。M3 才定义面向上下文的搜索与筛选契约。任何上下文检索默认排除 proposed、retracted、superseded、过期、撤回和删除抑制来源；敏感等级仍 fail closed。

## 6. 错误语义

至少区分：
- `MEMORY_AUTHORIZATION_DENIED`
- `MEMORY_ACTOR_PRINCIPAL_MISMATCH`
- `MEMORY_USER_ACTOR_REQUIRED`
- `MEMORY_NOT_FOUND`
- `MEMORY_NOT_CONFIRMABLE`
- `MEMORY_NOT_CORRECTABLE`
- `MEMORY_NOT_RETRACTABLE`
- `MEMORY_SOURCE_SUPPRESSED`
- `MEMORY_SOURCE_NOT_FOUND_OR_NOT_OWNED`

对其他 principal 的记忆，统一表现为 not found，不泄露存在性。

## 7. 完成标准

- Service 所有操作先授权，未授权时数据库零变化。
- actor 不能由方法参数或用户输入伪造。
- 所有状态变化和版本写入同事务提交。
- 版本只追加，不原地覆盖正文/确认状态。
- 来源在事务内验证，失败时不留下部分数据。
- 跨 principal 读取、修改、删除均不泄露信息。
- 回归测试证明删除、tombstone、审计原子性。
- CI、npm audit、Docker build/smoke 通过。
- 不执行 Unraid v4 生产迁移，不接真实 HTTP 用户入口。

## 8. 实施顺序

1. 先实现授权端口、actor 类型和状态转换验证。
2. 实现 Repository 的 confirm/correct/retract 原子操作，并让删除审计使用可信 actor。
3. 实现 MemoryService，禁止绕过授权端口。
4. 为每个动作增加正向、越权、冲突和事务回滚测试。
5. 复核 schema/外键/删除抑制行为，更新 README 与 M2 实施记录。
6. CI 与镜像发布通过后，只报告镜像可用；生产迁移另行确认。


## 9. M2 第一版实施记录（2026-12-15）

已实现：
- `MemoryService` 统一应用入口，提供 propose/remember/get/list/confirm/correct/retract/delete。
- `MemoryAuthorizationPort` 由构造时注入，服务不接受方法调用方直接传 actor；授权结果必须绑定同一 principal。
- 确认、纠正、撤回、删除强制 user actor；system actor 不能代替用户确认或删除。
- 确认追加 `user_confirmed` 版本，原提案版本保留。
- 纠正追加版本并验证用户纠正来源，旧版本不覆盖。
- 用户明确要求记住时直接形成 active 记忆，确认状态为 `explicit_remember_request`。
- 若来源曾被删除抑制，只有相同来源与 locator 的明确重新记住才会释放对应 tombstone，并写入 `suppression_released` 审计事件。
- 撤回保留版本历史；删除物理清理正文/版本/来源，审计记录操作者并保留最小 tombstone。
- 无授权、principal 不匹配、重复确认/撤回、来源抑制、事务失败均有测试覆盖。

验收：
- 代码 Commit：`9095b662cc97d85a919ecd16a2545a9afd81cbc1`
- Core CI：run `49502717629` success，150/150 tests。
- npm audit：0 vulnerabilities。
- Docker build 与容器持久化 smoke：success。
- GHCR publish：run `49502717630` success。
- 镜像：`ghcr.io/banmuxing/guifen-core:sha-9095b662cc97d85a919ecd16a2545a9afd81cbc1`
- Digest：`sha256:ce808ab80b363bfed94e34d5af81cfaa0dfc17915af3775b1af045e19d8fdaa6`

限制与未完成项：
- FakeAuthorizationPort 仅用于自动化测试，不是生产身份认证。
- MemoryService 尚未在 `app.ts` 生产组合根中实例化；在真实认证/授权实现前不开放用户操作入口。
- 尚未接 Cognition、模型自动提取、上下文检索或 HTTP API。
- sensitive/secret 继续 fail closed。
- SQLite v4 未在 Unraid 生产数据库执行；不代表本地部署已升级。
