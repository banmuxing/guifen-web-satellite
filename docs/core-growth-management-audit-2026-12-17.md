# Core 内部能力审查：Identity / Memory / 成长数据 / 时间线 / 权限管理

> **历史审查记录（2026-12-17），不是当前能力清单。** 后续 Core 已增加 Growth evidence verification、自动经历采集、Growth Memory v1（PR #332）和手动 Growth Reflection v1（PR #333）。本文关于缺少 Growth API、事件来源与管理入口的结论仅适用于当时审查基线。当前实现和限制以 [Growth Memory v1](core-growth-memory-v1.md)、[Growth Reflection v1](core-growth-reflection-v1.md) 及当前 Core README 为准。生产数据库/容器状态不由 GitHub 源码推断。

> 审查日期：2026-12-17
> 审查基线：`core/main`，V3 文档合并提交 `45f6e01e482190dcc3dfdbfad6b10803e2bc2aa2`
> 审查方式：GitHub 源码与迁移只读审查；运行时证据仅采用用户在 Unraid 执行并提供的只读 CLI 输出。
> 本文不是生产数据库核查报告；本次没有连接生产数据库、读取 Memory 正文、触发迁移或修改运行状态。

## 0. 结论摘要

Core 已具备 Identity 版本管理、Memory 生命周期、来源追溯、设备 Scope 和删除抑制账本等重要底层能力；但它们目前分散在 CLI、设备 API 和独立管理页面中，尚未形成完整的「桂芬儿成长管理中心」。

| 领域 | 已有基础 | 当前缺口 |
|---|---|---|
| Identity | 版本化 SQLite 存储、内容哈希、不可变内容触发器、草稿/审阅/激活/回退草稿、差异 CLI | 无 Identity 管理 API/管理页面；V3 冻结规则刚写入项目文档 |
| Memory | 类型/状态/版本/来源/可信度/有效期、确认/纠正/撤回/删除、设备 API、CLI | 无管理中心 Memory 页面；删除 Scope 与普通写 Scope 未分离 |
| 删除审计 | 独立 JSONL 哈希链、SQLite checkpoint、账本先行、恢复抑制、只读 verify/status | 仍需通过真实删除/恢复故障演练验证端到端行为 |
| Analytics | Dialogue、Model、Memory、Identity、Device 表中已有可量化真实记录 | 无统一 Analytics 查询服务、统计 API 或图形化页面 |
| Timeline | Identity、Memory、Device 领域事件及 Dialogue/Model 时间戳 | 无统一事件投影、统一事件类型和时间线页面 |
| 权限/管理 | LAN 管理员密码、CIDR、会话、Origin 检查；设备 token 与 Scope | 管理 UI 只有总览/设备/设备事件；没有完整领域管理与细粒度删除授权 |

**总体判断：优先复用现有领域表和审计数据，建设只读聚合层与统一管理 UI；不要另建一套重复记忆或伪造成长分数。**

## 1. Identity 人格管理（含 V3）

### 已实现

- `identity_versions` 保存版本号、状态、完整 JSON 文档、内容 SHA-256、变更摘要、来源、创建时间和激活时间。
- `identity_state` 保存唯一当前生效版本；目前允许无 active 版本。
- `identity_events` 记录草稿创建、提交审阅、激活、回退等事件。
- SQLite trigger `identity_version_content_immutable` 阻止修改版本号、文档正文、内容哈希、来源和创建时间；状态生命周期仍可变化。
- 领域服务支持 list/show/diff、createDraft、submitForReview、activate、createRollbackDraft。
- CLI 写操作使用来源/内容哈希核验和交互式确认；激活仅允许 review 状态，并在激活后回读核验。
- Identity 投影只供模型上下文使用；超出预算会失败，不会静默截断后冒充完整人格。

### 运行时证据（用户提供，2026-12-17）

- 当前生效版本：无。
- v3 = draft；v2 = draft；v1 = review。
- V3 Core 内容 SHA-256：`07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。
- V3 创建时间：`2026-12-15T16:43:45.581Z`；来源：`user-reviewed-identity-draft`。
- 用户已明确确认 V3 为正式人格基线，内容冻结，不再直接修改。
- 完整 V3 文档副本和治理规则已合并至 `docs/identity-v3-approved.json` 与 `docs/identity-v3-approved.md`。

### 缺口与约束

- 当前没有 Identity HTTP 管理 API，也没有 Identity 管理页面；主要通过容器内 CLI 管理。
- V3 在运行数据库中仍是 draft，项目文档确认不代表激活授权。不得自动提交审阅或激活。
- 现有 migration v1 的初始种子是旧版 V1 草稿；生产库中的 V2/V3 是后续管理操作产生的版本。不得为了让 migration 文件“看起来像 V3”而修改已经发布的历史 migration。
- V3 内容冻结后，未来变化只能建立新版本（如 v4），以 V3 为比较基线，记录原因、来源和差异；不能覆盖 V3。

## 2. Memory 管理与删除审计

### 已实现的数据结构

- `memory_items`：principal、记忆类型、状态、敏感级别、当前版本、有效期、到期时间、最近验证时间、替代关系。
- `memory_versions`：版本正文、确认状态、confidence、importance、变更原因、操作者和记录时间。
- `memory_sources`：来源类型、来源引用、定位信息、发生时间、采集时间、提取方式和验证状态。
- `memory_events`：提议、确认、纠正、替代、撤回、删除、释放抑制等事件。
- 记忆类型包括 personal_fact、preference、relationship、commitment、project；状态包括 proposed、active、superseded、retracted。
- 来源类型包括 dialogue_message、imported_document、public_url、core_event；来源种类区分用户明确表达、明确记住请求、用户纠正、助手推断和系统观察。

### 来源真实性边界

- 当前 `MemorySourceResolver` 会核实 dialogue_message 是否属于同一 principal 且角色为 user。
- imported_document、public_url、core_event 当前返回 unverified；不能把“保存了来源 URL/引用”直接等同于来源内容已验证。
- 搜索只纳入 active、非敏感、已确认/明确记住/来源验证的记忆，并过滤有效期和删除抑制来源。
- 对成长数据而言，用户明确表达的偏好、桂芬儿自身经验证形成的偏好、助手推断必须保持不同来源标记。

### 删除审计机制

- 删除账本是独立 JSONL 文件；事件含递增 sequence、ledgerId、时间、previousHash、entryHash 和最小 tombstone 来源信息。
- 删除先追加并 fsync 账本，再在 SQLite 事务中写 tombstone、删除记忆项/版本/来源、清理 FTS、将历史 memory_events 与已删除 memory_id 脱钩，并写入不含记忆正文的 deleted 事件和 checkpoint。
- 删除账本不保存记忆正文或正文哈希；哈希链用于发现损坏、截断、乱序和 checkpoint 不一致，不是对抗同时控制数据库与账本的恶意管理员的签名系统。
- release_intent / release_commit 用于防止“重新记住”操作在崩溃后意外解除删除抑制。
- 用户运行的 `memory ledger verify` 返回 `verified`，sequence = 1，checkpointSequence = 1，pendingReleaseIntents = 0。此结果证明当时账本结构与 checkpoint 通过验证；并不证明已经完成删除/恢复故障注入演练。

### 缺口与风险

- CLI 已有 principals、sources、list、show、search、remember、confirm、correct、retract、delete、ledger verify/status/recovery-check 等能力；写操作要求交互式确认。
- 设备 Memory API 提供列表、搜索、详情、记住、确认、纠正、撤回和 DELETE 路由，但当前 DELETE 仅要求 `memory:write`，没有独立 `memory:delete` Scope。获得 memory:write 的设备因此拥有删除权限。建议后续细分删除授权并增加高风险操作的明确确认，不要在本次审查中扩大任何现有设备权限。
- 管理中心没有 Memory 页面；没有图形化来源追溯、版本比较、删除审计浏览和账本健康详情。
- 本次没有读取生产 Memory 条目数、正文、来源明细或 active tombstone 数量；这些数据保持未知。

## 3. 成长数据中心：真实数据来源

Analytics 应只从现有权威记录计算，不新造分数、不将系统活动包装成“人格成长”。

| 数据来源 | 可计算的事实指标 | 不应误读为 |
|---|---|---|
| identity_versions / identity_events | 版本数、各状态版本数、版本创建/审阅/激活时间、真实版本变化 | 人格成熟度分数 |
| memory_items / memory_versions | 记忆类型/状态分布、确认比例、版本数、importance/confidence 分布、有效/到期情况 | 记忆越多就越成长 |
| memory_sources | 来源种类分布、验证状态、来源类型、采集/发生时间 | 来源记录存在就已验证 |
| memory_events + deletion ledger | 提议/确认/纠正/撤回/删除事件数、删除抑制账本健康、待处理释放 intent | 删除次数越少越好 |
| dialogue_turns / dialogue_messages / conversations | 实际对话轮次、完成/失败/不确定状态、会话连续性和时间分布 | 对话次数等于能力提升 |
| model_invocations | provider/model、调用状态、输入/输出/总 Token、缓存 Token、耗时、错误、使用的 Identity 版本/投影版本、Memory context refs | Token 或调用量等于成长 |
| device_events | 配对、撤销、设备活跃情况和 Scope 变化相关事件 | 设备数量等于自主能力 |

### 建议的展示原则

1. 每个数字都显示来源表、统计口径、时间范围和数据覆盖情况。
2. 区分“成长事实”（例如偏好经证据确认或被纠正）与“运行指标”（Token、延迟、请求成功率）。
3. 没有数据时显示空状态/未采集，不用 0 分或虚构趋势填充。
4. 所有聚合均按 principal 隔离，并遵守 Memory 敏感级别和访问权限。
5. 第一版以只读 SQL 聚合为主；缓存只能重建，不能成为权威数据源。

## 4. 成长时间线：当前数据结构与目标结构

### 当前可追溯事件来源

- Identity：`identity_events`，含 version_id、event_type、actor、summary、created_at。
- Memory：`memory_events`，含 principal_id、memory_id（删除后会置空）、event_type、actor、reason_code、metadata_json、recorded_at。
- Device：`device_events`，含 principal_id、device_id、event_type、actor、reason_code、metadata_json、recorded_at。
- Dialogue：`dialogue_turns` 和 `dialogue_messages` 具有请求状态、角色、顺序和时间。
- Model：`model_invocations` 具有调用状态、模型/供应商、用量、耗时、Identity 版本和 Memory 上下文引用。

### 当前缺口

这些是各领域自己的事件/记录，不是统一成长时间线。没有专门 Timeline API、统一事件类型、统一证据引用协议或时间线 UI。不能简单把所有对话消息、设备心跳和模型调用都显示成“桂芬儿成长”。

### 推荐的统一事件投影

第一版建议建立只读 Timeline 聚合查询（可由 SQL UNION 形成），暂不新增第二套权威事件表。统一返回结构：

- `eventId`：领域前缀 + 原始事件 ID。
- `eventType`：例如 identity.version_created、memory.preference_confirmed、memory.corrected、memory.retracted、memory.deleted、dialogue.turn_completed、model.invocation_completed。
- `occurredAt` / `recordedAt`：区分事情发生时间与 Core 记录时间。
- `principalId`、`actorType`、`actorId`：主体和操作者。
- `sourceDomain`、`sourceRecordId`：可回到原始权威记录。
- `evidenceRefs`：来源记忆/来源记录引用，不复制原文。
- `summary`：经规则生成的简短摘要；事实与解释分开。
- `visibility` / `redactionState`：敏感数据和删除后的脱敏状态。
- `schemaVersion`：为未来事件结构演进预留版本。

只把经过确认或明确授权的偏好、观点变化、真实经历、目标进展作为成长事件。原始对话可以作为证据来源，但不能自动将每条聊天解释为人格变化。删除事件保留“曾发生删除”的审计事实，但不得恢复或展示已删除正文。

## 5. 权限系统与管理界面

### 已实现的安全基础

- Core 管理入口通过默认 CIDR 白名单限制 LAN/VPN/loopback 来源。
- 管理员密码使用 scrypt 哈希；会话 token 使用随机值，服务端只保留其哈希；Cookie 设置 HttpOnly、SameSite=Strict，HTTPS 请求才附加 Secure。
- 登录有按 IP 的失败速率限制；管理 API 写请求检查同源 Origin。
- 设备配对码只保存哈希、5 分钟有效且一次性；设备 token 只保存哈希，默认 scope 只有 dialogue:read / dialogue:write；Memory Scope 显式选择。
- Memory API 每次校验设备 token、principal 归属和 memory:read / memory:write。
- 管理员会话保存在进程内，Core 重启后失效。

### 已发现的具体缺口

1. 管理 UI 只有总览、设备与配对、审计记录三个页面。
2. 当前管理审计页面只读取最近 100 条 `device_events`，没有聚合 Identity、Memory、删除账本、Dialogue/Model 事件。
3. 当前只有单一 LAN 管理员凭据，没有可审计的多管理员角色/操作授权模型。
4. 管理入口当前部署使用 LAN HTTP 地址时，Cookie 不带 Secure，且 HTTP 本身不加密。CIDR 白名单只能限制网络来源，不能保护密码与会话在链路上的机密性。应维持可信 LAN/VPN 范围，后续单独设计内网 HTTPS；不要通过修改 Caddy 网络或直接公网暴露管理入口来解决。
5. Memory 的 `memory:write` Scope 包含删除能力，没有单独 `memory:delete`。未来应拆分，并明确高风险操作的二次确认/审计。
6. Identity 管理只在宿主机 CLI 进行；未来 Web 管理必须复用同一 IdentityService/Repository 领域规则，不能直接写 SQL。
7. Analytics/Timeline 应默认为只读；不能让普通设备 Scope 访问管理员数据。

### 管理界面目标结构

- 总览：服务健康、Identity 当前版本、Memory 账本状态、设备状态、近期事件。
- 人格管理：完整版本查看、编辑新草稿、结构化差异、审阅、哈希确认、授权激活、历史回滚草稿。
- 记忆管理：搜索/筛选、详情与来源追溯、版本历史、确认/纠正/撤回/删除、删除审计。
- 成长数据中心：真实记录指标、趋势和统计口径。
- 成长时间线：跨领域事件聚合、来源跳转、过滤和脱敏。
- 权限与设备：设备/Scope、管理员身份、敏感操作授权和完整审计。
- 所有写操作使用领域服务、明确操作者、授权校验和审计事件；不能由前端直接操作数据库。

## 6. 实施顺序与安全门槛

1. **先冻结现状**：V3 文档作为不可覆盖的正式基线；本次审查不激活、不写 Memory。
2. **领域服务/API 复用**：为 Identity 与 Memory 管理中心提供受 LAN 管理员认证保护的 API；所有操作仍调用现有领域服务。
3. **Memory 删除权限细分**：设计独立删除 Scope/管理员确认、幂等和审计；保留现有设备默认最小权限。
4. **统一审计查询**：将 Identity、Memory、deletion ledger、Device、Dialogue、Model 事件汇总为只读查询，不复制权威数据。
5. **Timeline**：先用只读投影实现；待事件语义稳定后再决定是否需要独立持久化事件表。
6. **Analytics**：建立有统计口径和数据覆盖标识的只读聚合 API；不创建成长总分。
7. **管理 UI**：按 Identity、Memory、Analytics、Timeline、权限/设备逐步增加页面。
8. **测试**：principal 隔离、越权、敏感数据脱敏、来源验证、删除账本故障注入、删除后 Timeline 脱敏、分页与大数据量、管理员会话与 CSRF/Origin。
9. **部署**：Core schema 当前由启动流程自动应用迁移；任何新增 migration 必须先审查迁移差异、备份 SQLite 与独立 JSONL ledger、在副本演练并取得用户明确批准后再部署。不得在本次审查中触发生产迁移。

## 7. 本次审查未做的事

- 未激活 Identity V3。
- 未创建、确认、纠正、撤回或删除任何 Memory。
- 未调用模型、MCP 或外部工具。
- 未更改设备 Scope、管理员配置、Caddy、Nginx 或 Unraid 容器。
- 未执行数据库 migration、账本恢复或生产写入。
- 未读取生产 Memory 正文和条目统计。

## 8. 当前结论

底层已经有足够可靠的领域基础，可以在不推倒重来的前提下构建成长管理中心。下一阶段不应先做漂亮页面，而应先完成受保护的管理 API、删除权限细分和跨领域只读审计投影；随后再建设 Timeline 与 Analytics UI。


---

## 9. 后续实施状态更新（2026-12-17）

以下为本次审查后在独立开发分支推进的实现，不覆盖上文记录的原始审查结论。

- 开发分支：`feature/core-growth-management-center`
- PR：[#57](https://github.com/banmuxing/guifen-web-satellite/pull/57)
- 目标分支：`core/main`
- 当前状态：PR #57 已合并至 `core/main`；Core CI 全部通过；尚未发布镜像、尚未部署到 Unraid。

### 已进入代码的内容

1. Identity 管理 API 与页面：版本列表/详情、创建新草稿、SHA-256 核对、提交审核、明确激活、从历史版本创建回滚草稿、结构化差异。
2. Memory 管理 API 与页面：列表、详情、来源、版本、事件、确认、纠正、撤回、显式删除；删除后可通过独立账本查看审计，但不恢复正文。
3. Analytics API 与图形页面：仅汇总 Identity、Memory、来源、成长事件、Dialogue、Model、Device 和删除账本实际记录；无成长评分。
4. Timeline API 与页面：统一投影 Identity、Memory、删除账本、Device、Dialogue、Model、Growth 和 Growth Audit 事件。
5. Growth provenance：新增 schema v12 的成长事件与核实审计表；区分 agent_experience、agent_preference、agent_viewpoint 来源。Core 内消息/模型调用/设备事件按 Principal 归属核验；外部或人工来源只能由用户明确确认，不宣称 Core 独立验证外部内容。
6. 权限：新增独立 `memory:delete` 设备 Scope；旧设备权限不自动扩大；Memory DELETE API 要求该 Scope。
7. Core 分支清理：移除根目录 Satellite 前端、音频、Nestor Adapter、Vite/Nginx/Docker Compose 构建与部署文件及 Satellite 专用工作流；保留 `core-service/`、Core 文档和 Core 专用 Actions 工作流。

### 不变的安全边界

- Identity V3 的正式 JSON 已存在于 `docs/identity-v3-approved.json`，由测试核对 Core canonical SHA-256；V3 内容冻结、仍未激活。
- 不会因开发管理页面而激活人格、创建实际记忆、调用模型、MCP 或外部工具。
- 不修改生产 Unraid 容器、SQLite、独立删除账本、数据卷、Nginx/Caddy 配置。
- schema v12 尚未在生产应用；部署前需要独立备份 SQLite 与 JSONL ledger，并在副本上演练迁移和恢复。

### 尚待通过的验收

- Core CI 已通过：TypeScript build；249/249 测试通过；依赖审计 0 vulnerabilities；Core Docker 构建通过；容器启动与持久化卷 Smoke Test 通过。
- 管理 UI 浏览器级交互测试和真实管理 API 端到端验收。
- v12 迁移对既有 Memory sources 的保留、外键检查、删除账本故障关闭与删除后详情脱敏测试。
- PR 已合并，merge commit：`2bd9654668d7d82f8bccc6279d1a0156825b0b72`。下一步如需发布不可变 Core 镜像，仍需先完成 Unraid 迁移前备份、数据副本演练和用户明确部署授权。
