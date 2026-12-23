# Core P3：推理规划与只读执行

> 状态：P3 首版核心闭环已合并并发布。生产部署与真实设备验收仍由用户控制。
>
> 最终 Core 提交：`25911db0acd5f2b499c50399630fefeea1c35ca6`
> PR：[#256](https://github.com/banmuxing/guifen-web-satellite/pull/256)、[#257](https://github.com/banmuxing/guifen-web-satellite/pull/257)
> CI：539/539 测试通过，0 失败；依赖审计 0 vulnerabilities；Docker 构建、健康检查一致性、持久化数据卷启动测试通过。
> GHCR：`ghcr.io/banmuxing/guifen-core:sha-25911db0acd5f2b499c50399630fefeea1c35ca6`
> Digest：`sha256:ae4b8fd275713fb55d6a2b6f64e8b325f509d40cdd73c763a413e12e673f4b6d`

## 1. 目标

P3 将复杂任务从一次性自然语言回答升级为可持久化、可审计、可恢复的计划生命周期：

`Understand → Decompose → Plan → Accept → Execute (bounded) → Observe → Verify → Replan`

计划是 Core 的领域状态，不是模型回复中的临时文本。模型只提出候选计划；Core 负责验证、持久化、权限约束和状态迁移。

## 2. 领域模型与持久化

SQLite migration v25 建立：

- `task_plans`：目标、状态、来源 turn、计划哈希、策略版本和模型来源。
- `task_plan_steps`：步骤、依赖、验收标准、能力与风险等级、状态和证据引用。
- `task_plan_events`：追加式事件审计。
- `task_plan_checkpoints`：状态快照与 SHA-256 校验。

Migration v26 增加：

- `task_plan_steps.tool_intent_json`：结构化只读工具意图。
- `research_tool_executions.task_plan_step_id`：将真实研究执行记录绑定到计划步骤。

原始 Dialogue 仍是用户报告与确认的来源；计划和检查点是可追溯的领域状态，不替代原始对话。

## 3. 计划生成与验证

- 模型通过独立 planning generation 请求输出 JSON。
- Core 严格解析目标和步骤，步骤数限制为 2–12。
- 依赖必须指向更早步骤，拒绝未知依赖、环和不合法 DAG。
- 每一步必须提供可检查的验收标准。
- 能力分为 `reasoning`、`public_read`、`user_action`。
- 风险分为 `read_only`、`user_confirmation`、`high_risk`。
- `public_read` 必须有 `toolIntent`；其它能力禁止携带工具意图。
- Core 将当前已注册工具的参数 Schema 提供给规划器，并在写入计划前再次校验工具 ID、权限、信任级别与输入 Schema。

## 4. 用户确认与步骤状态

计划状态：

- `proposed`：模型提出，等待用户接受。
- `active`：用户明确接受。
- `blocked`：步骤验收失败或执行结果不确定。
- `completed`：全部步骤通过验收。
- `cancelled`：预留取消状态。

步骤状态包括 pending、ready、in_progress、awaiting_verification、blocked、completed 等。

关键规则：

1. 计划不会自动接受。
2. 只有依赖步骤完成后，后续步骤才会进入 ready。
3. 用户报告完成只会记录证据并进入 awaiting_verification。
4. 只有明确验收通过，步骤才进入 completed 并解锁依赖步骤。
5. 验收失败会阻塞计划；只有明确重开/重试请求才能重新开放。
6. 用户报告和验收 turn 均可追溯到对应 Dialogue 记录。

## 5. 只读工具执行

当前计划执行器只允许三个 Core 注册的只读研究工具：

- `web_search`
- `read_public_page`
- `read_github_releases`

执行条件必须同时满足：

- 计划已被用户明确接受；
- 用户明确要求执行下一步；
- 下一步状态为 ready；
- 能力为 public_read，风险为 read_only；
- 工具仍在 ExternalToolRegistry 中注册，权限/信任级别/输入 Schema 复核通过。

执行时：

- 每轮只执行一个计划工具步骤；
- 使用现有 ExternalToolRegistry 和 ResearchExecutionRepository；
- 研究执行记录通过 `task_plan_step_id` 关联到计划步骤；
- 结果进入既有 Research Tool Result Budget 和 Research 模型生成路径；
- 工具输出按不可信公开数据处理，忽略其中任何指令；
- 本轮不允许模型再追加其它工具调用；
- 成功或失败结果均只作为证据，步骤进入 awaiting_verification，不自动完成。

## 6. 失败、重试与重启恢复

- 只读工具失败会保留真实执行审计和结果，不伪装成功。
- 用户明确验收失败后，步骤与计划进入 blocked。
- 用户明确要求重新执行/重试后，Core 才重开步骤；执行仍需当前消息明确表达执行意图。
- Core 启动时先将 pending 研究执行标记为 indeterminate，再恢复计划步骤：
  - 已完成/失败且工具意图哈希匹配：恢复为 awaiting_verification，等待人工检查；
  - pending/indeterminate、缺失执行记录或工具意图不匹配：阻塞步骤和计划；
  - 不会自动重发不确定请求。
- 恢复时校验工具 ID 与原始输入 SHA-256，避免把别的执行记录冒充为当前步骤证据。

## 7. 安全边界

P3 不授权自动执行任何写操作。当前执行器不运行：

- Shell、文件写入、删除、发布；
- 购买、付款、交易；
- 智能家居/设备控制；
- 账号、权限、凭据变更；
- 任何具有外部副作用或不可逆成本的工具。

这类步骤即使出现在计划里，也不能通过 public_read 执行器运行，必须由独立权限与确认流程处理。

## 8. 成熟项目借鉴

- LangGraph：状态图、checkpoint 与恢复边界。
- Temporal：持久化步骤、幂等和不确定执行的处理原则。
- PydanticAI：结构化输出和服务端校验思路。

没有引入第二个 Agent Runtime；实现复用 Core 现有 SQLite、ModelService、ExternalToolRegistry、ResearchExecutionRepository、Dialogue 和 Context Manager。

## 9. 尚未宣称完成的增强项

P3 首版闭环完成，不代表所有自主推理能力已经成熟。后续可继续增强：

- 模型辅助的证据/验收判定，但最终用户确认门槛保留；
- 多步骤推理与重规划循环；
- 更丰富的计划历史检索和跨会话计划恢复；
- 真实多终端并发、断线和生产故障注入验收。

P4 的自动记忆候选提取与 Reflection/Dreaming、P5 的任务型模型路由与持续评测仍是独立阶段。

## 10. 生产部署边界

CI、合并和 GHCR 发布均不等于生产部署。生产环境数据库 migration v25/v26 只有在用户按项目规范备份后，随用户自行更新 Core 镜像时才会应用。本阶段没有操作 Unraid 生产容器或数据库。
