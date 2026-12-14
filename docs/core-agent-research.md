# 开源智能体研究：Letta 机制评估

状态：只读研究结论；不代表已安装、集成或采用 Letta。

## 研究结论

Letta 值得借鉴的是持久记忆、记忆分层、后台反思和跨时间调度的设计思想；不建议将完整 Letta Code Runtime 直接嵌入桂芬儿 Core 1.0。

当前 Core 已有独立 Fastify/TypeScript 服务、SQLite 持久化、Identity 设计和自己的模块边界。再引入完整 Agent Runtime，可能产生重复的身份、记忆、会话、调度、权限和执行状态系统。

## 已核对的官方资料

- Letta Code 官方仓库说明当前活跃代码包含 Agent Harness、App Server、channels 和 runtime，并提供 CLI / server / SDK 入口：
  https://github.com/letta-ai/letta-code
- 官方 Memory & Dreaming 文档说明 MemFS、记忆维护与后台 Dreaming：
  https://github.com/letta-ai/letta-docs-md/blob/main/configuration/memory/index.md
- 官方 MemFS 文档说明它是 Git-backed memory filesystem；普通文件/关键词搜索可用，语义或混合检索需要额外安装搜索组件：
  https://github.com/letta-ai/letta-docs-md/blob/main/concepts/memfs/index.md
- 官方 Reflection 子代理提示文件说明后台反思的职责和可写入的记忆范围：
  https://github.com/letta-ai/letta-code/blob/main/src/agent/subagents/builtin/reflection.md
- 官方本地 MemFS 提示文件描述身份/核心记忆与外部记忆分层，以及跨时间工作需要显式安排未来唤醒：
  https://github.com/letta-ai/letta-code/blob/main/src/agent/prompts/letta_root_memfs.md

以上是对公开文档和源码文件的只读审查，不是完整代码安全审计，也不代表已经运行 Letta。

## 可借鉴机制

### 1. MemFS：记忆作为可版本化文件

可借鉴：
- 将稳定身份/行为原则与可按需检索的外部记忆分层。
- 用 Markdown 保存适合人类阅读和维护的长期笔记、研究成果和个人作品。
- 用 Git 记录文档变更、差异和历史回退。
- 保持核心上下文精简，详细资料按需读取。

限制：
- MemFS 本身不默认提供语义/向量索引。
- Git 文件不适合替代所有事务型数据表。
- 不应把完整历史资料直接注入每次模型上下文。

桂芬儿建议：SQLite 保存用户、会话、消息、任务、日程、来源元数据和状态；Markdown 保存长期叙述性笔记、研究报告和创作；Git 仅用于适合版本管理的文档。两者通过明确 ID 和来源关联。

### 2. Dreaming / Reflection：后台整理经历

可借鉴：
- 主对话与后台整理任务隔离。
- 反思有明确输入范围、输出目标和可写入目录。
- 先提出候选修改，再通过规则或复核机制应用。
- 保留反思任务的运行记录和变更差异。

限制：
- Dreaming 会调用模型，消耗 Token 和费用。
- 更频繁运行或增加二次审查会增加成本。
- 模型反思可能产生错误总结，不能直接覆盖身份、用户事实或权限。

桂芬儿建议：先本地记录事件和记忆候选；按阈值批处理；只允许更新明确授权的记忆类别；核心身份、权限和共同约定必须走独立审批流程。

### 3. Cron / Schedules：跨时间唤醒

可借鉴：
- 定时任务需要持久化计划、下一次执行时间、运行状态和历史。
- 事件触发优先于频繁轮询。
- 采用满足需求的最长合理间隔。
- 每次唤醒先检查预算、权限、资源和任务是否仍然有效。

限制：
- 定时唤醒若每次都启动模型，仍会持续产生费用。
- Cron 只负责触发，不等于目标规划、权限或执行验证。

桂芬儿建议：第一版由 Core 本地调度器 + SQLite 实现；普通日程只运行确定性代码。仅当任务确实需要语义推理时，才进入受预算限制的模型队列。

### 4. 执行限制与权限

借鉴最大步骤数、超时、费用上限、工具权限和人工确认等机制。不能把模型的“想做”视为授权；工具执行必须经过 Core 自己的权限检查、审计和结果验证。

## 不建议直接引入的内容

- 不直接把 Letta Code CLI / App Server 作为桂芬儿的主 Core。
- 不让 Letta 接管桂芬儿的 Identity、Dialogue、Memory 或权限真相源。
- 第一版不安装向量数据库或额外常驻搜索服务。
- 不启用高频自动 Dreaming。
- 不复制 Letta 的工具权限配置作为唯一安全边界。

## 桂芬儿自己的最小实现建议

1. 先完成 Identity 与基础 Dialogue。
2. SQLite 管理结构化记忆、来源、任务和日程。
3. Markdown + Git 管理研究笔记、反思报告和作品。
4. 本地全文检索优先；语义检索后续以接口接入。
5. 后台事件批量积累，达到阈值才触发模型反思。
6. 所有后台任务具备 Token/费用/步骤/时间预算和熔断。
7. 先通过真实数据证明有必要，再考虑集成 Mem0、LangGraph 或 Letta 的具体组件。

## 结论

借鉴 Letta 的机制，不复制它的完整运行时。桂芬儿必须拥有自己的身份、记忆模型、目标状态、调度与权限体系；外部项目只能作为可替换能力组件。
