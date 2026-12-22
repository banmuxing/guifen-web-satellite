# 阶段1：可靠性、安全与可恢复性加固

> 当前记录：2026-12-22。本文区分代码实现、自动化验证、镜像发布和生产部署，不将其中任一项冒充另一项。

## 阶段目标

让 Core 与 Satellite 的消息交付、长期记忆删除、数据库迁移、Research 证据链和网络边界具备可检查、可恢复、可审计的工程基础。

## 七项任务状态

### 1. Satellite CI 与发布门禁

- PR [#225](https://github.com/banmuxing/guifen-web-satellite/pull/225) 已合并，合并提交：`5bed2a827c656055fe7d92185149088a55c11305`。
- CI 执行依赖安装、高危依赖审计、架构边界检查、单元测试、TypeScript 检查和生产构建。
- Docker 发布工作流也独立执行同一组验证；验证失败时不会继续构建/发布镜像。
- Satellite 当前没有提交 `package-lock.json`，因此工作流保留 `npm install`，没有伪称为锁文件安装。提交正式依赖锁文件仍是后续可复现性改进项。
- PR CI 与合并后 CI 均通过：run [50974985861](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50974985861)、[50975061684](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50975061684)。

### 2. Memory 删除账本与 SQLite 逐条一致性

- PR [#226](https://github.com/banmuxing/guifen-web-satellite/pull/226) 已合并，合并提交：`09bb89f7f2d989190ea517b2741978041f40e5f0`。
- `MemoryDeletionLedger.verify()` 从已提交的账本前缀重建预期墓碑集合，并与 SQLite 逐条比对：
  - tombstone ID、principal；
  - source type、source ref、source locator；
  - deleted_at、released_at、release_reason_code。
- 缺失、额外或字段被修改的 SQLite 墓碑均以 `MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH` fail-closed。
- 对账只覆盖 SQLite checkpoint 已确认的账本前缀；尚未提交的账本后缀继续走原有 `replayRequired` 恢复路径，不会误报成已提交数据损坏。
- 新增缺失行、额外行、字段篡改和已释放墓碑一致性回归测试。
- PR CI 与合并后 Core CI 通过：run [50975318407](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50975318407)、[50975607911](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50975607911)。

### 3. Outbox 混合容量与故障恢复

- Core 新消息队列上限为 32（queued/sending/waiting-reply）；请求恢复追踪容量为 128。两者独立计算，恢复容量不足时整批 fail-closed。
- 浏览器 Outbox 持久化记录上限为 132；提交阶段的记录恢复为 uncertain，并继续查询原 requestId，不自动重发。
- PR [#224](https://github.com/banmuxing/guifen-web-satellite/pull/224) 已覆盖 32/33 队列边界和 128/129 恢复追踪边界。
- PR [#227](https://github.com/banmuxing/guifen-web-satellite/pull/227) 已合并，合并提交：`e4e3c071d18dc36b1d4eb0ed23a9adc81e59dac0`；新增 132 条可持久化、133 条拒绝，以及加载 133 条损坏快照时 fail-closed 测试。
- PR CI 通过：run [50975380472](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50975380472)；合并后 CI 通过：run [50975615812](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50975615812)。

### 4. 数据库迁移预检与显式执行

- PR [#228](https://github.com/banmuxing/guifen-web-satellite/pull/228) 已合并，合并提交：`48b98cf35c390b593e4611aa738bc62750204eb4`。
- 统一导出 Core 当前登记迁移清单（v1–v22）。
- 新增只读命令：`node dist/src/admin.js migration plan`。
  - 检查 SQLite integrity_check 和 foreign_key_check；
  - 检查迁移版本连续性、已应用迁移名称和代码版本兼容性；
  - 列出当前版本、目标版本和待执行迁移；
  - 不创建表、不写入迁移记录、不执行迁移。
- 新增显式执行命令：`node dist/src/admin.js migration apply`。
  - 只打开已存在数据库；
  - 必须在交互式终端执行并输入精确确认短语；
  - 每条迁移及其 schema_migrations 记录在同一事务中提交；
  - 完成后重新核验迁移计划、数据库完整性和外键。
- 为兼容当前容器启动流程，服务启动时的既有自动迁移行为暂时保留。推荐在正式升级前先用新镜像运行 `migration plan`，审阅后执行 `migration apply`，再启动服务；本次没有改变生产启动方式。
- PR CI 已通过，包括 TypeScript、全部测试、依赖审计、Docker 构建和持久化卷 smoke test：run [50975574110](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50975574110)。

### 5. Research 证据审计与失败降级

- Research 工具执行记录由 migration v18 持久化；模型请求审计由 v20/v21 持久化；工具调用流水线审计由 v22 持久化。
- Research 在生成答案前检查必需网页/API来源是否实际执行、是否成功、正文是否截断、工具结果是否完整进入模型请求。
- 必需来源数量超限时整批拒绝，不部分读取；必需来源失败、正文/模型交付截断或证据预算超限时，不把不完整结果包装成完整研究结论。
- 没有实际工具执行、没有可用正文/API证据且没有可匹配供应商引用时，输出证据不足说明，不用模型记忆伪装联网结果。
- 最近的审计链路增强包括 PR [#219](https://github.com/banmuxing/guifen-web-satellite/pull/219) 和 [#220](https://github.com/banmuxing/guifen-web-satellite/pull/220)；相关实现与测试已进入 `core/main`。

### 6. 公网代理与网络边界核查

- Core Fastify 配置 `trustProxy: false`，不把未经信任的转发头直接当作客户端地址；Core 自己执行 Origin 与设备认证校验。
- Satellite Nginx 的 `/core/` 代理目标固定为 Unraid LAN Core 地址，不允许用户通过请求参数指定上游。
- Core Research 出站 HTTPS 读取执行公共地址校验、DNS 地址固定、私网/回环/链路本地/保留地址拒绝、URL 凭据拒绝和统一绝对时限。
- 对应测试覆盖 IPv4/IPv6 地址分类、DNS pin mismatch、固定搜索服务端点、DNS 超时和连接/响应体总时限。
- 本项完成的是代码与仓库代理配置静态核查；本轮没有读取或修改用户 Unraid 上的 Caddy/路由器运行配置，也没有对公网入口做主动扫描。外部入口运行时核验仍需独立的只读验收。

### 7. README 与进度同步

- 本文作为阶段1完整工程记录。
- Core、Satellite 与项目总纲 README 增加本阶段入口和当前边界，避免旧历史状态被误读为当前状态。
- 历史阶段记录保留用于追溯；当前结论以本记录、分支 HEAD 和对应 CI 证据为准。

## 生产与发布边界

- 本阶段没有修改生产 SQLite、Identity、设备 Scope、模型凭据、Compose、Caddy 或网络配置。
- GitHub Actions 的 Core 镜像发布工作流会在 Core 代码合并后构建并推送不可变 SHA 镜像；镜像发布不等于 Unraid 已部署。
- Satellite PR #225/#227 为工作流与测试改动，没有要求发布新的 Satellite 运行时镜像。
- 生产迁移、生产容器更新、生产故障注入和公网入口运行时核验均未在本阶段自动执行。

## 阶段结论

阶段1的代码加固与自动化验收已覆盖七项任务；尚保留两个明确的运维/工程后续项：Satellite 正式依赖锁文件，以及 Unraid/Caddy 公网入口的只读运行时核验。不得将镜像发布、CI 通过或静态配置审查表述为生产部署验收。
