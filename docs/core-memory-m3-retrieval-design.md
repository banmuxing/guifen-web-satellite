# Core Memory M3：确定性检索与候选排序设计

> 状态：M3 第一版确定性检索已实现并通过 CI/GHCR；包含 SQLite v5 FTS5 trigram 索引、principal 隔离搜索、短词回退、状态/有效期/来源抑制过滤和索引重建。尚未接 Cognition/HTTP，且未在 Unraid 生产数据库执行迁移。
> 分支：`feature/core-1.0`
> 前置：M1 数据模型与 M2 MemoryService。
> 目标：为 Cognition 提供受 principal 隔离、带来源和状态元数据的有限候选；Memory 不直接组装 Prompt。

## 1. 开源优先结论

已完成的开源调研见 [Core Memory 开源项目调研](core-memory-open-source-research.md)：
- SQLite FTS5 是现有 SQLite 能力，不增加常驻服务或 npm 依赖。
- FTS5 trigram 适合中文子串召回实验，但不是中文分词器，也不是语义检索。
- Mem0 的生命周期 API、Letta 的分层与版本轨迹、Graphiti 的双时态与来源链作为设计参考；不整套引入。
- 已在 CI 测试进程与只读、非 root Core Docker 容器中验证 trigram tokenizer 可创建、写入、查询；后续仍需在目标 Unraid 镜像与数据库迁移阶段复核，不得假设所有环境天然一致。

默认检索顺序：结构化过滤 → 精确字段/短词匹配 → 可选 FTS5 trigram 召回 → 确定性排序。不得为了用 FTS5 而引入它。

## 2. 搜索边界

检索必须在 SQLite 查询中直接限定 `principal_id`，不能全局搜索后再由应用层过滤。

默认只允许：
- `status = active`
- 当前版本存在且确认状态属于 `user_confirmed`、`explicit_remember_request`、`source_verified`
- 未过期（`expires_at IS NULL OR expires_at > now`）
- 当前有效时间区间满足 `valid_from IS NULL OR valid_from <= now` 且 `valid_until IS NULL OR valid_until >= now`
- sensitivity 为 `ordinary` 或 `personal`；`sensitive` / `secret` 一律不进入检索结果，除非未来另有经过审查的专门披露流程

默认排除 proposed、superseded、retracted、冲突、已过期和删除抑制来源。M3 不实现冲突自动裁决；存在冲突标记的条目必须由后续政策明确处理，不能按分数猜测。

## 3. 输入契约

`searchMemories(principalId, query, options)`：
- principalId：必填，最大长度与现有 Memory 规则一致。
- query：可为空；为空时只做结构化候选列表，不调用 FTS。
- query 长度上限 200 Unicode code points；去除首尾空白。
- options.limit 默认 10，范围 1–50。
- options.memoryTypes 可选，最多五类，只允许 MEMORY_TYPES 中的值。
- options.now 仅用于测试注入；生产服务使用 Core 当前 UTC 时间，调用方不能把它用于绕过有效期。
- 不接受用户自定义 SQL、FTS 表达式、排序字段或 principal 过滤条件。

## 4. FTS5 trigram 安全与短查询策略

- 使用绑定参数，不拼接 SQL。
- 将用户查询构造成一个被双引号包裹的 FTS5 phrase，并将内部双引号按 FTS5 语法转义；不接受用户传入 AND/OR/NOT、括号、列名或通配符作为查询运算符。
- 少于 3 个 Unicode code points 的查询不走 trigram MATCH；使用结构化字段或受限 `instr(content, ?)` 精确子串回退。
- 空字符串返回结构化列表，不构造空 MATCH。
- 任何 FTS 语法错误都必须明确处理；不得在错误时退化成无 principal 约束的查询。
- FTS 只是召回候选，不是事实真实性、用户确认或语义相关性的证明。

## 5. 排序原则

第一版确定性排序，禁止模型参与检索排序：
1. 精确字段/精确内容匹配优先于 trigram 子串匹配。
2. 同级候选优先更高 importance。
3. 同级候选优先更近的 last_verified_at。
4. 同级候选优先更近的 updated_at。
5. 最后以稳定 memory ID 排序，保证相同数据输入产生相同结果。

不得把 confidence 单独当成真实性；来源质量、确认状态和时间有效性先作为过滤/展示元数据。M3 返回 source references、confirmation state、valid time、sensitivity 和 match reason，供 Cognition/Context Manager 决策。

## 6. 索引生命周期

FTS 索引是可重建派生数据，不是权威存储：
- SQLite memory_items / memory_versions 是权威数据。
- 只索引当前版本内容，更新 current_version_id 时同步更新索引。
- 删除记忆时同步删除 FTS 行；撤回、过期条目即使留在索引，也必须由 SQL 状态过滤排除。
- FTS 写入与版本指针更新在同一 SQLite 事务内。
- 提供重建/一致性检查能力；索引丢失可由权威表重建。
- 不将 FTS 内容复制进审计 metadata、日志或独立备份作为第二权威数据。

若 FTS5/trigram 在目标构建中不可用，M3 保持结构化 SQL + `instr` 的有限检索能力，不引入新的 SQLite fork 或服务作为临时补丁。

## 7. 测试验收

- FTS5 compile/runtime 能力验证：创建、插入、查询、删除临时 trigram 表。
- 中文样本：单字、两字、三字及更长词；设备型号、域名、SHA、英文混合文本。
- 特殊输入：双引号、单引号、括号、冒号、星号、AND/OR/NOT、空白和超长输入。
- principal A 的查询绝不返回 principal B 的候选。
- proposed/retracted/superseded/过期/未确认/敏感条目不会进入结果。
- 冲突关系尚未进入当前 schema；本阶段不把冲突自动过滤作为已实现验收项。
- 确认、纠正、撤回、删除后检索结果及时变化。
- FTS 重建前后结果一致。
- FTS 查询失败时不得扩大检索范围。
- 真实中文样本测量误召回与漏召回；若结果不优于结构化 SQL，就不启用 FTS。

## 8. 不做事项

- 不引入向量数据库、嵌入模型、重排序模型或外部记忆服务。
- 不做模型自动记忆提取或自动确认。
- 不自动把搜索结果注入模型上下文。
- 不修改 Identity、Dialogue 原始历史或 Unraid 生产数据库。
- 不将搜索结果直接当作客观事实；来源和确认状态必须始终可见。


## 9. FTS5 运行能力验证记录（2026-12-15）

- 新增 `core-service/tests/memory.fts5.test.ts`：验证 trigram 虚拟表创建、中文写入与匹配、principal 条件隔离、两字短查询边界和 FTS 表达式字面量转义。
- Core CI run `49503427687`：152/152 tests success，npm audit 0 vulnerabilities。
- 在 `core-ci.yml` 容器 Smoke Test 中增加 `docker exec` 探针，使用生产运行镜像内的 `better-sqlite3` 创建内存 FTS5 trigram 表、写入并查询中文文本。
- 容器探针所在 CI run `49503823261` success；Docker build、健康检查、容器重启后的持久化检查均通过。
- 当前已验证的是 SQLite 运行时能力，不是 Memory 搜索实现；尚未创建 migration v5、FTS 持久索引或 MemorySearchService。
- Core 代码镜像：`ghcr.io/banmuxing/guifen-core:sha-90c7f4cef0917236b12660d9fa2a75c5274c8bc7`。
- Digest：`sha256:dd45378e2a87224f274403ec95b15631b87849c80e9d287fca6964264a8c8c47`。


## 10. M3 第一版实施记录（2026-12-15）

已实现：
- Migration v5 创建 SQLite FTS5 trigram 虚拟表，并为迁移前已存在的 active、已确认、非敏感记忆回填当前版本内容。
- `MemoryRepository.searchMemories` 在 SQL 层强制 principal 过滤；只返回 active、已确认、有效期内、ordinary/personal 且至少有一个未受删除抑制来源支持的记忆。
- 三个及以上 Unicode code points 使用 FTS5 trigram phrase；1–2 字查询使用绑定参数 `instr` 精确子串回退；空查询返回有限结构化候选。
- FTS phrase 将用户输入作为字面文本转义；不允许调用方控制 FTS 运算符、SQL、排序或 principal 条件。
- 排序固定为完整内容精确匹配、importance、最近验证时间、更新时间和稳定 ID；不调用模型排序。
- 确认/显式记住/纠正会同步当前版本索引；撤回/删除移除索引；提供从 SQLite 权威表重建索引的方法。
- `MemoryService.search` 必须经 MemoryAuthorizationPort 授权；结果携带完整记忆条目、当前版本、来源和 matchReason。
- 搜索不组装 Prompt，不调用模型，不自动提取，不接 Cognition/HTTP。

验收：
- 代码 Commit：`b7af3575e8f09db9379f5e340dd4e1eeb5766dbb`
- Core CI：run `49505843571` success，160/160 tests。
- npm audit：0 vulnerabilities。
- Docker build、只读/非 root 容器启动、持久化重启 Smoke Test：success。
- GHCR publish：run `49505843585` success。
- 镜像：`ghcr.io/banmuxing/guifen-core:sha-b7af3575e8f09db9379f5e340dd4e1eeb5766dbb`
- Digest：`sha256:ec7cfb5c0175e2a2d02309ffd3d1da976ff53d921158da9ed0be97bc72058804`

限制：
- 当前 schema 尚无独立 conflict 状态/关系，M3 不声称可以自动裁决或过滤冲突。
- FTS5 是关键词/子串召回，不是中文语义检索；同义表达仍需要后续评估。
- MemoryAuthorizationPort 仍没有真实用户认证实现；FakeAuthorizationPort 仅用于测试。
- v4/v5 migration 尚未在 Unraid 生产数据库执行；不要拉取此镜像后直接对现有生产 DB 做升级，需先备份并安排单独验收。
