# Core Memory 开源项目调研

> 调研日期：2026-12-15  
> 对应分支：`feature/core-1.0`  
> 状态：第一轮架构调研已完成；FTS5/trigram 运行能力已在 CI 测试进程与 Core Docker 容器中验证，M3 已建立 SQLite 持久索引并实现确定性检索。中文语义召回仍待真实语料评估。  
> 调研原则：优先复用成熟基础能力，保留 Core 对身份、记忆数据、权限和生命周期的权威控制。

## 1. 当前 Core 的约束

本次调研基于仓库当前实现和已确认决策：

- Core 是 Node.js 22 / TypeScript 模块化单体，使用 Fastify 与 `better-sqlite3@12.4.1`。
- SQLite 是 Core 的持久化权威来源；迁移 v1 Identity、v2 Dialogue、v3 Cognition 已在 Unraid 实机验证。
- Core 单实例访问数据库；不增加 Redis、PostgreSQL、向量数据库或其他常驻服务，除非真实需求和测试证明必要。
- Identity、Dialogue、Cognition 已有清晰边界。Memory 必须沿用 principal 隔离、来源追踪、Token 预算和不自动重复模型调用的规则。
- 第一版 Memory 不调用模型自动提取，不开放公网 Memory API，不接 Satellite / Nestor / MCP。
- 用户明确要求先调研开源项目和标准，再决定复用、适配或自研。

## 2. 候选项目比较

| 项目 / 来源 | 许可证与技术形态 | 值得借鉴的部分 | 当前不直接引入的原因 |
|---|---|---|---|
| [Mem0](https://github.com/mem0ai/mem0) | Apache-2.0；Python 与 JavaScript/TypeScript SDK；可作为库或自托管服务 | 记忆 add/search/update/delete 生命周期；用户/Agent/Session 等作用域；提取、去重、排序和过期策略；有明确 API 与评估思路 | 默认 add 流程会调用 LLM 提取；完整能力依赖 SQL、向量、实体存储及嵌入/排序组件；服务部署默认组件比当前 Core 更重；其默认自动记忆策略不等于桂芬的用户确认政策 |
| [Letta](https://github.com/letta-ai/letta) / [Letta Code](https://github.com/letta-ai/letta-code) | 当前 Letta Code 仓库为 Apache-2.0；旧 `letta` 仓库 README 指向新仓库，旧 API Server 位于历史 archive | recall（经历/对话历史）与可编辑 memory blocks / external memory 分层；把少量稳定内容放在上下文，把大量资料放在外部文件；记忆变化有版本轨迹；学习与记忆更新服务于长期连续性 | Letta Code 是完整的 Agent Harness / 运行时，不是可直接嵌入现有 Core 的轻量 Memory 库；其模型可直接改写自身记忆的自主模式，需要改造成 Core 的提案、确认、权限和审计流程 |
| [Graphiti](https://github.com/getzep/graphiti) | Apache-2.0；Python 时序知识图谱框架 | 双时态事实（事实何时有效、系统何时获知）；Episode 来源链；事实更新时保留历史；混合检索和关系建模 | 需要 Neo4j、FalkorDB、Neptune、Relate 等图数据库之一，并由宿主应用补齐租户隔离、权限、服务与运维；当前数据规模和部署资源不足以证明引入图数据库的收益 |
| [SQLite FTS5](https://www.sqlite.org/fts5.html) | SQLite 内置全文检索扩展；不是额外常驻服务 | 在现有 SQLite 文件内建立可重建全文索引；支持词项、短语、前缀和 trigram 子串搜索 | FTS5 是关键词/子串检索，不是语义理解；中文分词与短查询需要专门验证，不能把全文命中等同于语义相关 |

## 3. 调研发现

### 3.1 Mem0：借鉴生命周期，不直接接管权威数据

官方文档说明，Mem0 的 `add` 默认将消息交给 LLM 提取事实，再进入追加式存储和检索流程；可通过 `infer=false` 保存原始内容。文档还提供 user / agent / app / run 等作用域，以及过期时间等字段。

对 Core 的启发：

- 把记忆创建、检索、更新、删除作为清晰的领域操作，而不是把记忆当作一段 Prompt。
- 检索结果应带作用域、来源、过期信息，并由上层决定是否注入模型。
- 提取、存储、检索应可独立测试，不能把一个 `add` 调用视为不可分割的黑盒。

不采用其默认自动提取作为第一版行为：这会增加模型调用、费用和不确定写入；与“模型只能提出候选，不能自行确认事实”的原则冲突。也不把 Mem0 的向量/实体存储设为 Core 权威来源。

参考：
- [Mem0 Open Source Overview](https://github.com/mem0ai/mem0/blob/main/docs/open-source/overview.mdx)
- [Mem0 Add Memory](https://github.com/mem0ai/mem0/blob/main/docs/core-concepts/memory-operations/add.mdx)
- [Mem0 Architecture Notes](https://github.com/mem0ai/mem0/blob/main/skills/mem0/references/architecture.md)

### 3.2 Letta：借鉴分层与长期连续性，不照搬自我改写权限

Letta Code 当前设计将不可变的 recall 历史，与 Agent 自主管理的 memory blocks 和 external memory 分开。Memory blocks 是有限的上下文空间；外部 Markdown、技能和其他文件保存在独立记忆目录，并通过 Git 追踪演变。它还强调不要把可从历史检索的信息重复塞进固定上下文，以及永不保存 secrets。

对 Core 的启发：

- 长期记忆不等于每轮 Prompt；上下文只放稳定且真正影响行为的少量内容。
- 原始经历、结构化事实和可检索的外部资料应分层保存。
- 记忆应有版本历史、来源路径和演变记录。
- 密钥和令牌永远不能进入记忆。

边界：Letta 的“Agent 自己编辑记忆以改变未来行为”是其产品核心能力，但桂芬儿不能直接拥有无审核的身份/记忆写入权。Core 必须保留 proposed / confirmed、敏感级别、用户纠正、审计和删除控制。Letta Code 也包含完整 Harness、工具和运行时，不适合仅为 Memory 引入整套系统。

参考：
- [Letta repository and migration note](https://github.com/letta-ai/letta)
- [Letta Code repository](https://github.com/letta-ai/letta-code)
- [Letta Code memory/context design](https://github.com/letta-ai/letta-code/blob/main/src/agent/prompts/letta.md)
- [Letta Code LICENSE](https://github.com/letta-ai/letta-code/blob/main/LICENSE)

### 3.3 Graphiti：借鉴双时态与来源链，暂不引入图数据库

Graphiti 将事实关系与 Episode 来源关联，并区分事实在现实中何时有效、系统何时记录或发现它。事实发生变化时可以失效旧关系，而不是直接抹掉历史。

对 Core 的启发：

- Memory 应区分“事情实际发生/生效的时间”与“Core 记录它的时间”。
- 一条记忆应能追溯到用户消息、项目事件或导入资料等来源。
- 项目配置、设备状态、约定和关系变化都可能随时间改变；历史记录不能被误当成当前状态。

暂不引入 Graphiti：它是 Python 框架，图数据库与宿主服务仍需部署和维护。现阶段可以在 SQLite 表结构中保存 `valid_from / valid_until` 与 `created_at / updated_at`，先解决时间语义和来源问题，不需要先引入图数据库。

参考：[Graphiti README](https://github.com/getzep/graphiti)

### 3.4 SQLite FTS5：现有依赖已经提供可复用基础能力

本项目锁定 `better-sqlite3@12.4.1`。该版本官方编译文档列出 SQLite 3.50.4，默认预编译配置包含 `SQLITE_ENABLE_FTS5`。因此我们很可能可以直接在现有数据库中启用 FTS5，而不增加服务或 npm 依赖。

但实现前仍须在 Core CI 和最终容器中做运行时验证：
- 查询 `PRAGMA compile_options`，确认存在 `ENABLE_FTS5`。
- 实际创建、写入、查询并删除一个临时 FTS5 虚拟表。
- 若测试失败，不允许仅凭文档假设运行环境可用；先调查构建差异，再决定是否调整依赖。

中文检索注意事项：
- FTS5 默认 `unicode61` tokenizer 会把连续字母/数字/汉字等 Unicode token 字符作为连续词项；它不是中文智能分词器。
- 内置 `trigram` tokenizer 支持子串检索，适合中文字符片段匹配的实验。
- trigram 全文查询少于 3 个 Unicode 字符时不会命中；两字词、单字查询需要结构化字段、受控 LIKE 回退或其他策略。
- FTS5 只能提供关键词/子串召回，不能判断“用户常用的服务器”与“Unraid 主机”是否语义相同。
- 用户输入不能直接拼接成 FTS5 查询表达式；即使 SQL 使用绑定参数，也应对 FTS 查询语法进行受控构造/转义，覆盖引号、括号、AND/OR/NOT、星号和空查询等边界，避免语法错误或用户意外扩大检索范围。

因此，第一版先做结构化过滤和确定性排序；当检索阶段需要关键词召回时，优先评估 FTS5 trigram + 精确字段查询的组合，并用中文真实样本测试召回率、误召回和数据库体积。暂不引入向量数据库或自定义分词器。

参考：
- [SQLite FTS5 documentation](https://www.sqlite.org/fts5.html)
- [SQLite compile-time options](https://www.sqlite.org/compile.html)
- [better-sqlite3 v12.4.1 compilation documentation](https://github.com/WiseLibs/better-sqlite3/blob/v12.4.1/docs/compilation.md)

## 4. 第一轮架构决策建议

| 决策 | 建议 | 理由 |
|---|---|---|
| 权威记忆存储 | 保持 Core SQLite | 已有迁移、事务、principal 隔离和持久化体系；避免数据双主 |
| 记忆生命周期 | 由 Core MemoryService 实现 | 必须遵守用户确认、纠正、撤回、删除和审计语义 |
| 记忆自动提取 | 第一版不接模型 | 控制 Token 成本，避免推测直接写入 |
| 关键词检索 | 先结构化 SQL；按需启用 FTS5 | 复用现有依赖，不新增常驻服务 |
| 中文检索 | 评估 trigram + 精确字段 + 短词回退 | 需要真实中文语料测试，不能假定英文 tokenizer 适用 |
| 语义检索 | 暂缓 | 目前数据规模、准确率收益和额外模型/向量存储成本尚无证据 |
| 时序记忆 | 借鉴 Graphiti 双时态语义，存入 SQLite | 能表达“何时有效”与“何时记录”，不需要图数据库 |
| 记忆版本与来源 | 借鉴 Letta / Graphiti 的可追溯思路，采用 Core 自有表 | 兼顾可纠正、审计和真实删除 |
| 外部框架 | Mem0 / Letta / Graphiti 暂作研究参考，不作为运行依赖 | 保留身份、数据、权限和生命周期自主权 |

## 5. 下一步验证清单

1. 已在 CI 测试进程与 Core Docker 容器中验证 `better-sqlite3@12.4.1` 的 FTS5/trigram 创建、写入与查询能力；尚未修改现有生产数据库。
2. M3 第一版已实现：结构化 SQL 过滤 + FTS5 trigram 长查询 + 短词 instr 回退；migration v5 为现有 active 记忆回填索引。
3. 已覆盖中文/英文混合、principal 隔离、短查询、FTS 运算符转义、确认/有效期/敏感级别/删除抑制、纠正/撤回/删除和索引重建；CI 160/160 tests。
4. 后续继续用真实中文语料评估同义表达、命中/误命中、查询耗时和索引体积；若结构化 SQL 足够，不为使用 FTS5 而使用 FTS5。
5. 不引入向量数据库、嵌入模型或外部记忆服务；不接自动模型提取，直到 Token 预算、可信授权和候选审核流程准备好。

## 6. 许可证与供应链注意事项

本轮确认的主项目仓库标示 Mem0、Letta Code、Graphiti 为 Apache-2.0。实际复用代码前仍需核对所选版本的 LICENSE、NOTICE、依赖树、模型/数据提供商条款及商标资源边界。Letta Code 的 LICENSE 明确排除 Letta 名称、Logo 和品牌资产；Apache-2.0 不等于商标授权。优先采用清晰稳定的 API/设计思想，不复制大段实现代码。

---

**阶段结论：** 调研已转化为实现：SQLite 仍是唯一权威存储，Core 自己管理记忆生命周期；复用现有 SQLite FTS5/trigram，不新增常驻服务或 npm 依赖；借鉴 Mem0 / Letta / Graphiti 的局部设计，不引入整套框架。M1/M2/M3/M4 已在开发分支实现并通过 CI；M4 已把有限只读记忆检索接入内部 Cognition，但未迁移 Unraid 生产数据库，也未开放真实认证、HTTP API 或模型自动提取。